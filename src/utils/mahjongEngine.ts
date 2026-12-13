import type {
    MahjongClaimKind, MahjongClaimOption, MahjongEvent, MahjongEventType, MahjongGameState, MahjongMeld, MahjongPlayer, MahjongTile
} from '../types';
import {
    canChi, canKong, canPong, checkHu, dealTiles, findChiTiles, getWinningKinds,
    initializeMahjongDeck, isFlower, kindFromIndex, kindIndex, sameKind, shuffleTiles, sortHand
} from './mahjongLogic';
import { calculateFlowerWinScore, calculateScore, type ScoringResult } from './mahjongScoring';

/*
 * 台灣十六張麻將的狀態轉換。
 *
 * 每個動作都是純函式：傳入目前的 MahjongGameState，回傳新的狀態；
 * 動作不合法（不是你的回合、牌不在手上……）時回傳 null。
 * 寫入 Firebase、決定誰替電腦出手，交給 hooks 處理。
 *
 * 規則（依維基教科書「臺灣麻將」與常見台數表）：
 * - 144 張含 8 張花。摸到花要亮出來，從牌尾補一張；開局莊家先補花，再依序輪下去。
 * - 胡 > 碰、槓 > 吃；只有下家能吃。兩家以上能胡同一張牌時，離打牌的人最近的下家胡（截胡），沒有一炮多響。
 * - 暗槓、加槓只能在自己摸牌之後；吃、碰之後要先打一張。加槓的那張別人可以搶槓胡。
 * - 過水：放棄胡牌之後，要等自己再摸一張牌才能胡別人的牌（自摸不受影響）。
 * - 牌牆留 16 張（8 墩）不摸；摸到只剩這些就流局，莊家連莊。
 * - 一人集齊八張花是八仙過海（算自摸）；七張花的人搶別人的第八張是七搶一（被搶的人算放槍）。
 */

/** 牌牆最後 16 張（8 墩）不摸；只剩這些時就流局 */
export const RESERVED_TILES = 16;
/** 每家基本手牌張數（莊家開局多一張） */
export const HAND_SIZE = 16;
/** 連續超時幾次就自動托管 */
export const MAX_TIMEOUTS = 2;
const MAX_EVENTS = 12;

export type MahjongPendingAction = NonNullable<MahjongGameState['pendingAction']>;
export type MahjongClaim = MahjongClaimOption;
export type MahjongScoring = ScoringResult;
export type MahjongBotDecision = 'hu' | 'kong' | 'pong' | 'chi' | 'skip';
export type Rng = () => number;

export interface MahjongSeat {
    id: string;
    name: string;
    auto?: boolean;
}

// ---------- helpers ----------

const effectiveSize = (p: MahjongPlayer) => (p.hand?.length ?? 0) + (p.melds?.length ?? 0) * 3;

/** 16 張要摸牌、17 張要打牌（面子一組算 3 張；槓也算 3 張，因為槓完會補一張） */
export function getPlayerTileState(p: MahjongPlayer): 'need_draw' | 'need_discard' {
    return effectiveSize(p) > HAND_SIZE ? 'need_discard' : 'need_draw';
}

/** 牌牆還能摸的張數（扣掉留牌） */
export function drawableCount(state: MahjongGameState): number {
    return Math.max(0, (state.wall?.length ?? 0) - RESERVED_TILES);
}

/** 現在該誰動作：有人可以吃碰槓胡時是那個人，否則是輪到的人 */
export function getPendingActorId(state: MahjongGameState): string {
    return state.pendingAction?.targetPlayers?.[0] ?? state.currentTurn;
}

/** 等待中的動作是哪一種（舊資料沒有 kind 時用打牌的人推斷） */
export function pendingKind(state: MahjongGameState): MahjongClaimKind | null {
    const pa = state.pendingAction;
    return pa ? kindOf(pa) : null;
}

const kindOf = (pa: MahjongPendingAction): MahjongClaimKind => pa.kind ?? (pa.targetPlayers?.[0] === pa.fromPlayer ? 'self' : 'discard');

const seatOf = (state: MahjongGameState, playerId: string) => state.players.findIndex(p => p.id === playerId);
const nextSeat = (state: MahjongGameState, seat: number) => (seat + 1) % state.players.length;

function replacePlayer(players: MahjongPlayer[], seat: number, player: MahjongPlayer): MahjongPlayer[] {
    const copy = players.slice();
    copy[seat] = player;
    return copy;
}

const rollDice = (rng: Rng) => [0, 1, 2].map(() => Math.floor(rng() * 6) + 1);

function pushEvent(state: MahjongGameState, type: MahjongEventType, player: string, tiles?: MahjongTile[]): MahjongGameState {
    const seq = (state.eventSeq || 0) + 1;
    const event: MahjongEvent = tiles && tiles.length > 0 ? { seq, type, player, tiles } : { seq, type, player };
    return { ...state, eventSeq: seq, events: [...(state.events || []), event].slice(-MAX_EVENTS) };
}

const isPassed = (state: MahjongGameState, playerId: string) => (state.passedHu || []).includes(playerId);

/** 過水解除：自己摸了牌（含補花、槓牌後的補牌）。吃、碰不算摸牌，不會解除 */
function clearPass(state: MahjongGameState, playerId: string): MahjongGameState {
    return isPassed(state, playerId) ? { ...state, passedHu: (state.passedHu || []).filter(id => id !== playerId) } : state;
}

function addPass(state: MahjongGameState, playerId: string): MahjongGameState {
    return isPassed(state, playerId) ? state : { ...state, passedHu: [...(state.passedHu || []), playerId] };
}

/** 摸到（或開局拿到）一張牌後已經胡了：先問要不要胡 */
function offerSelfHu(state: MahjongGameState, playerId: string, tile: MahjongTile): MahjongGameState {
    return {
        ...state,
        pendingAction: {
            kind: 'self',
            tile,
            fromPlayer: playerId,
            targetPlayers: [playerId],
            actions: [{ playerId, canHu: true }],
        },
    };
}

function endInExhaustiveDraw(state: MahjongGameState): MahjongGameState {
    return pushEvent({
        ...state,
        gameStatus: 'ended',
        endReason: 'exhaustive_draw',
        pendingAction: undefined,
        winType: undefined,
        winner: undefined,
        loser: undefined,
        winningHand: undefined,
        winningTile: undefined,
        scoringResult: undefined,
        isZimo: undefined,
        isLastTile: undefined,
        roundDeltas: state.players.map(() => 0),
        passedHu: [],
    }, 'exhaustiveDraw', state.currentTurn);
}

// ---------- flowers ----------

interface FlowerReplacement {
    state: MahjongGameState;
    revealed: MahjongTile[];
    lastTile: MahjongTile | null;
    /** 牌牆只剩留牌、補不到牌（這局流局） */
    exhausted: boolean;
}

