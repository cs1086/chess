import type {
    BigTwoCard, BigTwoEvent, BigTwoEventType, BigTwoGameState, BigTwoHandType, BigTwoPlay, BigTwoPlayer, BigTwoSettlement, BigTwoSuit
} from '../types';
import { asNumber, asRecord, toArray, type Raw } from './firebaseValue';

/*
 * 台灣大老二：規則與牌局狀態的轉換。
 *
 * 每個動作都是純函式：傳入目前的牌局，回傳新的牌局；動作不合法（不是你的回合、牌型不對、不夠大……）時回傳 null。
 * 寫入 Firebase、決定誰替電腦出手，交給 hooks/useBigTwoController.ts。
 *
 * 規則（台灣常見玩法；參考維基百科「大老二」臺灣玩法、Pagat、各家遊戲平台的規則說明）：
 * - 52 張牌。點數 2 > A > K > … > 3；花色 ♠ > ♥ > ♦ > ♣，所以 ♣3 最小、♠2 最大。
 * - 4 人每人 13 張；3 人每人 17 張，剩下的一張給拿到 ♣3 的人（剩下的就是 ♣3 時，給拿到 ♦3 的人）。
 * - 每一局都由拿到 ♣3 的人先出，第一手必須包含 ♣3。出牌順序逆時針（下家在右手邊）。
 * - 牌型：單張、對子、三條、順子、葫蘆、鐵支（四張一樣帶一張）、同花順，以及一條龍（3 到 2 各一張，共 13 張）。
 *   沒有同花、兩對；四張一樣要帶一張才能出。
 * - 跟牌要出同樣張數、同樣牌型而且更大。鐵支、同花順可以「切」任何牌型（同花順 > 鐵支），一條龍最大。
 * - 順子 23456 最大，再來 A2345、10JQKA、9～K … 34567；JQKA2、QKA23、KA234 不算順子。
 *   一樣大的順子比最大那張的花色（23456、A2345 比 2 的花色）。
 * - 喊「過」之後這一輪就不能再出（步步高升）；其他人都過了，最後出牌的人取得出牌權，自由出牌。
 * - 下家只剩一張時，出單張必須出自己最大的一張（頂大）。
 * - 有人出完就結束：其他人剩幾張就付贏家幾分；剩 8～9 張 ×2、10 張以上 ×3、一張都沒出 ×4，手上每張 2 再 ×2。
 * - 一場打 8 局，累積計分。
 */

export const BIG_TWO_VERSION = 2;
/** 一場打幾局 */
export const TOTAL_ROUNDS = 8;
/** 連續超時幾次就自動托管 */
export const MAX_TIMEOUTS = 2;
const MAX_EVENTS = 16;

export type Rng = () => number;

// ---------- 牌 ----------

export const SUITS: BigTwoSuit[] = ['clubs', 'diamonds', 'hearts', 'spades'];
export const SUIT_INDEX: Record<BigTwoSuit, number> = { clubs: 0, diamonds: 1, hearts: 2, spades: 3 };
export const SUIT_SYMBOL: Record<BigTwoSuit, string> = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
export const SUIT_NAME: Record<BigTwoSuit, string> = { clubs: '梅花', diamonds: '方塊', hearts: '紅心', spades: '黑桃' };
/** 點數由小到大：3 … K、A、2 */
export const RANKS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const RANK_LABELS: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' };
export const rankLabel = (rank: number) => RANK_LABELS[rank] ?? String(rank);

export const CLUB_THREE = 'bt_clubs_3';
const DIAMOND_THREE = 'bt_diamonds_3';

export const cardId = (suit: BigTwoSuit, rank: number) => `bt_${suit}_${rank}`;
/** 單張的大小：先比點數再比花色 */
export const cardValue = (c: BigTwoCard) => c.rank * 4 + SUIT_INDEX[c.suit];
export const cardLabel = (c: BigTwoCard) => `${SUIT_SYMBOL[c.suit]}${rankLabel(c.rank)}`;
const byValue = (a: BigTwoCard, b: BigTwoCard) => cardValue(a) - cardValue(b);
const idKey = (cards: BigTwoCard[]) => cards.map(c => c.id).sort().join(',');

export type SortMode = 'rank' | 'suit';

/** 理牌：依點數（同點數再比花色），或依花色（同花色再比點數） */
export function sortCards(cards: BigTwoCard[], mode: SortMode = 'rank'): BigTwoCard[] {
    const sorted = [...cards];
    if (mode === 'suit') return sorted.sort((a, b) => SUIT_INDEX[a.suit] - SUIT_INDEX[b.suit] || a.rank - b.rank);
    return sorted.sort(byValue);
}

export function createDeck(): BigTwoCard[] {
    const deck: BigTwoCard[] = [];
    for (const suit of SUITS) {
        for (const rank of RANKS) deck.push({ id: cardId(suit, rank), suit, rank });
    }
    return deck;
}

function shuffle<T>(items: T[], rng: Rng): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// ---------- 牌型 ----------

export interface Combo {
    type: BigTwoHandType;
    /** 同牌型比大小用：數字大的比較大 */
    key: number;
    size: number;
}

