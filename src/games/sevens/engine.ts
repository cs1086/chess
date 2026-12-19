import {
    SPADE_SEVEN, SUIT_NAME, byPointsThenSuit, cardFromId, cardLabel, createDeck, isAceOrKing, pointsOf, rankLabel, secureRng, shuffle,
    sortCards, type Rng
} from './cards';
import { resolveRounds, resolveSevensOptions, type SevensCreateOptions } from './options';
import { settleOutcomes, type SeatOutcome } from './scoring';
import { fitsTable, placeOnTable, tableFromLog, tableStarted, type SevensTable } from './table';
import type {
    SevensAction, SevensCard, SevensEvent, SevensGameState, SevensMove, SevensOptions, SevensPlayer, SevensResult, SevensRoundRecord,
    SevensSeat
} from './types';

/*
 * 牌七（台灣標準蓋牌版）：規則與牌局狀態的轉換（規格 §0.1、§6.3 的預設規則，加上 §6.4 的房間選項）。
 *
 * 每個動作都是純函式：傳入目前的牌局，回傳新的牌局；動作不合法時回傳 null。
 * 寫入 Firebase、決定誰替電腦出手、計時，交給控制器（比照 hooks/useBigTwoController.ts）。
 *
 * - 52 張牌，A＝1 … K＝13。四人每人 13 張；三人先抽出 ♠7，其餘每人 17 張，♠7 再隨機給一家（拿 18 張）。
 * - ♠7 持有者起手，第一手只能是 ♠7，由系統在發牌時自動打出。之後依座位順序（逆時針）輪流，每次一個動作。
 * - 可以出的牌：任何一張 7（開新花色），或已開花色兩端的下一張。A 與 K 不相連。
 * - 有牌必出（可以扣著 7 改出別的）；沒有牌可以出才蓋一張，蓋了不能收回。不能過牌。
 * - 手牌空了的人輪到時跳過；所有人的手牌都處理完才結算。剩下的牌全是死牌時自動蓋完（§7.6）。
 */

export const SEVENS_VERSION = 1;
/** 連續逾時幾次就自動託管（規格 §7.2） */
export const MAX_TIMEOUTS = 3;
const MAX_EVENTS = 16;

export const isSevensBot = (id: string) => id.startsWith('bot_');
export const seatOf = (state: SevensGameState, playerId: string) => state.players.findIndex(p => p.id === playerId);
/** 不同版本的舊牌局不能用這套規則接著打 */
export const isLegacySevens = (state: SevensGameState) => state.version !== SEVENS_VERSION;
const isLive = (state: SevensGameState) => !isLegacySevens(state) && state.gameStatus === 'playing';

/** 目前的桌面 */
export const tableOf = (state: SevensGameState): SevensTable => tableFromLog(state.log, state.options.chop);

function replacePlayer(players: SevensPlayer[], seat: number, player: SevensPlayer): SevensPlayer[] {
    const next = [...players];
    next[seat] = player;
    return next;
}

function pushEvent(state: SevensGameState, event: Omit<SevensEvent, 'seq'>): SevensGameState {
    const seq = (state.eventSeq || 0) + 1;
    return { ...state, eventSeq: seq, events: [...(state.events || []), { seq, ...event }].slice(-MAX_EVENTS) };
}

// ---------- 能不能出、能不能蓋 ----------

export type SevensCheck = { ok: true } | { ok: false; reason: string };
const no = (reason: string): SevensCheck => ({ ok: false, reason });

/** 這位玩家手上現在接得上桌面的牌（不管輪到誰；畫面提示也用這個） */
export function legalCards(state: SevensGameState, playerId: string): SevensCard[] {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !isLive(state)) return [];
    const table = tableOf(state);
    return sortCards(state.players[seat].hand.filter(c => fitsTable(table, c)));
}

/** 首蓋限制：開啟時每人本局第一張蓋牌不能是 A、K，除非手牌全是 A、K（規格 §5-9） */
function firstCoverBlocks(state: SevensGameState, player: SevensPlayer, card: SevensCard): boolean {
    return state.options.noAceKingFirstCover && player.covered.length === 0 && isAceOrKing(card) && player.hand.some(c => !isAceOrKing(c));
}