/** 把這家手上的花牌全部亮出來，從牌尾補牌；補到花就再補 */
function replaceFlowers(state: MahjongGameState, seat: number): FlowerReplacement {
    const player = state.players[seat];
    let hand = player.hand.slice();
    const flowers = [...(player.flowers || [])];
    const wall = state.wall.slice();
    const revealed: MahjongTile[] = [];
    let lastTile: MahjongTile | null = null;
    let exhausted = false;
    while (!exhausted && hand.some(isFlower)) {
        const found = hand.filter(isFlower);
        hand = hand.filter(t => !isFlower(t));
        for (const f of found) {
            flowers.push(f);
            revealed.push(f);
            if (wall.length <= RESERVED_TILES) {
                exhausted = true;
                continue;
            }
            const t = wall.shift() as MahjongTile;
            hand.push(t);
            lastTile = t;
        }
    }
    if (revealed.length === 0) return { state, revealed, lastTile, exhausted };
    return {
        state: {
            ...state,
            wall,
            wallCount: wall.length,
            players: replacePlayer(state.players, seat, { ...player, hand: sortHand(hand), flowers }),
        },
        revealed,
        lastTile,
        exhausted,
    };
}

/** 有人亮花之後：八仙過海（一人八張花）或七搶一（七張花的人搶另一家的那一張）就直接胡 */
function checkFlowerWin(state: MahjongGameState): MahjongGameState | null {
    const counts = state.players.map(p => (p.flowers || []).length);
    const eight = counts.findIndex(c => c === 8);
    if (eight >= 0) return settleFlowerWin(state, eight, null, 'eightFlowers');
    const seven = counts.findIndex(c => c === 7);
    const one = counts.findIndex(c => c === 1);
    if (seven >= 0 && one >= 0) return settleFlowerWin(state, seven, one, 'sevenRobOne');
    return null;
}

function settleFlowerWin(state: MahjongGameState, winnerSeat: number, payerSeat: number | null, kind: 'eightFlowers' | 'sevenRobOne'): MahjongGameState {
    const lian = state.lianZhuangCount || 0;
    const withDealer = calculateFlowerWinScore(kind, true, lian);
    const withoutDealer = calculateFlowerWinScore(kind, false, lian);
    const winnerIsDealer = winnerSeat === state.dealer;
    const payers = payerSeat === null ? state.players.map((_, i) => i).filter(i => i !== winnerSeat) : [payerSeat];
    const deltas = state.players.map(() => 0);
    for (const seat of payers) {
        const pay = (winnerIsDealer || seat === state.dealer ? withDealer : withoutDealer).totalPoints;
        deltas[seat] -= pay;
        deltas[winnerSeat] += pay;
    }
    let scoring: ScoringResult = withoutDealer;
    if (winnerIsDealer || (payerSeat !== null && payerSeat === state.dealer)) {
        scoring = withDealer;
    } else if (payerSeat === null) {
        scoring = { ...withoutDealer, dealerExtra: { fan: withDealer.totalFan - withoutDealer.totalFan, points: withDealer.totalPoints - withoutDealer.totalPoints } };
    }

    let players = state.players;
    if (payerSeat !== null) {
        // 七搶一：被搶的那張花移到贏家
        const payer = players[payerSeat];
        const robbed = payer.flowers || [];
        players = replacePlayer(players, payerSeat, { ...payer, flowers: [] });
        players = replacePlayer(players, winnerSeat, { ...players[winnerSeat], flowers: [...(players[winnerSeat].flowers || []), ...robbed] });
    }
    const winner = players[winnerSeat];
    return pushEvent({
        ...state,
        players: players.map((p, i) => ({ ...p, score: (p.score || 0) + deltas[i] })),
        gameStatus: 'ended',
        endReason: payerSeat === null ? 'zimo' : 'hu',
        winType: kind,
        winner: winner.id,
        loser: payerSeat === null ? undefined : players[payerSeat].id,
        winningHand: sortHand(winner.hand),
        winningTile: undefined,
        scoringResult: scoring,
        isZimo: payerSeat === null,
        isLastTile: false,
        pendingAction: undefined,
        roundDeltas: deltas,
        passedHu: [],
    }, kind, winner.id, winner.flowers);
}

/** 摸進或補進一張牌之後：是花就補花（再檢查花胡），最後看能不能自摸 */
function afterTileGained(state: MahjongGameState, seat: number, tile: MahjongTile): MahjongGameState {
    const playerId = state.players[seat].id;
    let drawn = tile;
    let next = state;
    if (isFlower(tile)) {
        const r = replaceFlowers(next, seat);
        next = pushEvent(r.state, 'flower', playerId, r.revealed);
        // 花胡不必補牌：亮出那張花就胡了，就算牌牆已經補不到牌也一樣
        const flowerWin = checkFlowerWin(next);
        if (flowerWin) return flowerWin;
        if (r.exhausted || !r.lastTile) return endInExhaustiveDraw(next);
        drawn = r.lastTile;
        next = { ...next, lastDrawnTileId: drawn.id, isKongDraw: true };
    }
    return checkHu(next.players[seat].hand) ? offerSelfHu(next, playerId, drawn) : next;
}

// ---------- dealing & rounds ----------

interface HandSetup {
    seats: MahjongSeat[];
    scores: number[];
    dealer: number;
    round: number;
    prevailingWind: number;
    lianZhuangCount: number;
    totalRounds: number;
    dice: number[];
    eventSeq: number;
}

function dealHand(setup: HandSetup, rng: Rng): MahjongGameState {
    const n = setup.seats.length;
    const { hands, wall, dealerExtraTile } = dealTiles(shuffleTiles(initializeMahjongDeck(), rng), n, setup.dealer);
    const players: MahjongPlayer[] = setup.seats.map((seat, i) => ({
        id: seat.id,
        name: seat.name,
        wind: (i - setup.dealer + n) % n,
        hand: hands[i],
        melds: [],
        discarded: [],
        flowers: [],
        score: setup.scores[i] ?? 0,
        discardCount: 0,
        ...(seat.auto ? { auto: true } : {}),
    }));
    const dealerId = players[setup.dealer].id;
    let state: MahjongGameState = {
        players,
        wall,
        wallCount: wall.length,
        currentTurn: dealerId,
        dice: setup.dice,
        prevailingWind: setup.prevailingWind,
        dealer: setup.dealer,
        round: setup.round,
        totalRounds: setup.totalRounds,
        gameStatus: 'playing',
        discardedTiles: [],
        lianZhuangCount: setup.lianZhuangCount,
        lastDrawnTileId: dealerExtraTile?.id ?? null,
        isKongDraw: false,
        anyClaim: false,
        passedHu: [],
        events: [],
        eventSeq: setup.eventSeq,
    };

    // 補花：莊家先補，再依序輪下去（補到花就繼續補）
    for (let k = 0; k < n; k++) {
        const seat = (setup.dealer + k) % n;
        const r = replaceFlowers(state, seat);
        if (r.revealed.length === 0) continue;
        state = pushEvent(r.state, 'flower', players[seat].id, r.revealed);
        if (seat === setup.dealer && dealerExtraTile && isFlower(dealerExtraTile)) {
            state = { ...state, lastDrawnTileId: r.lastTile?.id ?? null };
        }
    }

    const flowerWin = checkFlowerWin(state);
    if (flowerWin) return flowerWin;

    // 莊家補完花的 17 張就已經胡了（天胡）
    const dealerHand = state.players[setup.dealer].hand;
    if (checkHu(dealerHand)) {
        const tile = dealerHand.find(t => t.id === state.lastDrawnTileId) ?? dealerHand[dealerHand.length - 1];
        return offerSelfHu(state, dealerId, tile);
    }
    return state;
}