export const HAND_TYPE_NAME: Record<BigTwoHandType, string> = {
    single: '單張',
    pair: '對子',
    triple: '三條',
    straight: '順子',
    full_house: '葫蘆',
    four_of_a_kind: '鐵支',
    straight_flush: '同花順',
    dragon: '一條龍',
};

/** 可以切任何牌型的炸彈：同花順 > 鐵支 */
const BOMB_POWER: Partial<Record<BigTwoHandType, number>> = { four_of_a_kind: 1, straight_flush: 2 };
export const isBomb = (type: BigTwoHandType) => (BOMB_POWER[type] ?? 0) > 0;

interface StraightPattern {
    ranks: number[];
    /** 決定花色的那張（最大的那張；A2345、23456 是 2） */
    top: number;
    level: number;
}

/** 所有順子由小到大：34567 … 10JQKA、A2345、23456 */
export const STRAIGHTS: StraightPattern[] = [
    ...[3, 4, 5, 6, 7, 8, 9, 10].map((low, i) => ({ ranks: [low, low + 1, low + 2, low + 3, low + 4], top: low + 4, level: i + 1 })),
    { ranks: [14, 15, 3, 4, 5], top: 15, level: 9 },
    { ranks: [15, 3, 4, 5, 6], top: 15, level: 10 },
];
const STRAIGHT_BY_RANKS = new Map(STRAIGHTS.map(p => [[...p.ranks].sort((a, b) => a - b).join(','), p]));

function rankCounts(cards: BigTwoCard[]): Map<number, number> {
    const counts = new Map<number, number>();
    for (const c of cards) counts.set(c.rank, (counts.get(c.rank) || 0) + 1);
    return counts;
}

/** 這幾張牌是什麼牌型；不能出的組合回傳 null */
export function analyzeCards(cards: BigTwoCard[]): Combo | null {
    const n = cards.length;
    if (n === 0 || new Set(cards.map(c => c.id)).size !== n) return null;
    const sorted = [...cards].sort(byValue);
    const counts = rankCounts(sorted);
    const flush = sorted.every(c => c.suit === sorted[0].suit);
    switch (n) {
        case 1:
            return { type: 'single', key: cardValue(sorted[0]), size: 1 };
        case 2:
            return counts.size === 1 ? { type: 'pair', key: cardValue(sorted[1]), size: 2 } : null;
        case 3:
            return counts.size === 1 ? { type: 'triple', key: sorted[0].rank, size: 3 } : null;
        case 5: {
            const groups = [...counts.entries()].sort((a, b) => b[1] - a[1]);
            if (groups[0][1] === 4) return { type: 'four_of_a_kind', key: groups[0][0], size: 5 };
            if (groups[0][1] === 3 && groups[1][1] === 2) return { type: 'full_house', key: groups[0][0], size: 5 };
            if (counts.size !== 5) return null;
            const pattern = STRAIGHT_BY_RANKS.get(sorted.map(c => c.rank).sort((a, b) => a - b).join(','));
            if (!pattern) return null; // 同花、雜牌都不能出
            const top = sorted.find(c => c.rank === pattern.top) as BigTwoCard;
            return { type: flush ? 'straight_flush' : 'straight', key: pattern.level * 4 + SUIT_INDEX[top.suit], size: 5 };
        }
        case 13:
            if (counts.size !== 13) return null;
            // 同花一條龍比一般一條龍大；一樣是一般的比 2 的花色
            return { type: 'dragon', key: (flush ? 4 : 0) + SUIT_INDEX[sorted[12].suit], size: 13 };
        default:
            return null;
    }
}

/** play 能不能壓過 target */
export function canBeat(play: Combo, target: Combo): boolean {
    if (target.type === 'dragon') return play.type === 'dragon' && play.key > target.key;
    if (play.type === 'dragon') return true;
    const pb = BOMB_POWER[play.type] ?? 0;
    const tb = BOMB_POWER[target.type] ?? 0;
    if (pb || tb) return pb !== tb ? pb > tb : play.key > target.key;
    return play.type === target.type && play.key > target.key;
}

/** 牌型和大小，例如「一對 K」「順子 10～A」「鐵支 9」 */
export function describeCards(cards: BigTwoCard[]): string {
    const combo = analyzeCards(cards);
    if (!combo) return '';
    const sorted = [...cards].sort(byValue);
    const name = HAND_TYPE_NAME[combo.type];
    switch (combo.type) {
        case 'single':
            return cardLabel(sorted[0]);
        case 'pair':
            return `一對 ${rankLabel(sorted[0].rank)}`;
        case 'triple':
            return `三條 ${rankLabel(sorted[0].rank)}`;
        case 'full_house':
        case 'four_of_a_kind':
            return `${name} ${rankLabel(combo.key)}`;
        case 'straight':
        case 'straight_flush': {
            const pattern = STRAIGHTS[Math.floor(combo.key / 4) - 1];
            return `${name} ${rankLabel(pattern.ranks[0])}～${rankLabel(pattern.ranks[4])}`;
        }
        case 'dragon':
            return combo.key >= 4 ? '同花一條龍' : '一條龍';
    }
}

// ---------- 座位、事件 ----------