/** 這位玩家現在可以蓋的牌：有牌可以出時是空的（不管輪到誰） */
export function coverableCards(state: SevensGameState, playerId: string): SevensCard[] {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !isLive(state) || legalCards(state, playerId).length > 0) return [];
    const player = state.players[seat];
    return sortCards(player.hand.filter(c => !firstCoverBlocks(state, player, c)));
}

function turnProblem(state: SevensGameState, playerId: string): string | null {
    const seat = seatOf(state, playerId);
    if (seat < 0) return '你不在這一局';
    if (isLegacySevens(state)) return '這是舊版的牌局，不能接著打';
    if (state.gameStatus !== 'playing') return '這一局已經結束';
    if (state.currentTurn !== playerId) return '還沒輪到你';
    return null;
}

/** 接不上時給玩家看的原因 */
function fitReason(table: SevensTable, card: SevensCard): string {
    if (!tableStarted(table)) return '第一手只能出黑桃 7';
    const row = table[card.suit];
    const suit = SUIT_NAME[card.suit];
    if (!row.opened) return `${suit}還沒開，要先出${suit} 7`;
    if (row.closed) return `${suit}已經斬龍封閉，不能再接`;
    const need = [row.low > 1 ? rankLabel(row.low - 1) : '', row.high < 13 ? rankLabel(row.high + 1) : ''].filter(Boolean);
    return need.length > 0 ? `${suit}現在只能接 ${need.join(' 或 ')}` : `${suit}已經全部出完`;
}

/** 這張牌現在能不能出；不能出時附上原因 */
export function checkPlay(state: SevensGameState, playerId: string, cardId: string): SevensCheck {
    const problem = turnProblem(state, playerId);
    if (problem) return no(problem);
    const player = state.players[seatOf(state, playerId)];
    const card = player.hand.find(c => c.id === cardId);
    if (!card) return no('這張牌不在你手上');
    const table = tableOf(state);
    return fitsTable(table, card) ? { ok: true } : no(fitReason(table, card));
}

/** 這張牌現在能不能蓋；不能蓋時附上原因 */
export function checkCover(state: SevensGameState, playerId: string, cardId: string): SevensCheck {
    const problem = turnProblem(state, playerId);
    if (problem) return no(problem);
    const player = state.players[seatOf(state, playerId)];
    const card = player.hand.find(c => c.id === cardId);
    if (!card) return no('這張牌不在你手上');
    const legal = legalCards(state, playerId);
    if (legal.length > 0) return no(`你還有牌可以出（${legal.map(cardLabel).join('、')}），有牌必出，不能蓋牌`);
    if (firstCoverBlocks(state, player, card)) return no('本局第一張蓋牌不能是 A 或 K');
    return { ok: true };
}

/** 動作合不合法（出牌或蓋牌；沒有「過」這種動作，規格 §3.4） */
export function checkAction(state: SevensGameState, playerId: string, action: SevensAction): SevensCheck {
    if (action?.type === 'play') return checkPlay(state, playerId, action.cardId);
    if (action?.type === 'cover') return checkCover(state, playerId, action.cardId);
    return no('只能出牌或蓋牌，不能過牌');
}

// ---------- 出牌、蓋牌 ----------

/** 出牌：不合法時回傳 null */
export function playCard(state: SevensGameState, playerId: string, cardId: string): SevensGameState | null {
    return applyAction(state, playerId, { type: 'play', cardId });
}

/** 蓋牌：只有在沒有任何牌可以出時才可以；不合法時回傳 null */
export function coverCard(state: SevensGameState, playerId: string, cardId: string): SevensGameState | null {
    return applyAction(state, playerId, { type: 'cover', cardId });
}

/**
 * 套用一個動作；auto 表示系統替真人代打（逾時、託管、斷線），會記在出牌紀錄上。
 * 不合法時回傳 null。
 */
export function applyAction(state: SevensGameState, playerId: string, action: SevensAction, auto = false): SevensGameState | null {
    if (!checkAction(state, playerId, action).ok) return null;
    const seat = seatOf(state, playerId);
    const card = state.players[seat].hand.find(c => c.id === action.cardId) as SevensCard;
    return action.type === 'play' ? doPlay(state, seat, card, auto) : doCover(state, seat, card, auto);
}