/** 開一將新牌局：擲骰決定起莊；3 人打 12 局、4 人打 16 局（都是 4 圈，連莊不算） */
export function createMahjongGame(seats: MahjongSeat[], rng: Rng = Math.random): MahjongGameState {
    if (seats.length < 3 || seats.length > 4) {
        throw new Error(`台灣麻將需要 3~4 位玩家，目前是 ${seats.length} 位`);
    }
    const dice = rollDice(rng);
    const dealer = (dice[0] + dice[1] + dice[2] - 1) % seats.length;
    return dealHand({
        seats,
        scores: seats.map(() => 0),
        dealer,
        round: 1,
        prevailingWind: 0,
        lianZhuangCount: 0,
        totalRounds: seats.length * 4,
        dice,
        eventSeq: 0,
    }, rng);
}

export interface NextRoundInfo {
    dealer: number;
    round: number;
    lianZhuangCount: number;
    prevailingWind: number;
    /** 全部局數打完了（最後一局莊家胡牌或流局時會連莊，還沒結束） */
    matchOver: boolean;
}

/** 一局結束後，下一局的莊家、局數、圈風（只對已結束的局有意義） */
export function getNextRoundInfo(state: MahjongGameState): NextRoundInfo {
    const n = state.players.length || 4;
    const dealerId = state.players[state.dealer]?.id;
    const dealerKeeps = state.endReason === 'exhaustive_draw' || (!!state.winner && state.winner === dealerId);
    const round = dealerKeeps ? state.round : state.round + 1;
    return {
        dealer: dealerKeeps ? state.dealer : (state.dealer + 1) % n,
        round,
        lianZhuangCount: dealerKeeps ? (state.lianZhuangCount || 0) + 1 : 0,
        prevailingWind: Math.floor((round - 1) / n) % 4,
        matchOver: round > (state.totalRounds || n * 4),
    };
}

/** 發下一局的牌；全部局數打完時回傳 null */
export function startNextMahjongRound(state: MahjongGameState, rng: Rng = Math.random): MahjongGameState | null {
    if (state.gameStatus !== 'ended') return null;
    const next = getNextRoundInfo(state);
    if (next.matchOver) return null;
    return dealHand({
        seats: state.players.map(p => ({ id: p.id, name: p.name, auto: p.auto })),
        scores: state.players.map(p => p.score || 0),
        dealer: next.dealer,
        round: next.round,
        prevailingWind: next.prevailingWind,
        lianZhuangCount: next.lianZhuangCount,
        totalRounds: state.totalRounds || state.players.length * 4,
        dice: rollDice(rng),
        eventSeq: state.eventSeq || 0,
    }, rng);
}

/**
 * 結算畫面按「下一局」。所有還在打的真人（電腦和托管的不算）都按了，就直接發下一局；
 * 否則先記下來，等其他人按或時間到。
 */
export function readyForNextRound(state: MahjongGameState, playerId: string, rng: Rng = Math.random): MahjongGameState | null {
    if (state.gameStatus !== 'ended' || getNextRoundInfo(state).matchOver) return null;
    if (seatOf(state, playerId) < 0) return null;
    const ready = state.readyNext || [];
    if (ready.includes(playerId)) return null;
    const nextReady = [...ready, playerId];
    const waiting = state.players.filter(p => !p.id.startsWith('bot_') && !p.auto && !nextReady.includes(p.id));
    if (waiting.length === 0) return startNextMahjongRound(state, rng);
    return { ...state, readyNext: nextReady };
}

// ---------- draw & discard ----------

/** 輪到的人摸一張；牌牆只剩留牌時流局 */
export function drawTile(state: MahjongGameState, playerId: string): MahjongGameState | null {
    if (state.gameStatus !== 'playing' || state.pendingAction || state.currentTurn !== playerId) return null;
    const seat = seatOf(state, playerId);
    if (seat < 0) return null;
    const player = state.players[seat];
    if (getPlayerTileState(player) !== 'need_draw') return null;
    if (drawableCount(state) <= 0) return endInExhaustiveDraw(state);

    const wall = state.wall.slice();
    const tile = wall.pop() as MahjongTile;
    const next = clearPass({
        ...state,
        players: replacePlayer(state.players, seat, { ...player, hand: sortHand([...player.hand, tile]) }),
        wall,
        wallCount: wall.length,
        lastDrawnTileId: tile.id,
        isKongDraw: false,
    }, playerId);
    return afterTileGained(next, seat, tile);
}

const claimRank = (c: MahjongClaim) => (c.canHu ? 3 : c.canPong || c.canKong ? 2 : c.canChi ? 1 : 0);
type DeferredClaim = NonNullable<MahjongPendingAction['deferred']>;
const DEFERRED_RANK: Record<DeferredClaim['type'], number> = { pong: 2, kong: 2, chi: 1 };

/** 只留下優先權比 rank 高的選項；一個都不剩的人就不用再問 */
function claimsAbove(actions: MahjongClaim[], rank: number): MahjongClaim[] {
    return actions
        .map(a => ({ playerId: a.playerId, canHu: !!a.canHu && rank < 3, canPong: !!a.canPong && rank < 2, canKong: !!a.canKong && rank < 2, canChi: !!a.canChi && rank < 1 }))
        .filter(a => a.canHu || a.canPong || a.canKong || a.canChi);
}

/** actions 依下家順序排列：取優先權最高的人，同優先權時離打牌者最近的下家先（截胡） */
function pickNextClaimant(actions: MahjongClaim[]): string {
    let best = actions[0];
    for (const a of actions) {
        if (claimRank(a) > claimRank(best)) best = a;
    }
    return best.playerId;
}

/** tile 被打出後，其他人可以做的事（依下家順序） */
function findClaims(state: MahjongGameState, fromSeat: number, tile: MahjongTile): MahjongClaim[] {
    const n = state.players.length;
    // 海底那張牌打出後只能胡（河底撈魚），不能再吃碰槓
    const tilesLeft = drawableCount(state) > 0;
    const claims: MahjongClaim[] = [];
    for (let offset = 1; offset < n; offset++) {
        const p = state.players[(fromSeat + offset) % n];
        const hand = p.hand || [];
        const claim: MahjongClaim = {
            playerId: p.id,
            canHu: !isPassed(state, p.id) && checkHu([...hand, tile]),
            canPong: tilesLeft && canPong(hand, tile),
            canKong: tilesLeft && canKong(hand, tile),
            canChi: tilesLeft && offset === 1 && canChi(hand, tile),
        };
        if (claim.canHu || claim.canPong || claim.canKong || claim.canChi) claims.push(claim);
    }
    return claims;
}