export const isBigTwoBot = (id: string) => id.startsWith('bot_');
const seatOf = (state: BigTwoGameState, playerId: string) => state.players.findIndex(p => p.id === playerId);
/** 改版前的舊牌局不能用這套規則接著打 */
export const isLegacyBigTwo = (state: BigTwoGameState) => state.version !== BIG_TWO_VERSION;
const isLive = (state: BigTwoGameState) => !isLegacyBigTwo(state) && state.gameStatus === 'playing';

function replacePlayer(players: BigTwoPlayer[], seat: number, player: BigTwoPlayer): BigTwoPlayer[] {
    const next = [...players];
    next[seat] = player;
    return next;
}

function pushEvent(state: BigTwoGameState, type: BigTwoEventType, player: string, cards?: BigTwoCard[], handType?: BigTwoHandType): BigTwoGameState {
    const seq = (state.eventSeq || 0) + 1;
    const event: BigTwoEvent = { seq, type, player, ...(cards ? { cards } : {}), ...(handType ? { handType } : {}) };
    return { ...state, eventSeq: seq, events: [...(state.events || []), event].slice(-MAX_EVENTS) };
}

/** 從 seat 的下家開始，找下一個這一輪還沒喊過的人 */
function nextActive(state: BigTwoGameState, seat: number): string {
    const n = state.players.length;
    for (let k = 1; k <= n; k++) {
        const p = state.players[(seat + k) % n];
        if (!p.passed) return p.id;
    }
    return state.players[seat].id;
}

/** 下家只剩一張：這時出單張必須出自己最大的一張 */
export function nextHasOneCard(state: BigTwoGameState, seat: number): boolean {
    const n = state.players.length;
    return state.players[(seat + 1) % n]?.hand.length === 1;
}

const highestCard = (hand: BigTwoCard[]) => [...hand].sort(byValue).pop();

// ---------- 能不能出 ----------

export type PlayCheck = { ok: true; combo: Combo } | { ok: false; reason: string };

/** 看起來像順子、但台灣玩法不算的三種：JQKA2、QKA23、KA234 */
const WRAP_STRAIGHTS = new Set(['11,12,13,14,15', '3,12,13,14,15', '3,4,13,14,15']);

function invalidReason(cards: BigTwoCard[]): string {
    const ranks = [...new Set(cards.map(c => c.rank))].sort((a, b) => a - b);
    switch (cards.length) {
        case 2:
            return '對子要兩張點數一樣';
        case 3:
            return '三條要三張點數一樣';
        case 4:
            return '四張不能出：鐵支要四張一樣再帶一張';
        case 5:
            if (ranks.length === 5 && cards.every(c => c.suit === cards[0].suit)) return '台灣玩法沒有同花，五張要是順子、葫蘆、鐵支或同花順';
            if (ranks.length === 5 && WRAP_STRAIGHTS.has(ranks.join(','))) return 'JQKA2、QKA23、KA234 不算順子';
            return '五張要是順子、葫蘆、鐵支或同花順';
        case 13:
            return '一條龍要 3 到 2 各一張';
        default:
            return `沒有 ${cards.length} 張的牌型`;
    }
}

function beatReason(combo: Combo, target: Combo, targetCards: BigTwoCard[]): string {
    const tname = HAND_TYPE_NAME[target.type];
    if (target.type === 'dragon') return '一條龍最大，只能過';
    if (target.type === 'straight_flush' && combo.type === 'four_of_a_kind') return '鐵支壓不過同花順';
    if (isBomb(target.type) && !isBomb(combo.type)) return `桌上是${tname}，只有更大的鐵支、同花順或一條龍壓得過`;
    if (combo.type !== target.type && !isBomb(combo.type)) return `桌上是${tname}，要出${tname}（或鐵支、同花順）`;
    return `要比桌上的「${describeCards(targetCards)}」大`;
}

/**
 * 這幾張牌現在能不能出（不管是不是輪到他；畫面先選牌時也用這個給提示）。
 * 不能出時附上原因。
 */
export function checkPlay(state: BigTwoGameState, playerId: string, cards: BigTwoCard[]): PlayCheck {
    const seat = seatOf(state, playerId);
    const player = state.players[seat];
    if (!player) return { ok: false, reason: '你不在這一局' };
    if (cards.length === 0) return { ok: false, reason: '請先選牌' };
    if (cards.some(c => !player.hand.some(h => h.id === c.id))) return { ok: false, reason: '選的牌不在手上' };
    const combo = analyzeCards(cards);
    if (!combo) return { ok: false, reason: invalidReason(cards) };
    if (state.firstPlay && !cards.some(c => c.id === CLUB_THREE)) return { ok: false, reason: '第一手必須包含梅花 3' };
    const last = state.lastPlay;
    if (last) {
        const target = analyzeCards(last.cards);
        if (target && !canBeat(combo, target)) return { ok: false, reason: beatReason(combo, target, last.cards) };
    }
    if (combo.type === 'single' && nextHasOneCard(state, seat)) {
        const top = highestCard(player.hand) as BigTwoCard;
        if (cards[0].id !== top.id) return { ok: false, reason: `下家只剩一張，出單張要出最大的 ${cardLabel(top)}` };
    }
    return { ok: true, combo };
}

/** 現在能不能喊過：輪到你、而且不是自由出牌 */
export function canPass(state: BigTwoGameState, playerId: string): boolean {
    return isLive(state) && state.currentTurn === playerId && !!state.lastPlay;
}