function doPlay(state: SevensGameState, seat: number, card: SevensCard, auto: boolean): SevensGameState {
    const placed = placeOnTable(tableOf(state), card, state.options.chop);
    const player = state.players[seat];
    const move: SevensMove = { seat, card: card.id, ...(auto ? { auto: true } : {}) };
    let next: SevensGameState = {
        ...state,
        players: replacePlayer(state.players, seat, { ...player, hand: player.hand.filter(c => c.id !== card.id) }),
        log: [...state.log, move],
    };
    next = pushEvent(next, { type: 'play', player: player.id, card, ...(placed.chopped ? { chop: placed.chopped } : {}), ...(auto ? { auto: true } : {}) });
    return advance(next, seat, placed.table);
}

function doCover(state: SevensGameState, seat: number, card: SevensCard, auto: boolean): SevensGameState {
    const player = state.players[seat];
    const move: SevensMove = { seat, ...(auto ? { auto: true } : {}) };
    let next: SevensGameState = {
        ...state,
        players: replacePlayer(state.players, seat, {
            ...player,
            hand: player.hand.filter(c => c.id !== card.id),
            covered: [...player.covered, card],
        }),
        log: [...state.log, move],
    };
    // 蓋牌只公開「某家蓋了一張」，事件裡不放牌面
    next = pushEvent(next, { type: 'cover', player: player.id, ...(auto ? { auto: true } : {}) });
    return advance(next, seat, tableOf(next));
}

/** 剩下的手牌全部接不上（沒有人手上有接得上的牌，之後只會一直蓋牌，桌面不會再變） */
export function onlyDeadCardsLeft(state: SevensGameState, table: SevensTable = tableOf(state)): boolean {
    return state.players.every(p => p.hand.every(c => !fitsTable(table, c)));
}

/** 做完動作後：全部處理完就結算；剩死牌就自動蓋完；否則輪到下一位手上還有牌的人 */
function advance(state: SevensGameState, seat: number, table: SevensTable): SevensGameState {
    const holders = state.players.filter(p => p.hand.length > 0).length;
    if (holders === 0) return settleRound(state);
    // 只剩一位玩家有牌時不自動完成（規格 §7.6）
    if (holders >= 2 && onlyDeadCardsLeft(state, table)) return autoFinish(state, seat);
    const n = state.players.length;
    for (let k = 1; k <= n; k++) {
        const p = state.players[(seat + k) % n];
        if (p.hand.length > 0) return { ...state, currentTurn: p.id };
    }
    return state;
}

/** 系統代打的蓋牌：點數最小的（同點 ♣ < ♦ < ♥ < ♠），首蓋限制開啟時跳過 A、K（規格 §7.2） */
export function smallestCover(state: SevensGameState, seat: number): SevensCard | null {
    const player = state.players[seat];
    const sorted = [...player.hand].sort(byPointsThenSuit);
    return sorted.find(c => !firstCoverBlocks(state, player, c)) ?? sorted[0] ?? null;
}

/**
 * 剩下的牌全是死牌：照輪轉順序一張一張替大家蓋完再結算（規格 §5-14、§7.6）。
 * 這時的動作只剩蓋牌，順序不影響任何人的點數、張數、全蓋或尾張七。
 */
function autoFinish(state: SevensGameState, fromSeat: number): SevensGameState {
    const n = state.players.length;
    let next = state;
    let seat = fromSeat;
    let count = 0;
    while (next.players.some(p => p.hand.length > 0)) {
        let k = 1;
        while (next.players[(seat + k) % n].hand.length === 0) k++;
        seat = (seat + k) % n;
        const card = smallestCover(next, seat) as SevensCard;
        const player = next.players[seat];
        next = {
            ...next,
            players: replacePlayer(next.players, seat, {
                ...player,
                hand: player.hand.filter(c => c.id !== card.id),
                covered: [...player.covered, card],
            }),
            log: [...next.log, { seat, auto: true, finish: true }],
        };
        count++;
    }
    next = pushEvent(next, { type: 'finish', player: '', count });
    return settleRound(next);
}

// ---------- 結算 ----------

/** 依出牌紀錄算出每個座位斬掉幾張（斬龍模式） */
function choppedBySeat(state: SevensGameState): number[] {
    const out = state.players.map(() => 0);
    if (!state.options.chop) return out;
    let table = tableFromLog([], true);
    for (const m of state.log) {
        const card = m.card ? cardFromId(m.card) : null;
        if (!card) continue;
        const placed = placeOnTable(table, card, true);
        table = placed.table;
        out[m.seat] += placed.chopped;
    }
    return out;
}