/** 輪到的人打出一張牌，接著看有沒有人要吃碰槓胡 */
export function discardTile(state: MahjongGameState, playerId: string, tileId: string, now: number = Date.now()): MahjongGameState | null {
    if (state.gameStatus !== 'playing' || state.pendingAction || state.currentTurn !== playerId) return null;
    const seat = seatOf(state, playerId);
    if (seat < 0) return null;
    const player = state.players[seat];
    if (getPlayerTileState(player) !== 'need_discard') return null;
    const tile = player.hand.find(t => t.id === tileId);
    if (!tile) return null;

    const base = pushEvent({
        ...state,
        players: replacePlayer(state.players, seat, {
            ...player,
            hand: player.hand.filter(t => t !== tile),
            discarded: [...(player.discarded || []), tile],
            discardCount: (player.discardCount || 0) + 1,
        }),
        discardedTiles: [...(state.discardedTiles || []), tile],
        lastDiscard: { tile, player: playerId, timestamp: now },
        lastDrawnTileId: null,
        isKongDraw: false,
    }, 'discard', playerId, [tile]);

    const claims = findClaims(base, seat, tile);
    if (claims.length === 0) {
        return { ...base, currentTurn: state.players[nextSeat(state, seat)].id, pendingAction: undefined };
    }
    return {
        ...base,
        pendingAction: { kind: 'discard', tile, fromPlayer: playerId, targetPlayers: [pickNextClaimant(claims)], actions: claims },
    };
}

// ---------- claims: chi / pong / kong / hu / skip ----------

interface ClaimContext {
    pa: MahjongPendingAction;
    kind: MahjongClaimKind;
    seat: number;
    player: MahjongPlayer;
    fromSeat: number;
}

function claimContext(state: MahjongGameState, playerId: string, flag: 'canHu' | 'canPong' | 'canKong' | 'canChi'): ClaimContext | null {
    const pa = state.pendingAction;
    if (state.gameStatus !== 'playing' || !pa || pa.targetPlayers?.[0] !== playerId) return null;
    if (!pa.actions.find(a => a.playerId === playerId)?.[flag]) return null;
    const kind = pendingKind(state) as MahjongClaimKind;
    if (flag !== 'canHu' && kind !== 'discard') return null;
    const seat = seatOf(state, playerId);
    if (seat < 0) return null;
    return { pa, kind, seat, player: state.players[seat], fromSeat: seatOf(state, pa.fromPlayer) };
}

/** 把別人打出的牌收走：從河裡拿掉、輪到收牌的人 */
function takeDiscard(state: MahjongGameState, ctx: ClaimContext, claimer: MahjongPlayer): MahjongGameState {
    const tileId = ctx.pa.tile.id;
    let players = replacePlayer(state.players, ctx.seat, claimer);
    if (ctx.fromSeat >= 0) {
        const from = players[ctx.fromSeat];
        players = replacePlayer(players, ctx.fromSeat, { ...from, discarded: (from.discarded || []).filter(t => t.id !== tileId) });
    }
    return {
        ...state,
        players,
        discardedTiles: (state.discardedTiles || []).filter(t => t.id !== tileId),
        currentTurn: claimer.id,
        pendingAction: undefined,
        lastDrawnTileId: null,
        isKongDraw: false,
        anyClaim: true,
    };
}

/** 能胡卻選吃、碰、槓：算放棄胡牌（過水） */
function declineHu(state: MahjongGameState, ctx: ClaimContext): MahjongGameState {
    return ctx.pa.actions.find(a => a.playerId === ctx.player.id)?.canHu ? addPass(state, ctx.player.id) : state;
}

/**
 * 一個人決定之後（不要，或記下一個比較低的動作），問下一個「還能贏過記下的動作」的人；
 * 沒有人了就執行記下的動作；什麼都沒有就輪到打牌者的下家（加槓的話完成槓牌）。
 */
function advanceClaims(state: MahjongGameState, pa: MahjongPendingAction, remaining: MahjongClaim[], deferred: DeferredClaim | undefined): MahjongGameState | null {
    const eligible = claimsAbove(remaining, deferred ? DEFERRED_RANK[deferred.type] : 0);
    const base: MahjongPendingAction = { kind: pa.kind, tile: pa.tile, fromPlayer: pa.fromPlayer, targetPlayers: pa.targetPlayers, actions: pa.actions };
    if (eligible.length > 0) {
        return { ...state, pendingAction: { ...base, targetPlayers: [pickNextClaimant(eligible)], actions: eligible, ...(deferred ? { deferred } : {}) } };
    }
    if (deferred) {
        // 優先權更高的人都不要：執行先記下的吃、碰、槓
        const flag = deferred.type === 'chi' ? 'canChi' : deferred.type === 'pong' ? 'canPong' : 'canKong';
        const ready: MahjongGameState = { ...state, pendingAction: { ...base, targetPlayers: [deferred.playerId], actions: [{ playerId: deferred.playerId, [flag]: true }] } };
        const done = deferred.type === 'chi'
            ? claimChi(ready, deferred.playerId, deferred.optionIndex ?? 0)
            : deferred.type === 'pong' ? claimPong(ready, deferred.playerId) : claimKong(ready, deferred.playerId);
        if (done) return done;
    }
    const fromSeat = seatOf(state, pa.fromPlayer);
    if (fromSeat < 0) return null;
    const cleared: MahjongGameState = { ...state, pendingAction: undefined };
    if (kindOf(pa) === 'robKong') return completeAddedKong(cleared, fromSeat, pa.tile);
    return { ...cleared, currentTurn: state.players[nextSeat(state, fromSeat)].id };
}

/**
 * 吃、碰、槓之前先看優先權（胡 ＞ 碰、槓 ＞ 吃）：還有別人能做更優先的動作，就先記下來等他們決定。
 * 可以直接做的話回傳 null。
 */
function deferIfOutranked(state: MahjongGameState, ctx: ClaimContext, type: DeferredClaim['type'], optionIndex?: number): MahjongGameState | null {
    const { pa, player } = ctx;
    const rank = DEFERRED_RANK[type];
    const others = pa.actions.filter(a => a.playerId !== player.id);
    if (!others.some(a => claimRank(a) > rank)) return null;
    const current = pa.deferred;
    const deferred: DeferredClaim = current && DEFERRED_RANK[current.type] >= rank
        ? current
        : { playerId: player.id, type, ...(optionIndex !== undefined ? { optionIndex } : {}) };
    return advanceClaims(declineHu(state, ctx), pa, others, deferred);
}