// ---------- 出牌、過 ----------

/** 出牌；有人出完就直接結算 */
export function playCards(state: BigTwoGameState, playerId: string, cardIds: string[]): BigTwoGameState | null {
    if (!isLive(state) || state.currentTurn !== playerId) return null;
    const seat = seatOf(state, playerId);
    if (seat < 0 || new Set(cardIds).size !== cardIds.length) return null;
    const player = state.players[seat];
    const chosen = cardIds.map(id => player.hand.find(c => c.id === id));
    if (chosen.some(c => !c)) return null;
    const cards = sortCards(chosen as BigTwoCard[]);
    const check = checkPlay(state, playerId, cards);
    if (!check.ok) return null;
    const used = new Set(cardIds);
    const hand = player.hand.filter(c => !used.has(c.id));
    const play: BigTwoPlay = { cards, handType: check.combo.type, playerId };
    let next: BigTwoGameState = {
        ...state,
        players: replacePlayer(state.players, seat, { ...player, hand, played: true, shown: { cards, handType: check.combo.type } }),
        lastPlay: play,
        firstPlay: false,
    };
    next = pushEvent(next, 'play', playerId, cards, check.combo.type);
    if (hand.length === 0) return settleGame(next, seat);
    if (hand.length === 1) next = pushEvent(next, 'lastCard', playerId);
    return { ...next, currentTurn: nextActive(next, seat) };
}

/** 喊過：這一輪不能再出；其他人都過了，最後出牌的人取得出牌權 */
export function passTurn(state: BigTwoGameState, playerId: string): BigTwoGameState | null {
    if (!canPass(state, playerId)) return null;
    const seat = seatOf(state, playerId);
    if (seat < 0 || !state.lastPlay) return null;
    let next: BigTwoGameState = { ...state, players: replacePlayer(state.players, seat, { ...state.players[seat], passed: true }) };
    next = pushEvent(next, 'pass', playerId);
    const leaderId = state.lastPlay.playerId;
    if (next.players.every(p => p.id === leaderId || p.passed)) return startTrick(next, leaderId);
    return { ...next, currentTurn: nextActive(next, seat) };
}

/** 新的一輪：清桌，由 leaderId 自由出牌 */
function startTrick(state: BigTwoGameState, leaderId: string): BigTwoGameState {
    const next: BigTwoGameState = {
        ...state,
        players: state.players.map(p => ({ ...p, passed: false, shown: null })),
        lastPlay: null,
        trickNo: (state.trickNo || 0) + 1,
        currentTurn: leaderId,
    };
    return pushEvent(next, 'newTrick', leaderId);
}

// ---------- 結算 ----------

/** 輸家要付的分數：剩幾張 × 張數倍數 × 手上每張 2 再 ×2 */
export function loserPoints(cards: number, played: boolean, twos: number): { tier: number; points: number } {
    const tier = !played ? 4 : cards >= 10 ? 3 : cards >= 8 ? 2 : 1;
    return { tier, points: cards * tier * 2 ** twos };
}

function settleGame(state: BigTwoGameState, winnerSeat: number): BigTwoGameState {
    const settlement: BigTwoSettlement[] = state.players.map((p, i) => {
        if (i === winnerSeat) return { playerId: p.id, cards: 0, tier: 0, twos: 0, points: 0 };
        const twos = p.hand.filter(c => c.rank === 15).length;
        const { tier, points } = loserPoints(p.hand.length, !!p.played, twos);
        return { playerId: p.id, cards: p.hand.length, tier, twos, points };
    });
    const total = settlement.reduce((sum, s) => sum + s.points, 0);
    const deltas = settlement.map((s, i) => (i === winnerSeat ? total : -s.points));
    const winner = state.players[winnerSeat];
    const next: BigTwoGameState = {
        ...state,
        players: state.players.map((p, i) => ({ ...p, score: (p.score || 0) + deltas[i] })),
        gameStatus: 'ended',
        winner: winner.id,
        currentTurn: '',
        roundDeltas: deltas,
        settlement,
        readyNext: [],
    };
    return pushEvent(next, 'win', winner.id);
}

// ---------- 發牌、下一局 ----------

export interface BigTwoSeat {
    id: string;
    name: string;
    auto?: boolean;
}

interface GameSetup {
    seats: BigTwoSeat[];
    scores: number[];
    round: number;
    totalRounds: number;
    eventSeq: number;
}

function dealGame(setup: GameSetup, rng: Rng): BigTwoGameState {
    const n = setup.seats.length;
    const deck = shuffle(createDeck(), rng);
    const per = n === 4 ? 13 : 17;
    const hands = setup.seats.map((_, i) => deck.slice(i * per, (i + 1) * per));
    if (n === 3) {
        // 3 人：剩下的一張給拿到 ♣3 的人；剩下的就是 ♣3 時給拿到 ♦3 的人
        const extra = deck[51];
        const holderOf = (id: string) => hands.findIndex(h => h.some(c => c.id === id));
        hands[extra.id === CLUB_THREE ? holderOf(DIAMOND_THREE) : holderOf(CLUB_THREE)].push(extra);
    }
    const leader = hands.findIndex(h => h.some(c => c.id === CLUB_THREE));
    const players: BigTwoPlayer[] = setup.seats.map((s, i) => ({
        id: s.id,
        name: s.name,
        hand: sortCards(hands[i]),
        score: setup.scores[i] ?? 0,
        played: false,
        passed: false,
        shown: null,
        auto: !!s.auto,
        timeouts: 0,
    }));
    const state: BigTwoGameState = {
        version: BIG_TWO_VERSION,
        players,
        turnOrder: players.map(p => p.id),
        currentTurn: players[leader].id,
        lastPlay: null,
        firstPlay: true,
        trickNo: 0,
        gameStatus: 'playing',
        round: setup.round,
        totalRounds: setup.totalRounds,
        readyNext: [],
        events: [],
        eventSeq: setup.eventSeq,
    };
    return pushEvent(state, 'deal', players[leader].id);
}