/** 斬龍獎勵：每斬一張 3 點，從自己的 P 扣掉（規格 §6.4 註） */
export const CHOP_POINTS = 3;

function settleRound(state: SevensGameState): SevensGameState {
    const n = state.players.length;
    const chopped = choppedBySeat(state);
    const outcomes: SeatOutcome[] = state.players.map((p, i) => {
        const mine = state.log.filter(m => m.seat === i);
        const last = mine[mine.length - 1];
        const lastCard = last?.card ? cardFromId(last.card) : null;
        return {
            points: pointsOf(p.covered) - chopped[i] * CHOP_POINTS,
            count: p.covered.length,
            lastSeven: !!lastCard && lastCard.rank === 7,
            allCovered: !mine.some(m => m.card),
            order: (i - state.starter + n) % n,
        };
    });
    const settled = settleOutcomes(outcomes, state.options);
    const results: SevensResult[] = state.players.map((p, i) => ({
        playerId: p.id,
        covered: sortCards(p.covered),
        coverPoints: pointsOf(p.covered),
        chopBonus: chopped[i] * CHOP_POINTS,
        points: outcomes[i].points,
        count: outcomes[i].count,
        clean: outcomes[i].count === 0,
        lastSeven: outcomes[i].lastSeven,
        allCovered: outcomes[i].allCovered,
        place: settled.places[i],
        multiplier: settled.multipliers[i],
        delta: settled.deltas[i],
    }));
    const winner = state.players[settled.winner];
    const record: SevensRoundRecord = { round: state.round, winner: winner.id, deltas: settled.deltas, points: outcomes.map(o => o.points) };
    const next: SevensGameState = {
        ...state,
        players: state.players.map((p, i) => ({ ...p, score: p.score + settled.deltas[i], coverTotal: p.coverTotal + results[i].coverPoints })),
        currentTurn: '',
        gameStatus: 'ended',
        settlement: {
            winner: winner.id,
            winMultiplier: settled.winMultiplier,
            // 沒有任何人蓋牌：每個人都是 0 分，顯示「和局」（規格 §5-15）
            draw: results.every(r => r.count === 0 && r.delta === 0),
            mode: state.options.settle,
            results,
        },
        history: [...state.history, record],
        readyNext: [],
    };
    return pushEvent(next, { type: 'end', player: winner.id });
}

// ---------- 發牌、下一局 ----------

interface RoundSetup {
    seats: SevensSeat[];
    scores: number[];
    coverTotals: number[];
    options: SevensOptions;
    round: number;
    totalRounds: number;
    history: SevensRoundRecord[];
    eventSeq: number;
}

/** 四人每人 13 張；三人先抽出 ♠7，其餘 51 張每人 17 張，再把 ♠7 隨機給一家（規格 §2.3、§2.4） */
export function dealHands(players: number, rng: Rng): SevensCard[][] {
    if (players === 4) {
        const deck = shuffle(createDeck(), rng);
        return [0, 1, 2, 3].map(i => deck.slice(i * 13, (i + 1) * 13));
    }
    const rest = shuffle(createDeck().filter(c => c.id !== SPADE_SEVEN), rng);
    const hands = [0, 1, 2].map(i => rest.slice(i * 17, (i + 1) * 17));
    hands[Math.min(2, Math.floor(rng() * 3))].push(cardFromId(SPADE_SEVEN) as SevensCard);
    return hands;
}

function dealRound(setup: RoundSetup, rng: Rng): SevensGameState {
    const hands = dealHands(setup.seats.length, rng);
    const starter = hands.findIndex(h => h.some(c => c.id === SPADE_SEVEN));
    const players: SevensPlayer[] = setup.seats.map((s, i) => ({
        id: s.id,
        name: s.name,
        hand: sortCards(hands[i]),
        covered: [],
        score: setup.scores[i] ?? 0,
        coverTotal: setup.coverTotals[i] ?? 0,
        auto: !!s.auto,
        timeouts: 0,
    }));
    const state: SevensGameState = {
        version: SEVENS_VERSION,
        kind: 'sevens',
        options: setup.options,
        players,
        starter,
        currentTurn: players[starter].id,
        log: [],
        gameStatus: 'playing',
        round: setup.round,
        totalRounds: setup.totalRounds,
        history: setup.history,
        readyNext: [],
        events: [],
        eventSeq: setup.eventSeq,
    };
    // 第一手別無選擇：♠7 由系統自動打出，不計時（規格 §2.5、§7.1）
    const dealt = pushEvent(state, { type: 'deal', player: players[starter].id });
    return doPlay(dealt, starter, cardFromId(SPADE_SEVEN) as SevensCard, true);
}