function withMeld(player: MahjongPlayer, used: MahjongTile[], meld: MahjongMeld): MahjongPlayer {
    return { ...player, hand: player.hand.filter(t => !used.includes(t)), melds: [...(player.melds || []), meld] };
}

export function claimPong(state: MahjongGameState, playerId: string): MahjongGameState | null {
    const ctx = claimContext(state, playerId, 'canPong');
    if (!ctx || ctx.fromSeat < 0 || ctx.fromSeat === ctx.seat) return null;
    const { pa, player } = ctx;
    const used = player.hand.filter(t => sameKind(t, pa.tile)).slice(0, 2);
    if (used.length < 2) return null;
    const waiting = deferIfOutranked(state, ctx, 'pong');
    if (waiting) return waiting;
    const next = takeDiscard(declineHu(state, ctx), ctx, withMeld(player, used, { type: 'pong', tiles: [...used, pa.tile], fromPlayer: pa.fromPlayer }));
    return pushEvent(next, 'pong', playerId, [pa.tile]);
}

/** 槓牌後從牌尾補一張（補到花就再補）；補到就胡的話先問要不要胡（槓上開花） */
function drawReplacement(state: MahjongGameState, seat: number): MahjongGameState {
    if (drawableCount(state) <= 0) return endInExhaustiveDraw(state);
    const wall = state.wall.slice();
    const tile = wall.shift() as MahjongTile;
    const player = state.players[seat];
    const next = clearPass({
        ...state,
        players: replacePlayer(state.players, seat, { ...player, hand: sortHand([...player.hand, tile]) }),
        wall,
        wallCount: wall.length,
        lastDrawnTileId: tile.id,
        isKongDraw: true,
    }, player.id);
    return afterTileGained(next, seat, tile);
}

/** 明槓：槓別人打出的牌 */
export function claimKong(state: MahjongGameState, playerId: string): MahjongGameState | null {
    const ctx = claimContext(state, playerId, 'canKong');
    if (!ctx || ctx.fromSeat < 0 || ctx.fromSeat === ctx.seat || drawableCount(state) <= 0) return null;
    const { pa, player } = ctx;
    const used = player.hand.filter(t => sameKind(t, pa.tile)).slice(0, 3);
    if (used.length < 3) return null;
    const waiting = deferIfOutranked(state, ctx, 'kong');
    if (waiting) return waiting;
    const taken = takeDiscard(declineHu(state, ctx), ctx, withMeld(player, used, { type: 'kong', tiles: [...used, pa.tile], fromPlayer: pa.fromPlayer }));
    return drawReplacement(pushEvent(taken, 'kong', playerId, [pa.tile]), ctx.seat);
}

/** 吃這張牌有哪些組合（順序對應 claimChi 的 optionIndex） */
export function getChiOptions(state: MahjongGameState, playerId: string): MahjongTile[][] {
    const pa = state.pendingAction;
    const seat = seatOf(state, playerId);
    if (!pa || seat < 0) return [];
    return findChiTiles(state.players[seat].hand || [], pa.tile);
}

export function claimChi(state: MahjongGameState, playerId: string, optionIndex = 0): MahjongGameState | null {
    const ctx = claimContext(state, playerId, 'canChi');
    if (!ctx || ctx.fromSeat < 0 || nextSeat(state, ctx.fromSeat) !== ctx.seat) return null;
    const { pa, player } = ctx;
    const used = findChiTiles(player.hand, pa.tile)[optionIndex];
    if (!used) return null;
    const waiting = deferIfOutranked(state, ctx, 'chi', optionIndex);
    if (waiting) return waiting;
    const next = takeDiscard(declineHu(state, ctx), ctx, withMeld(player, used, { type: 'chow', tiles: sortHand([...used, pa.tile]), fromPlayer: pa.fromPlayer }));
    return pushEvent(next, 'chi', playerId, sortHand([...used, pa.tile]));
}

// ---------- 暗槓、加槓 ----------

export interface SelfKongOption {
    tile: MahjongTile;
    type: 'concealed' | 'added';
}

/** 自己的回合（摸牌之後、打牌之前）可以暗槓或加槓的牌 */
export function getSelfKongOptions(state: MahjongGameState, playerId: string): SelfKongOption[] {
    if (state.gameStatus !== 'playing' || state.pendingAction || state.currentTurn !== playerId) return [];
    const seat = seatOf(state, playerId);
    if (seat < 0) return [];
    const player = state.players[seat];
    // 吃、碰之後要先打牌（lastDrawnTileId 是 null）；牌牆沒牌可補也不能槓
    if (getPlayerTileState(player) !== 'need_discard' || !state.lastDrawnTileId || drawableCount(state) <= 0) return [];
    const options: SelfKongOption[] = [];
    const seen = new Set<number>();
    for (const t of player.hand) {
        const k = kindIndex(t);
        if (seen.has(k)) continue;
        seen.add(k);
        if (player.hand.filter(x => sameKind(x, t)).length === 4) {
            options.push({ tile: t, type: 'concealed' });
        } else if ((player.melds || []).some(m => m.type === 'pong' && sameKind(m.tiles[0], t))) {
            options.push({ tile: t, type: 'added' });
        }
    }
    return options;
}

/** 加槓沒有人搶：把那張牌加進碰的那組，補一張 */
function completeAddedKong(state: MahjongGameState, seat: number, tile: MahjongTile): MahjongGameState | null {
    const player = state.players[seat];
    const meldIndex = (player.melds || []).findIndex(m => m.type === 'pong' && sameKind(m.tiles[0], tile));
    if (meldIndex < 0 || !player.hand.some(t => t.id === tile.id)) return null;
    const melds = player.melds.slice();
    melds[meldIndex] = { ...melds[meldIndex], type: 'kong', added: true, tiles: [...melds[meldIndex].tiles, tile] };
    const next: MahjongGameState = {
        ...state,
        pendingAction: undefined,
        players: replacePlayer(state.players, seat, { ...player, hand: player.hand.filter(t => t.id !== tile.id), melds }),
        lastDrawnTileId: null,
    };
    return drawReplacement(next, seat);
}

/** 暗槓（手上四張一樣）或加槓（碰過的再摸到第四張）；加槓時別人可以搶槓 */
export function declareSelfKong(state: MahjongGameState, playerId: string, tileId: string): MahjongGameState | null {
    const seat = seatOf(state, playerId);
    if (seat < 0) return null;
    const player = state.players[seat];
    const tile = player.hand.find(t => t.id === tileId);
    if (!tile) return null;
    const option = getSelfKongOptions(state, playerId).find(o => sameKind(o.tile, tile));
    if (!option) return null;

    if (option.type === 'concealed') {
        const used = player.hand.filter(t => sameKind(t, tile));
        const next: MahjongGameState = {
            ...state,
            players: replacePlayer(state.players, seat, withMeld(player, used, { type: 'kong', tiles: used, concealed: true })),
            anyClaim: true,
            lastDrawnTileId: null,
        };
        return drawReplacement(pushEvent(next, 'concealedKong', playerId), seat);
    }

    // 加槓：先問能胡這張牌的人要不要搶槓（依下家順序）
    const n = state.players.length;
    const robbers: MahjongClaim[] = [];
    for (let offset = 1; offset < n; offset++) {
        const p = state.players[(seat + offset) % n];
        if (!isPassed(state, p.id) && checkHu([...p.hand, tile])) robbers.push({ playerId: p.id, canHu: true });
    }
    const declared = pushEvent({ ...state, anyClaim: true }, 'addedKong', playerId, [tile]);
    if (robbers.length > 0) {
        return {
            ...declared,
            pendingAction: { kind: 'robKong', tile, fromPlayer: playerId, targetPlayers: [robbers[0].playerId], actions: robbers },
        };
    }
    return completeAddedKong(declared, seat, tile);
}