/** 開一場新的：3～4 人，打 totalRounds 局 */
export function createBigTwoGame(seats: BigTwoSeat[], rng: Rng = Math.random, totalRounds = TOTAL_ROUNDS): BigTwoGameState {
    if (seats.length < 3 || seats.length > 4) throw new Error(`大老二需要 3～4 位玩家，目前是 ${seats.length} 位`);
    return dealGame({ seats, scores: seats.map(() => 0), round: 1, totalRounds, eventSeq: 0 }, rng);
}

/** 一場打完了（最後一局已經結算） */
export const isMatchOver = (state: BigTwoGameState) => state.gameStatus === 'ended' && state.round >= state.totalRounds;

/** 發下一局；一場打完時回傳 null */
export function startNextGame(state: BigTwoGameState, rng: Rng = Math.random): BigTwoGameState | null {
    if (isLegacyBigTwo(state) || state.gameStatus !== 'ended' || isMatchOver(state)) return null;
    return dealGame({
        seats: state.players.map(p => ({ id: p.id, name: p.name, auto: p.auto })),
        scores: state.players.map(p => p.score || 0),
        round: state.round + 1,
        totalRounds: state.totalRounds,
        eventSeq: state.eventSeq || 0,
    }, rng);
}

/** 結算畫面按「下一局」：還在打的真人（電腦、托管的不算）都按了就直接發牌，否則先記下來 */
export function readyForNextGame(state: BigTwoGameState, playerId: string, rng: Rng = Math.random): BigTwoGameState | null {
    if (isLegacyBigTwo(state) || state.gameStatus !== 'ended' || isMatchOver(state) || seatOf(state, playerId) < 0) return null;
    const ready = state.readyNext || [];
    if (ready.includes(playerId)) return null;
    const nextReady = [...ready, playerId];
    const waiting = state.players.filter(p => !isBigTwoBot(p.id) && !p.auto && !nextReady.includes(p.id));
    if (waiting.length === 0) return startNextGame(state, rng);
    return { ...state, readyNext: nextReady };
}

// ---------- 找得到的出法（提示、電腦） ----------

export interface Candidate {
    cards: BigTwoCard[];
    combo: Combo;
}

const TYPE_ORDER: Record<BigTwoHandType, number> = {
    single: 0, pair: 1, triple: 2, straight: 3, full_house: 4, four_of_a_kind: 5, straight_flush: 6, dragon: 7,
};
const byStrength = (a: Candidate, b: Candidate) => TYPE_ORDER[a.combo.type] - TYPE_ORDER[b.combo.type] || a.combo.key - b.combo.key;

/** 依點數分組，每組依花色由小到大；Map 的順序是點數由小到大 */
function groupByRank(cards: BigTwoCard[]): Map<number, BigTwoCard[]> {
    const groups = new Map<number, BigTwoCard[]>();
    for (const c of [...cards].sort(byValue)) {
        const g = groups.get(c.rank);
        if (g) g.push(c);
        else groups.set(c.rank, [c]);
    }
    return groups;
}

function combinations<T>(items: T[], k: number): T[][] {
    const out: T[][] = [];
    const acc: T[] = [];
    const pick = (start: number) => {
        if (acc.length === k) {
            out.push([...acc]);
            return;
        }
        for (let i = start; i < items.length; i++) {
            acc.push(items[i]);
            pick(i + 1);
            acc.pop();
        }
    };
    pick(0);
    return out;
}

/**
 * 手上組得出來的牌。大小只看部分牌的組合（順子看最大那張、葫蘆看三張、鐵支看四張），
 * 其他位置一律挑最小的花色，所以「有沒有牌壓得過」看這份清單就夠了。
 */