/** 開一場新的：3～4 人，選項缺的用預設值（規格 §6.4） */
export function createSevensGame(seats: SevensSeat[], options: SevensCreateOptions = {}, rng: Rng = secureRng()): SevensGameState {
    if (seats.length < 3 || seats.length > 4) throw new Error(`牌七需要 3～4 位玩家，目前是 ${seats.length} 位`);
    if (new Set(seats.map(s => s.id)).size !== seats.length || seats.some(s => !s.id)) throw new Error('牌七的座位 id 不能重複或空白');
    return dealRound({
        seats,
        scores: seats.map(() => 0),
        coverTotals: seats.map(() => 0),
        options: resolveSevensOptions(options),
        round: 1,
        totalRounds: resolveRounds(options.rounds, seats.length),
        history: [],
        eventSeq: 0,
    }, rng);
}

/** 一場打完了（最後一局已經結算） */
export const isMatchOver = (state: SevensGameState) => state.gameStatus === 'ended' && state.round >= state.totalRounds;

/** 每局重新洗牌，由 ♠7 持有者起手（規格 §7.7）；一場打完時回傳 null */
export function startNextGame(state: SevensGameState, rng: Rng = secureRng()): SevensGameState | null {
    if (isLegacySevens(state) || state.gameStatus !== 'ended' || isMatchOver(state)) return null;
    return dealRound({
        seats: state.players.map(p => ({ id: p.id, name: p.name, auto: p.auto })),
        scores: state.players.map(p => p.score),
        coverTotals: state.players.map(p => p.coverTotal),
        options: state.options,
        round: state.round + 1,
        totalRounds: state.totalRounds,
        history: state.history,
        eventSeq: state.eventSeq,
    }, rng);
}

/** 結算畫面按「下一局」：還在打的真人（電腦、託管的不算）都按了就直接發牌，否則先記下來 */
export function readyForNextGame(state: SevensGameState, playerId: string, rng: Rng = secureRng()): SevensGameState | null {
    if (isLegacySevens(state) || state.gameStatus !== 'ended' || isMatchOver(state) || seatOf(state, playerId) < 0) return null;
    if (state.readyNext.includes(playerId)) return null;
    const ready = [...state.readyNext, playerId];
    const waiting = state.players.filter(p => !isSevensBot(p.id) && !p.auto && !ready.includes(p.id));
    if (waiting.length === 0) return startNextGame(state, rng);
    return { ...state, readyNext: ready };
}

// ---------- 託管 ----------

/** 開關託管（玩家隨時可以按「取消託管」） */
export function setAutoPlay(state: SevensGameState, playerId: string, on: boolean): SevensGameState | null {
    const seat = seatOf(state, playerId);
    if (seat < 0 || isLegacySevens(state)) return null;
    const p = state.players[seat];
    if (p.auto === on) return null;
    return pushEvent({ ...state, players: replacePlayer(state.players, seat, { ...p, auto: on, timeouts: 0 }) }, { type: on ? 'auto' : 'manual', player: playerId });
}

/** 玩家自己動作了：連續逾時次數歸零 */
export function markActive(state: SevensGameState, playerId: string): SevensGameState {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !state.players[seat].timeouts) return state;
    return { ...state, players: replacePlayer(state.players, seat, { ...state.players[seat], timeouts: 0 }) };
}

/** 逾時一次：記一次，連續 3 次就進入託管 */
export function countTimeout(state: SevensGameState, playerId: string): SevensGameState {
    const seat = seatOf(state, playerId);
    if (seat < 0) return state;
    const p = state.players[seat];
    const timeouts = p.timeouts + 1;
    const goAuto = timeouts >= MAX_TIMEOUTS && !p.auto && !isSevensBot(playerId);
    const next: SevensGameState = { ...state, players: replacePlayer(state.players, seat, { ...p, timeouts, ...(goAuto ? { auto: true } : {}) }) };
    return goAuto ? pushEvent(next, { type: 'auto', player: playerId }) : next;
}