// ---------- 胡牌與算錢 ----------

interface Settlement {
    deltas: number[];
    scoring: MahjongScoring;
    isLastTile: boolean;
}

/**
 * 算台與付錢。自摸時其他每家都付，胡別人的牌時只有放槍（或加槓被搶）的人付。
 * 莊家台（莊 1 台 + 連 n 拉 n 的 2n 台）只算在「莊家贏」或「莊家付」的那幾筆。
 */
function settleHu(
    state: MahjongGameState, winnerSeat: number, concealed: MahjongTile[], tile: MahjongTile,
    kind: MahjongClaimKind, payerSeat: number | null, heavenly: 'tian' | 'di' | 'ren' | null
): Settlement {
    const winner = state.players[winnerSeat];
    const isZimo = kind === 'self';
    const isLastTile = drawableCount(state) === 0;
    const ctx = {
        player: { ...winner, hand: concealed },
        winningTile: tile,
        isZimo,
        isLastTile,
        isKongDraw: isZimo && !!state.isKongDraw && !heavenly,
        isRobKong: kind === 'robKong',
        heavenly,
        prevailingWind: state.prevailingWind,
        seatWind: winner.wind,
        lianZhuangCount: state.lianZhuangCount || 0,
    };
    const withDealer = calculateScore({ ...ctx, isDealer: true });
    const withoutDealer = calculateScore({ ...ctx, isDealer: false });
    const winnerIsDealer = winnerSeat === state.dealer;
    const payers = isZimo ? state.players.map((_, i) => i).filter(i => i !== winnerSeat) : [payerSeat as number];

    const deltas = state.players.map(() => 0);
    for (const seat of payers) {
        const pay = (winnerIsDealer || seat === state.dealer ? withDealer : withoutDealer).totalPoints;
        deltas[seat] -= pay;
        deltas[winnerSeat] += pay;
    }

    let scoring: MahjongScoring = withoutDealer;
    if (winnerIsDealer || (!isZimo && payerSeat === state.dealer)) {
        scoring = withDealer;
    } else if (isZimo && withDealer.totalPoints > withoutDealer.totalPoints) {
        scoring = {
            ...withoutDealer,
            dealerExtra: {
                fan: withDealer.totalFan - withoutDealer.totalFan,
                points: withDealer.totalPoints - withoutDealer.totalPoints,
            },
        };
    }
    return { deltas, scoring, isLastTile };
}

/** 胡牌：自摸（那張牌已經在手上）、胡別人打出的牌、搶槓 */
export function claimHu(state: MahjongGameState, playerId: string): MahjongGameState | null {
    const ctx = claimContext(state, playerId, 'canHu');
    if (!ctx) return null;
    const { pa, kind, seat, player } = ctx;
    const tile = pa.tile;

    let concealed: MahjongTile[];
    let next: MahjongGameState;
    let payerSeat: number | null = null;
    if (kind === 'self') {
        if (pa.fromPlayer !== playerId || !player.hand.some(t => t.id === tile.id)) return null;
        concealed = player.hand.filter(t => t.id !== tile.id);
        next = state;
    } else if (kind === 'discard') {
        if (ctx.fromSeat < 0 || ctx.fromSeat === seat) return null;
        concealed = player.hand;
        // 胡的那張從河裡拿進手牌
        next = takeDiscard(state, ctx, { ...player, hand: sortHand([...player.hand, tile]) });
        payerSeat = ctx.fromSeat;
    } else {
        // 搶槓：那張牌從加槓的人手上拿過來
        const kongSeat = ctx.fromSeat;
        if (kongSeat < 0 || kongSeat === seat) return null;
        const kongPlayer = state.players[kongSeat];
        if (!kongPlayer.hand.some(t => t.id === tile.id)) return null;
        let players = replacePlayer(state.players, kongSeat, { ...kongPlayer, hand: kongPlayer.hand.filter(t => t.id !== tile.id) });
        players = replacePlayer(players, seat, { ...player, hand: sortHand([...player.hand, tile]) });
        concealed = player.hand;
        next = { ...state, players };
        payerSeat = kongSeat;
    }
    if (!checkHu([...concealed, tile])) return null;

    // 天胡、地胡、人胡：這局還沒有人吃碰槓，胡的人也還沒打過牌
    let heavenly: 'tian' | 'di' | 'ren' | null = null;
    if (!state.anyClaim && (player.discardCount || 0) === 0) {
        if (kind === 'self') heavenly = seat === state.dealer ? 'tian' : 'di';
        else if (kind === 'discard' && seat !== state.dealer) heavenly = 'ren';
    }

    const { deltas, scoring, isLastTile } = settleHu(state, seat, concealed, tile, kind, payerSeat, heavenly);
    return pushEvent({
        ...next,
        players: next.players.map((p, i) => ({ ...p, score: (p.score || 0) + deltas[i] })),
        gameStatus: 'ended',
        endReason: kind === 'self' ? 'zimo' : 'hu',
        winType: kind === 'robKong' ? 'robKong' : undefined,
        winner: playerId,
        loser: payerSeat === null ? undefined : state.players[payerSeat].id,
        winningHand: sortHand([...concealed, tile]),
        winningTile: tile,
        scoringResult: scoring,
        isZimo: kind === 'self',
        isLastTile,
        pendingAction: undefined,
        currentTurn: playerId,
        roundDeltas: deltas,
        passedHu: [],
    }, kind === 'self' ? 'zimo' : kind === 'robKong' ? 'robKong' : 'hu', playerId, [tile]);
}

/** 放棄這次機會：換下一個可以動作的人；沒有人了就輪到打牌者的下家摸牌（加槓的話就完成槓牌） */
export function skipClaim(state: MahjongGameState, playerId: string): MahjongGameState | null {
    const pa = state.pendingAction;
    if (state.gameStatus !== 'playing' || !pa || pa.targetPlayers?.[0] !== playerId) return null;
    const kind = pendingKind(state);
    const mine = pa.actions.find(a => a.playerId === playerId);
    // 過水：別人打出（或加槓）的牌能胡卻不胡，自己再摸牌之前不能胡別人的牌
    const passed = mine?.canHu && kind !== 'self' ? addPass(state, playerId) : state;

    // 不胡自摸的牌：繼續打牌
    if (kind === 'self') return { ...passed, pendingAction: undefined };

    return advanceClaims(passed, pa, pa.actions.filter(a => a.playerId !== playerId), pa.deferred);
}