export function enumeratePlays(hand: BigTwoCard[]): Candidate[] {
    const groups = groupByRank(hand);
    const seen = new Set<string>();
    const out: Candidate[] = [];
    const add = (cards: BigTwoCard[]) => {
        const combo = analyzeCards(cards);
        if (!combo) return;
        const key = idKey(cards);
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ cards: [...cards].sort(byValue), combo });
    };
    for (const c of hand) add([c]);
    for (const same of groups.values()) {
        combinations(same, 2).forEach(add);
        combinations(same, 3).forEach(add);
    }
    for (const pattern of STRAIGHTS) {
        if (!pattern.ranks.every(r => groups.has(r))) continue;
        const rest = pattern.ranks.filter(r => r !== pattern.top).map(r => (groups.get(r) as BigTwoCard[])[0]);
        for (const top of groups.get(pattern.top) as BigTwoCard[]) add([...rest, top]);
        for (const suit of SUITS) {
            const flush = pattern.ranks.map(r => (groups.get(r) as BigTwoCard[]).find(c => c.suit === suit));
            if (flush.every(Boolean)) add(flush as BigTwoCard[]);
        }
    }
    for (const [t, triple] of groups) {
        if (triple.length < 3) continue;
        for (const [p, pair] of groups) {
            if (p !== t && pair.length >= 2) add([...triple.slice(0, 3), ...pair.slice(0, 2)]);
        }
    }
    const ascending = [...hand].sort(byValue);
    for (const [q, quad] of groups) {
        if (quad.length < 4) continue;
        const kicker = ascending.find(c => c.rank !== q);
        if (kicker) add([...quad, kicker]);
    }
    if (groups.size === 13) {
        const lowest = RANKS.map(r => (groups.get(r) as BigTwoCard[])[0]);
        for (const two of groups.get(15) as BigTwoCard[]) add([...lowest.slice(0, 12), two]);
        for (const suit of SUITS) {
            const flush = RANKS.map(r => (groups.get(r) as BigTwoCard[]).find(c => c.suit === suit));
            if (flush.every(Boolean)) add(flush as BigTwoCard[]);
        }
    }
    return out;
}

/** 現在可以出的牌，由小到大（同牌型先比大小，炸彈在最後） */
export function legalPlays(state: BigTwoGameState, playerId: string): Candidate[] {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !isLive(state)) return [];
    return enumeratePlays(state.players[seat].hand)
        .filter(c => checkPlay(state, playerId, c.cards).ok)
        .sort(byStrength);
}

// ---------- 電腦 ----------

interface Plan {
    groups: BigTwoCard[][];
    cost: number;
}

/** 把剩下的牌照點數分成單張、對子、三條（四張一樣的拆成兩對） */
function groupRest(cards: BigTwoCard[]): BigTwoCard[][] {
    const groups: BigTwoCard[][] = [];
    for (const same of groupByRank(cards).values()) {
        if (same.length === 4) groups.push(same.slice(0, 2), same.slice(2));
        else groups.push(same);
    }
    return groups;
}

/** 大約還要出幾手才出得完：小單張最難脫手，有 2 或炸彈的那手比較容易拿回出牌權 */
function planCost(groups: BigTwoCard[][]): number {
    let cost = 0;
    for (const g of groups) {
        cost += 1;
        if (g.length === 1 && g[0].rank <= 10) cost += 0.3;
        const type = analyzeCards(g)?.type;
        if (g.some(c => c.rank === 15) || (type && isBomb(type))) cost -= 0.4;
    }
    return cost;
}

/** 規劃用的五張組合：每種大小的順子只留一個（最大那張挑最小的花色） */
function fiveCardOptions(hand: BigTwoCard[]): BigTwoCard[][] {
    const out: BigTwoCard[][] = [];
    const straightLevels = new Set<number>();
    for (const c of enumeratePlays(hand)) {
        if (c.combo.size !== 5) continue;
        if (c.combo.type === 'straight') {
            const level = Math.floor(c.combo.key / 4);
            if (straightLevels.has(level)) continue;
            straightLevels.add(level);
        }
        out.push(c.cards);
    }
    return out;
}

/** 把手牌拆成最好出的幾手（最多挑三組五張的，其餘照點數分） */
export function planHand(hand: BigTwoCard[]): Plan {
    const fives = fiveCardOptions(hand);
    const base = groupRest(hand);
    let best: Plan = { groups: base, cost: planCost(base) };
    const used = new Set<string>();
    const chosen: BigTwoCard[][] = [];
    const visit = (start: number) => {
        for (let i = start; i < fives.length; i++) {
            const five = fives[i];
            if (five.some(c => used.has(c.id))) continue;
            five.forEach(c => used.add(c.id));
            chosen.push(five);
            const groups = [...chosen, ...groupRest(hand.filter(c => !used.has(c.id)))];
            const cost = planCost(groups);
            if (cost < best.cost - 1e-9) best = { groups, cost };
            if (chosen.length < 3) visit(i + 1);
            chosen.pop();
            five.forEach(c => used.delete(c.id));
        }
    };
    visit(0);
    return best;
}

/** 這一手出了之後，別人（只看得到「還沒出現的牌」）有沒有可能壓過 */
function looksUnbeatable(state: BigTwoGameState, seat: number, cards: BigTwoCard[]): boolean {
    const combo = analyzeCards(cards);
    if (!combo) return false;
    if (combo.type === 'dragon') return true;
    const others = state.players.filter((_, i) => i !== seat);
    const unseen = others.flatMap(p => p.hand);
    const groups = groupByRank(unseen);
    // 炸彈要五張：手上不到五張的人不可能有
    const bombPossible = others.some(p => p.hand.length >= 5);
    const quadAbove = (rank: number) => bombPossible && [...groups.entries()].some(([r, g]) => g.length === 4 && r > rank);
    if (combo.type === 'four_of_a_kind') return !quadAbove(combo.key);
    if (combo.type === 'straight_flush') return true;
    if (quadAbove(0)) return false;
    switch (combo.type) {
        case 'single':
            return !unseen.some(c => cardValue(c) > combo.key);
        case 'pair':
            return ![...groups.entries()].some(([r, g]) => g.length >= 2 && r * 4 + SUIT_INDEX[g[g.length - 1].suit] > combo.key);
        case 'triple':
            return ![...groups.entries()].some(([r, g]) => g.length >= 3 && r > combo.key);
        default:
            return false;
    }
}

function leadScore(cards: BigTwoCard[]): number {
    const type = analyzeCards(cards)?.type;
    let score = Math.min(...cards.map(cardValue));
    if (type && isBomb(type)) score += 1000;
    if (cards.some(c => c.rank === 15)) score += 200;
    if (cards.length === 5) score -= 6;
    return score;
}

function chooseLead(state: BigTwoGameState, seat: number, legal: Candidate[], plan: Plan, minLeft: number): BigTwoCard[] {
    const hand = state.players[seat].hand;
    const legalKeys = new Set(legal.map(c => idKey(c.cards)));
    const playable = plan.groups.filter(g => legalKeys.has(idKey(g)));
    if (state.firstPlay) {
        return playable.find(g => g.some(c => c.id === CLUB_THREE)) ?? legal[0].cards;
    }
    // 只剩兩手：先出別人壓不過的那手，拿回出牌權再出最後一手
    if (plan.groups.length === 2) {
        const sure = playable.find(g => looksUnbeatable(state, seat, g));
        if (sure) return sure;
    }
    let options = playable.length > 0 ? playable : legal.map(c => c.cards);
    if (minLeft === 1) {
        // 有人只剩一張：不出單張；非出不可就出最大的
        const multi = options.filter(g => g.length > 1);
        if (multi.length === 0) return [highestCard(hand) as BigTwoCard];
        options = multi;
    } else if (minLeft === 2) {
        const notPairs = options.filter(g => g.length !== 2);
        if (notPairs.length > 0) options = notPairs;
    }
    return [...options].sort((a, b) => leadScore(a) - leadScore(b))[0];
}

function chooseFollow(state: BigTwoGameState, seat: number, legal: Candidate[], plan: Plan, minLeft: number): BigTwoCard[] | null {
    const last = state.lastPlay as BigTwoPlay;
    const hand = state.players[seat].hand;
    const lastOwnerLeft = state.players.find(p => p.id === last.playerId)?.hand.length ?? 13;
    const normal = legal.filter(c => !isBomb(c.combo.type));
    const bombs = legal.filter(c => isBomb(c.combo.type));
    const danger = minLeft <= 2 || lastOwnerLeft <= 3;
    // 有人只剩一張而桌上是單張（或剩兩張而桌上是對子）：用最大的壓
    if (normal.length > 0 && ((minLeft === 1 && last.cards.length === 1) || (minLeft === 2 && last.cards.length === 2))) {
        return normal[normal.length - 1].cards;
    }
    const planned = new Set(plan.groups.map(idKey));
    const intact = normal.filter(c => planned.has(idKey(c.cards)));
    if (intact.length > 0) {
        const pick = intact[0];
        // 還早的時候不急著拿 2 去壓小單張
        const early = plan.groups.length > 4 && last.cards.length === 1 && last.cards[0].rank < 13;
        if (!danger && early && pick.cards.some(c => c.rank === 15)) return null;
        return pick.cards;
    }
    // 要拆牌才壓得過：拆了之後離出完更近才拆
    let best: { cards: BigTwoCard[]; gain: number } | null = null;
    for (const c of normal) {
        const used = new Set(c.cards.map(x => x.id));
        const gain = plan.cost - planHand(hand.filter(x => !used.has(x.id))).cost;
        if (!best || gain > best.gain + 1e-9) best = { cards: c.cards, gain };
    }
    if (best && (best.gain >= 0.6 || danger)) return best.cards;
    if (bombs.length > 0 && (danger || plan.groups.length <= 3)) return bombs[0].cards;
    return null;
}

/** 電腦（和托管）要出的牌；null 表示過 */
export function chooseBotPlay(state: BigTwoGameState, playerId: string): BigTwoCard[] | null {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !isLive(state)) return null;
    const hand = state.players[seat].hand;
    const legal = legalPlays(state, playerId);
    if (legal.length === 0) return null;
    const finish = legal.find(c => c.cards.length === hand.length) ?? legal.find(c => c.combo.type === 'dragon');
    if (finish) return finish.cards;
    const plan = planHand(hand);
    const minLeft = Math.min(...state.players.filter((_, i) => i !== seat).map(p => p.hand.length));
    return state.lastPlay ? chooseFollow(state, seat, legal, plan, minLeft) : chooseLead(state, seat, legal, plan, minLeft);
}

/** 提示：先給電腦建議的出法，再依大小列出其他可以出的牌 */
export function hintPlays(state: BigTwoGameState, playerId: string): BigTwoCard[][] {
    const legal = legalPlays(state, playerId).map(c => c.cards);
    const best = chooseBotPlay(state, playerId);
    if (!best) return legal;
    const key = idKey(best);
    return [best, ...legal.filter(c => idKey(c) !== key)];
}