// ---------- 提示：聽牌、剩幾張 ----------

/** 從 viewer 看得到的牌（自己手牌、所有人打出的牌、明的副露）各有幾張 */
export function countVisibleKinds(state: MahjongGameState, viewerId: string): number[] {
    const counts = new Array<number>(34).fill(0);
    const add = (t: MahjongTile) => {
        const k = kindIndex(t);
        if (k >= 0) counts[k]++;
    };
    for (const p of state.players) {
        if (p.id === viewerId) (p.hand || []).forEach(add);
        for (const m of p.melds || []) {
            if (m.concealed && p.id !== viewerId) continue;
            m.tiles.forEach(add);
        }
    }
    (state.discardedTiles || []).forEach(add);
    return counts;
}

export interface WaitInfo {
    kind: number;
    suit: MahjongTile['suit'];
    value: number;
    /** 還沒看到的張數（可能還在牌牆或別人手上） */
    remaining: number;
}

/** 這副 3n+1 張的手牌聽哪些牌、每種還剩幾張 */
export function getWaitInfo(hand: MahjongTile[], visible: number[]): WaitInfo[] {
    return getWinningKinds(hand).map(k => ({ kind: k, ...kindFromIndex(k), remaining: Math.max(0, 4 - visible[k]) }));
}

/** 該打牌時，打掉每一種牌之後會聽什麼（key 是 kindIndex；不會聽牌的不列） */
export function getDiscardHints(state: MahjongGameState, playerId: string): Map<number, WaitInfo[]> {
    const hints = new Map<number, WaitInfo[]>();
    const player = state.players.find(p => p.id === playerId);
    if (!player || getPlayerTileState(player) !== 'need_discard') return hints;
    const visible = countVisibleKinds(state, playerId);
    for (const t of player.hand) {
        const k = kindIndex(t);
        if (hints.has(k)) continue;
        const rest = player.hand.filter(x => x !== t);
        const waits = getWaitInfo(rest, visible);
        if (waits.length > 0) hints.set(k, waits);
    }
    return hints;
}

// ---------- bots ----------

export function decideBotClaim(state: MahjongGameState, botId: string, rng: Rng = Math.random): MahjongBotDecision {
    const pa = state.pendingAction;
    if (!pa || pa.targetPlayers?.[0] !== botId) return 'skip';
    const action = pa.actions.find(a => a.playerId === botId);
    if (!action) return 'skip';
    if (action.canHu) return 'hu';
    if (action.canKong && rng() < 0.8) return 'kong';
    if (action.canPong && rng() < 0.7) return 'pong';
    if (action.canChi && rng() < 0.5) return 'chi';
    return 'skip';
}

/** 牌越有用分數越高：對子、刻子、相鄰的數牌 */
function keepScore(hand: MahjongTile[], tile: MahjongTile): number {
    const copies = hand.filter(t => sameKind(t, tile)).length - 1;
    const score = copies * 4;
    if (tile.suit === 'wind' || tile.suit === 'dragon') return score - 1;
    const has = (d: number) => hand.some(t => t.suit === tile.suit && t.value === tile.value + d);
    return score
        + (has(-1) ? 3 : 0) + (has(1) ? 3 : 0)
        + (has(-2) ? 1 : 0) + (has(2) ? 1 : 0)
        - (tile.value === 1 || tile.value === 9 ? 0.5 : 0);
}

/** 電腦打牌：打完能聽牌就選剩最多張可胡的；不然丟掉最沒用的那張 */
export function chooseBotDiscard(state: MahjongGameState, botId: string): string | null {
    const seat = seatOf(state, botId);
    const hand = seat >= 0 ? state.players[seat].hand || [] : [];
    if (hand.length === 0) return null;
    const visible = countVisibleKinds(state, botId);
    let best: MahjongTile | null = null;
    let bestScore = -Infinity;
    const seen = new Set<number>();
    for (const t of hand) {
        const k = kindIndex(t);
        if (seen.has(k)) continue;
        seen.add(k);
        const waits = getWaitInfo(hand.filter(x => x !== t), visible);
        const outs = waits.reduce((sum, w) => sum + w.remaining, 0);
        const score = waits.length > 0 ? 1000 + outs * 10 + waits.length : -keepScore(hand, t);
        if (score > bestScore) {
            best = t;
            bestScore = score;
        }
    }
    return best ? best.id : null;
}

/** 摸牌（需要的話）；摸到能胡就胡 */
function drawForAuto(state: MahjongGameState, playerId: string): MahjongGameState | null {
    const seat = seatOf(state, playerId);
    if (seat < 0 || getPlayerTileState(state.players[seat]) !== 'need_draw') return state;
    const drawn = drawTile(state, playerId);
    if (!drawn || drawn.gameStatus !== 'playing') return drawn;
    if (drawn.pendingAction) return claimHu(drawn, playerId) ?? drawn;
    return drawn;
}

/** 電腦走一步：回應吃碰槓胡，或是摸牌、槓牌、打牌（一次寫入） */
export function runBotStep(state: MahjongGameState, botId: string, rng: Rng = Math.random): MahjongGameState | null {
    if (state.gameStatus !== 'playing') return null;
    const pa = state.pendingAction;
    if (pa) {
        if (pa.targetPlayers?.[0] !== botId) return null;
        const decision = decideBotClaim(state, botId, rng);
        let result: MahjongGameState | null = null;
        if (decision === 'hu') result = claimHu(state, botId);
        else if (decision === 'kong') result = claimKong(state, botId);
        else if (decision === 'pong') result = claimPong(state, botId);
        else if (decision === 'chi') result = claimChi(state, botId, Math.floor(rng() * getChiOptions(state, botId).length));
        return result ?? skipClaim(state, botId);
    }
    if (state.currentTurn !== botId) return null;

    let current = drawForAuto(state, botId);
    if (!current) return null;
    if (current.gameStatus !== 'playing' || current.pendingAction) return current;

    // 暗槓、加槓（槓完補牌，最多連續四次）
    for (let i = 0; i < 4; i++) {
        const options = getSelfKongOptions(current, botId);
        if (options.length === 0 || rng() < 0.15) break;
        const kong = declareSelfKong(current, botId, options[0].tile.id);
        if (!kong) break;
        current = kong;
        if (current.gameStatus !== 'playing') return current;
        if (current.pendingAction) {
            // 補到的牌胡了就胡；有人可以搶槓的話等他們決定
            return pendingKind(current) === 'self' ? claimHu(current, botId) ?? current : current;
        }
    }

    const tileId = chooseBotDiscard(current, botId);
    const discarded = tileId ? discardTile(current, botId, tileId) : null;
    return discarded ?? (current !== state ? current : null);
}

/**
 * 托管或超時時替玩家走一步：能胡就胡，其他的吃碰槓都不要。
 * smart：托管時用電腦的選牌；超時時打掉剛摸的那張（摸什麼打什麼）。
 */
export function runAutoStep(state: MahjongGameState, playerId: string, smart: boolean): MahjongGameState | null {
    if (state.gameStatus !== 'playing') return null;
    const pa = state.pendingAction;
    if (pa) {
        if (pa.targetPlayers?.[0] !== playerId) return null;
        return claimHu(state, playerId) ?? skipClaim(state, playerId);
    }
    if (state.currentTurn !== playerId) return null;
    const current = drawForAuto(state, playerId);
    if (!current) return null;
    if (current.gameStatus !== 'playing' || current.pendingAction) return current;
    const hand = current.players[seatOf(current, playerId)]?.hand || [];
    const drawnId = current.lastDrawnTileId && hand.some(t => t.id === current.lastDrawnTileId) ? current.lastDrawnTileId : null;
    const tileId = (!smart && drawnId) || chooseBotDiscard(current, playerId);
    const discarded = tileId ? discardTile(current, playerId, tileId) : null;
    return discarded ?? (current !== state ? current : null);
}

/** 玩家超時：替他走一步；連續超時太多次就自動托管 */
export function runTimeoutStep(state: MahjongGameState, playerId: string): MahjongGameState | null {
    const acted = runAutoStep(state, playerId, false);
    if (!acted) return null;
    const seat = seatOf(acted, playerId);
    if (seat < 0) return acted;
    const p = acted.players[seat];
    const timeouts = (p.timeouts || 0) + 1;
    const goAuto = timeouts >= MAX_TIMEOUTS && !p.auto;
    const next: MahjongGameState = { ...acted, players: replacePlayer(acted.players, seat, { ...p, timeouts, ...(goAuto ? { auto: true } : {}) }) };
    return goAuto ? pushEvent(next, 'auto', playerId) : next;
}

/** 開關托管 */
export function setAutoPlay(state: MahjongGameState, playerId: string, on: boolean): MahjongGameState | null {
    const seat = seatOf(state, playerId);
    if (seat < 0) return null;
    const p = state.players[seat];
    if (!!p.auto === on) return null;
    return pushEvent({ ...state, players: replacePlayer(state.players, seat, { ...p, auto: on, timeouts: 0 }) }, on ? 'auto' : 'manual', playerId);
}

/** 玩家自己動作了：超時次數歸零 */
export function markActive(state: MahjongGameState, playerId: string): MahjongGameState {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !state.players[seat].timeouts) return state;
    return { ...state, players: replacePlayer(state.players, seat, { ...state.players[seat], timeouts: 0 }) };
}

// ---------- Firebase helpers ----------

type Raw = Record<string, unknown>;
const asRecord = (v: unknown): Raw => (v !== null && typeof v === 'object' ? (v as Raw) : {});
const asNumber = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Firebase 會把陣列存成物件、把空陣列整個刪掉：讀回來時一律轉回陣列 */
function toArray<T>(value: unknown): T[] {
    if (Array.isArray(value)) return value.filter(v => v !== null && v !== undefined) as T[];
    if (value !== null && typeof value === 'object') return Object.values(value as Record<string, T>);
    return [];
}

/** 把 Firebase 讀到的原始資料整理成完整的 MahjongGameState */
export function normalizeMahjongState(raw: unknown): MahjongGameState {
    const data = asRecord(raw);
    const players: MahjongPlayer[] = toArray<Raw>(data.players).map(p => ({
        ...(p as unknown as MahjongPlayer),
        hand: toArray<MahjongTile>(p.hand),
        discarded: toArray<MahjongTile>(p.discarded),
        flowers: toArray<MahjongTile>(p.flowers),
        melds: toArray<Raw>(p.melds).map(m => ({ ...(m as unknown as MahjongMeld), tiles: toArray<MahjongTile>(m.tiles) })),
        score: asNumber(p.score, 0),
        wind: asNumber(p.wind, 0),
    }));
    const wall = toArray<MahjongTile>(data.wall);
    const state: MahjongGameState = {
        ...(data as unknown as MahjongGameState),
        players,
        wall,
        wallCount: wall.length,
        dice: toArray<number>(data.dice),
        prevailingWind: asNumber(data.prevailingWind, 0),
        dealer: asNumber(data.dealer, 0),
        round: asNumber(data.round, 1),
        totalRounds: asNumber(data.totalRounds, (players.length || 4) * 4),
        gameStatus: (data.gameStatus as MahjongGameState['gameStatus']) || 'playing',
        currentTurn: typeof data.currentTurn === 'string' ? data.currentTurn : '',
        discardedTiles: toArray<MahjongTile>(data.discardedTiles),
        lianZhuangCount: asNumber(data.lianZhuangCount, 0),
        passedHu: toArray<string>(data.passedHu),
        events: toArray<Raw>(data.events).map(e => ({ ...(e as unknown as MahjongEvent), ...(e.tiles ? { tiles: toArray<MahjongTile>(e.tiles) } : {}) })),
        eventSeq: asNumber(data.eventSeq, 0),
    };
    if (data.pendingAction) {
        const pa = asRecord(data.pendingAction);
        state.pendingAction = {
            ...(pa as unknown as MahjongPendingAction),
            targetPlayers: toArray<string>(pa.targetPlayers),
            actions: toArray<MahjongClaim>(pa.actions),
        };
    }
    if (data.winningHand) state.winningHand = toArray<MahjongTile>(data.winningHand);
    if (data.readyNext) state.readyNext = toArray<string>(data.readyNext);
    if (data.roundDeltas) state.roundDeltas = toArray<number>(data.roundDeltas);
    if (data.scoringResult) {
        const sr = asRecord(data.scoringResult);
        state.scoringResult = { ...(sr as unknown as MahjongScoring), items: toArray<MahjongScoring['items'][number]>(sr.items) };
    }
    return state;
}

/** Firebase 不接受 undefined：拿掉物件裡值是 undefined 的欄位 */
export function toFirebaseValue<T>(value: T): T {
    if (Array.isArray(value)) return value.map(v => (v === undefined ? null : toFirebaseValue(v))) as T;
    if (value !== null && typeof value === 'object') {
        const out: Raw = {};
        for (const [k, v] of Object.entries(value)) {
            if (v !== undefined) out[k] = toFirebaseValue(v);
        }
        return out as T;
    }
    return value;
}

/** 只寫有變動的欄位；變成 undefined 的欄位寫 null（Firebase 會刪掉） */
export function toFirebasePatch(prev: MahjongGameState, next: MahjongGameState): Raw {
    const a = prev as unknown as Raw;
    const b = next as unknown as Raw;
    const patch: Raw = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (a[key] === b[key]) continue;
        patch[key] = b[key] === undefined ? null : toFirebaseValue(b[key]);
    }
    return patch;
}