/** 電腦或托管出手一次 */
export function runBotStep(state: BigTwoGameState, playerId: string): BigTwoGameState | null {
    if (!isLive(state) || state.currentTurn !== playerId) return null;
    const cards = chooseBotPlay(state, playerId);
    if (cards) {
        const next = playCards(state, playerId, cards.map(c => c.id));
        if (next) return next;
    }
    if (state.lastPlay) return passTurn(state, playerId);
    const lead = legalPlays(state, playerId)[0];
    return lead ? playCards(state, playerId, lead.cards.map(c => c.id)) : null;
}

/** 時間到：跟牌就過；自由出牌就出最小的單張（第一手是 ♣3，頂大時是最大的那張）。連續兩次就托管 */
export function runTimeoutStep(state: BigTwoGameState, playerId: string): BigTwoGameState | null {
    if (!isLive(state) || state.currentTurn !== playerId) return null;
    let acted: BigTwoGameState | null;
    if (state.lastPlay) {
        acted = passTurn(state, playerId);
    } else {
        const single = legalPlays(state, playerId).find(c => c.combo.type === 'single');
        acted = single ? playCards(state, playerId, [single.cards[0].id]) : runBotStep(state, playerId);
    }
    if (!acted) return null;
    const seat = seatOf(acted, playerId);
    const p = acted.players[seat];
    const timeouts = (p.timeouts || 0) + 1;
    const goAuto = timeouts >= MAX_TIMEOUTS && !p.auto && !isBigTwoBot(playerId);
    const next: BigTwoGameState = { ...acted, players: replacePlayer(acted.players, seat, { ...p, timeouts, ...(goAuto ? { auto: true } : {}) }) };
    return goAuto ? pushEvent(next, 'auto', playerId) : next;
}

/** 開關托管 */
export function setAutoPlay(state: BigTwoGameState, playerId: string, on: boolean): BigTwoGameState | null {
    const seat = seatOf(state, playerId);
    if (seat < 0 || isLegacyBigTwo(state)) return null;
    const p = state.players[seat];
    if (!!p.auto === on) return null;
    return pushEvent({ ...state, players: replacePlayer(state.players, seat, { ...p, auto: on, timeouts: 0 }) }, on ? 'auto' : 'manual', playerId);
}

/** 玩家自己動作了：超時次數歸零 */
export function markActive(state: BigTwoGameState, playerId: string): BigTwoGameState {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !state.players[seat].timeouts) return state;
    return { ...state, players: replacePlayer(state.players, seat, { ...state.players[seat], timeouts: 0 }) };
}

// ---------- 畫面用 ----------

/** 已經出過的牌（不在任何人手上的牌） */
export function playedCards(state: BigTwoGameState): BigTwoCard[] {
    const inHands = new Set(state.players.flatMap(p => p.hand.map(c => c.id)));
    return createDeck().filter(c => !inHands.has(c.id));
}

// ---------- Firebase ----------

function readCards(value: unknown): BigTwoCard[] {
    return toArray<BigTwoCard>(value).filter(c => !!c && typeof c.id === 'string' && typeof c.rank === 'number');
}

/** 把 Firebase 讀到的原始資料整理成完整的牌局（陣列被存成物件、空陣列被刪掉都要補回來） */
export function normalizeBigTwoState(raw: unknown): BigTwoGameState {
    const data = asRecord(raw);
    const players: BigTwoPlayer[] = toArray<Raw>(data.players).map(p => {
        const shown = asRecord(p.shown);
        const shownCards = readCards(shown.cards);
        return {
            id: String(p.id ?? ''),
            name: String(p.name ?? ''),
            hand: readCards(p.hand),
            score: asNumber(p.score, 0),
            played: !!p.played,
            passed: !!p.passed,
            shown: shownCards.length > 0 ? { cards: shownCards, handType: shown.handType as BigTwoHandType } : null,
            auto: !!p.auto,
            timeouts: asNumber(p.timeouts, 0),
        };
    });
    const last = asRecord(data.lastPlay);
    const lastCards = readCards(last.cards);
    return {
        ...(typeof data.turnStartedAt === 'number' ? { turnStartedAt: data.turnStartedAt } : {}),
        version: asNumber(data.version, 0),
        players,
        turnOrder: toArray<string>(data.turnOrder),
        currentTurn: typeof data.currentTurn === 'string' ? data.currentTurn : '',
        lastPlay: lastCards.length > 0 ? { cards: lastCards, handType: last.handType as BigTwoHandType, playerId: String(last.playerId ?? '') } : null,
        firstPlay: !!data.firstPlay,
        trickNo: asNumber(data.trickNo, 0),
        gameStatus: data.gameStatus === 'ended' ? 'ended' : 'playing',
        ...(typeof data.winner === 'string' ? { winner: data.winner } : {}),
        round: asNumber(data.round, 1),
        totalRounds: asNumber(data.totalRounds, TOTAL_ROUNDS),
        ...(data.roundDeltas ? { roundDeltas: toArray<number>(data.roundDeltas) } : {}),
        ...(data.settlement ? { settlement: toArray<BigTwoSettlement>(data.settlement) } : {}),
        readyNext: toArray<string>(data.readyNext),
        events: toArray<Raw>(data.events).map(e => ({
            ...(e as unknown as BigTwoEvent),
            ...(e.cards ? { cards: readCards(e.cards) } : {}),
        })),
        eventSeq: asNumber(data.eventSeq, 0),
    };
}
