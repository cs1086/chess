import type { ShowHandActionType, ShowHandGameState, ShowHandLogEntry, ShowHandMove } from './types';
import { cardCode } from './cards';
import { analyzeUp, evalContext } from './hands';
import { SHOW_HAND_STREET, showHandTimingText } from './rules';
import { finishHand } from './settle';
import {
    canStillBet, handCap, isLegacyShowHand, isLive, isLocked, liveSeats, maxBet, potTotal, pushEvent, seatOf, seatsFrom, showHandOpen,
    stackOf, streetCap
} from './table';

/*
 * 下注的狀態機（規格 §2.4、§3）。
 * - 每輪由明牌最大的人先說話（只在還能行動的人之間比），再依座位方向輪流。
 * - 動作：過牌、下注、跟注、加注、梭哈、棄牌。每人每輪最多加注一次；開該輪第一注的下注不算加注。
 * - 金額一律用「本手累計下注 T」表示：下注到、加注到。T 不得超過本輪上限 C_r，金額要是 U 的倍數，
 *   例外是剛好加到上限（或自由全下制的全下）。
 * - 任何人的 T 達到梭哈額就鎖定：本輪其他人只能跟或棄，之後不再下注，發完牌直接開牌。
 * - 自由全下制：跟不起可以全下跟注（形成邊池）；不足額的全下加注不重開加注；能行動的人不到兩個就不再下注。
 */

export interface ShowHandLegal {
    /** 輪到這位玩家下注 */
    canAct: boolean;
    check: boolean;
    fold: boolean;
    /** 跟注：補到 to（自由全下制籌碼不夠時是全下跟注） */
    call: { to: number; cost: number; allIn: boolean } | null;
    /** 下注（本輪還沒人下注）：to 的範圍；min～max 之間要是 U 的倍數，max 一定可以 */
    bet: { min: number; max: number } | null;
    /** 加注：to 的範圍，規則同上 */
    raise: { min: number; max: number } | null;
    /** 梭哈：下注或加注到梭哈額（自由全下制是全下） */
    showHand: { to: number; cost: number; allIn: boolean } | null;
    /** 底注 U，也是金額的單位 */
    unit: number;
    /** B：目前要跟到的金額 */
    current: number;
    /** T：自己本手已下注 */
    myBet: number;
    /** 要跟的差額 */
    toCall: number;
    /** M：自己這一手能下注的籌碼 */
    stack: number;
    /** 本輪累計上限 C_r */
    streetCap: number;
    /** 梭哈額 S（自由全下制是 E） */
    handCap: number;
    locked: boolean;
    pot: number;
    /** 首家須下注：現在不能過牌 */
    mustBet: boolean;
}

export type ActionCheck = { ok: true; to: number } | { ok: false; reason: string };

const fail = (reason: string): ActionCheck => ({ ok: false, reason });

/** 輪到 playerId 下注 */
export function isTurn(state: ShowHandGameState, playerId: string): boolean {
    return !isLegacyShowHand(state) && state.gameStatus === 'playing' && state.phase === 'bet' && !!playerId && state.currentTurn === playerId;
}

/** 金額要是 unit 的倍數時，向上取整 */
const ceilTo = (x: number, unit: number) => Math.ceil(x / unit) * unit;

/** 自由全下制：已經行動過的人，遇到不足額的全下加注不能再加注 */
function raiseReopened(state: ShowHandGameState, seat: number): boolean {
    const p = state.players[seat];
    return state.rules.cap !== 'free' || !p.acted || p.actedSeq < state.raiseSeq;
}

/** 這位玩家現在能做的動作和金額範圍（按鈕、滑桿、電腦都用這個） */
export function legalActions(state: ShowHandGameState, playerId: string): ShowHandLegal {
    const seat = seatOf(state, playerId);
    const p = seat >= 0 ? state.players[seat] : null;
    const U = state.ante;
    const B = maxBet(state);
    const X = handCap(state);
    const cap = streetCap(state, X);
    const locked = isLocked(state);
    const info = {
        unit: U,
        current: B,
        myBet: p?.bet ?? 0,
        toCall: p ? Math.max(0, B - p.bet) : 0,
        stack: p ? stackOf(p) : 0,
        streetCap: cap,
        handCap: X,
        locked,
        pot: potTotal(state),
    };
    if (!p || !isTurn(state, playerId) || !isLive(p)) {
        return { ...info, canAct: false, check: false, fold: false, call: null, bet: null, raise: null, showHand: null, mustBet: false };
    }
    const M = stackOf(p);
    const free = state.rules.cap === 'free';
    const hi = Math.min(cap, M);
    const canGoHigher = !locked && hi > B;
    const reopened = raiseReopened(state, seat);
    let call: ShowHandLegal['call'] = null;
    if (B > p.bet) {
        const to = Math.min(B, M);
        call = { to, cost: to - p.bet, allIn: to === M };
    }
    const bet = canGoHigher && !state.opened ? { min: Math.min(B + U, hi), max: hi } : null;
    const raise = canGoHigher && state.opened && !p.raised && reopened ? { min: Math.min(B + ceilTo(state.minRaise, U), hi), max: hi } : null;
    let showHand: ShowHandLegal['showHand'] = null;
    if (!locked && showHandOpen(state) && (!state.opened || (!p.raised && reopened))) {
        // 自由全下制：全下，但超過任何對手跟得起的部分不算
        const others = state.players.filter((o, i) => i !== seat && isLive(o)).map(stackOf);
        const to = free ? Math.min(M, Math.max(0, ...others)) : X;
        if (to > B && to <= M) showHand = { to, cost: to - p.bet, allIn: to === M };
    }
    const mustBet = state.rules.mustOpen && !!bet;
    return { ...info, canAct: true, check: p.bet >= B && !mustBet, fold: true, call, bet, raise, showHand, mustBet };
}

function amountCheck(to: number | undefined, range: { min: number; max: number }, L: ShowHandLegal, kind: 'bet' | 'raise'): ActionCheck {
    if (typeof to !== 'number' || !Number.isInteger(to)) return fail('請選擇金額');
    if (to > range.max) return fail(to > L.stack ? '籌碼不夠' : `超過這一輪的上限，本手累計最多下到 ${range.max}`);
    if (to < range.min) {
        return fail(kind === 'bet' ? `下注至少 ${range.min - L.current}` : `加注至少要加到 ${range.min}（本手累計）`);
    }
    if (to !== range.max && (to - L.current) % L.unit !== 0) return fail(`金額要是底注 ${L.unit} 的倍數`);
    return { ok: true, to };
}

/** 這個動作現在合不合法；不合法時附上給玩家看的原因 */
export function checkAction(state: ShowHandGameState, playerId: string, move: ShowHandMove): ActionCheck {
    if (isLegacyShowHand(state)) return fail('這是舊版的牌局，不能繼續');
    const seat = seatOf(state, playerId);
    if (seat < 0) return fail('觀戰中不能行動');
    const p = state.players[seat];
    if (state.gameStatus !== 'playing') return fail('這一手已經結束了');
    if (p.out) return fail('你已經出局了');
    if (!p.inHand) return fail('你這一手沒有參加');
    if (p.folded) return fail('你已經棄牌了');
    if (state.phase === 'choose') return fail('請先選好要亮出的明牌');
    if (state.currentTurn !== playerId) return fail('還沒輪到你');
    const L = legalActions(state, playerId);
    switch (move.type) {
        case 'fold':
            return { ok: true, to: p.bet };
        case 'check':
            if (L.toCall > 0) return fail(`有人下注了，要跟注 ${L.toCall} 或棄牌`);
            if (L.mustBet) return fail('本房規定首家要下注，不能過牌');
            return { ok: true, to: p.bet };
        case 'call':
            if (!L.call) return fail('沒有人下注，不用跟注，可以過牌');
            return { ok: true, to: L.call.to };
        case 'bet':
            if (L.locked) return fail('已經有人梭哈，只能跟注或棄牌');
            if (state.opened) return fail('這一輪已經有人下注了，請用加注');
            if (!L.bet) return fail(`這一輪的上限是 ${L.streetCap}，不能再下注`);
            return amountCheck(move.to, L.bet, L, 'bet');
        case 'raise':
            if (L.locked) return fail('已經有人梭哈，只能跟注或棄牌');
            if (!state.opened) return fail('這一輪還沒有人下注，請用下注');
            if (p.raised) return fail('每人每輪只能加注一次');
            if (!L.raise) {
                if (!raiseReopened(state, seat)) return fail('對方全下的金額不足一次加注，你只能跟注或棄牌');
                if (L.current >= Math.min(L.streetCap, L.stack)) {
                    return fail(L.stack <= L.current ? '籌碼不夠加注，只能跟注或棄牌' : `已經到這一輪的上限 ${L.streetCap}，不能再加注`);
                }
                return fail('現在不能加注');
            }
            return amountCheck(move.to, L.raise, L, 'raise');
        case 'showhand':
            if (L.locked) return fail('已經有人梭哈了，只能跟注或棄牌');
            if (!showHandOpen(state)) return fail(`${showHandTimingText(state.rules.showHandFrom)}才可以梭哈`);
            if (!L.showHand) {
                if (state.opened && p.raised) return fail('這一輪已經加注過了，不能再梭哈');
                if (state.opened && !raiseReopened(state, seat)) return fail('對方全下的金額不足一次加注，你只能跟注或棄牌');
                if (state.rules.cap === 'free') return fail('籌碼不夠加注，請用跟注（全下）');
                return fail('現在不能梭哈');
            }
            return { ok: true, to: L.showHand.to };
        default:
            return fail('不認得的動作');
    }
}

// ---------- 輪流、發牌 ----------

/** 這一輪還要行動：還能行動，而且這一輪還沒行動過或還沒跟齊 */
function needsToAct(state: ShowHandGameState, seat: number, B = maxBet(state)): boolean {
    const p = state.players[seat];
    return canStillBet(p) && (!p.acted || p.bet < B);
}

/** 這一輪結束了：還能行動的人都行動過，而且都跟齊了 */
export function streetDone(state: ShowHandGameState): boolean {
    const B = maxBet(state);
    return state.players.every((_, i) => !needsToAct(state, i, B));
}

function nextToAct(state: ShowHandGameState, seat: number): number {
    const B = maxBet(state);
    const n = state.players.length;
    for (let k = 1; k <= n; k++) {
        const j = (seat + k) % n;
        if (needsToAct(state, j, B)) return j;
    }
    return -1;
}

/** 明牌最大、而且還能行動的人（這一輪先說話） */
export function firstSpeaker(state: ShowHandGameState): number {
    const ctx = evalContext(state.rules);
    let best = -1;
    let bestKey = -1;
    state.players.forEach((p, i) => {
        if (!canStillBet(p)) return;
        const key = analyzeUp(p.up.map(cardCode), ctx).key;
        if (key > bestKey) {
            best = i;
            bestKey = key;
        }
    });
    return best;
}

/** 這一輪還能下注：沒鎖定、梭哈額大於 0；自由全下制要有兩人以上還能行動 */
export function bettingPossible(state: ShowHandGameState): boolean {
    const live = state.players.filter(isLive);
    if (live.length < 2) return false;
    if (state.rules.cap === 'free') return live.filter(p => p.chips > 0).length >= 2;
    return !isLocked(state) && handCap(state) > 0;
}

/** 開始一輪下注：重設這一輪的狀態，由明牌最大的人先說話 */
function openStreet(state: ShowHandGameState): ShowHandGameState {
    const players = state.players.map(p => ({ ...p, acted: false, raised: false, actedSeq: 0 }));
    const next: ShowHandGameState = { ...state, players, opened: false, minRaise: state.ante, raiseSeq: 0, aggressor: '' };
    const first = firstSpeaker(next);
    return { ...next, currentTurn: first >= 0 ? next.players[first].id : '' };
}

/** 發一輪明牌：從莊家下一位起，每位未棄牌者一張 */
function dealStreet(state: ShowHandGameState): ShowHandGameState {
    const order = seatsFrom(state, state.dealer + 1).filter(i => isLive(state.players[i]));
    if (state.deck.length < order.length) throw new Error('梭哈：牌不夠發');
    const players = [...state.players];
    order.forEach((seat, k) => {
        players[seat] = { ...players[seat], up: [...players[seat].up, state.deck[k]] };
    });
    const next: ShowHandGameState = { ...state, players, deck: state.deck.slice(order.length), street: state.street + 1, currentTurn: '' };
    return pushEvent(next, 'street');
}

/** 不再下注：剩下的明牌一輪一輪發完，然後開牌 */
function runOut(state: ShowHandGameState): ShowHandGameState {
    let s = state;
    while (s.street < 4) {
        s = dealStreet(s);
        if (bettingPossible(s)) return openStreet(s);
    }
    return finishHand(s, true);
}

/** 發完起手牌（或選好明牌）之後開始第一輪；不能下注時直接發完開牌 */
export function startBetting(state: ShowHandGameState): ShowHandGameState {
    const s: ShowHandGameState = { ...state, phase: 'bet', street: 1 };
    return bettingPossible(s) ? openStreet(s) : runOut(s);
}

/** 動作之後：只剩一人就結束；這一輪結束就發下一張（或開牌）；否則換下一位 */
function advance(state: ShowHandGameState, fromSeat: number): ShowHandGameState {
    if (liveSeats(state).length <= 1) return finishHand(state, false);
    if (streetDone(state)) return state.street >= 4 ? finishHand(state, true) : runOut(state);
    const next = nextToAct(state, fromSeat);
    return next >= 0 ? { ...state, currentTurn: state.players[next].id } : runOut(state);
}

// ---------- 動作 ----------

/** 套用一個動作；不合法時回傳 null。forced 表示逾時或託管代為動作 */
export function applyAction(state: ShowHandGameState, playerId: string, move: ShowHandMove, forced = false): ShowHandGameState | null {
    const verdict = checkAction(state, playerId, move);
    if (!verdict.ok) return null;
    const seat = seatOf(state, playerId);
    const p = state.players[seat];
    const B = maxBet(state);
    const X = handCap(state);
    const free = state.rules.cap === 'free';
    const to = verdict.to;
    const paid = to - p.bet;
    const facing = B > p.bet;
    const type: ShowHandActionType = move.type;
    let { opened, minRaise, raiseSeq, aggressor, lockAt } = state;
    let raised = p.raised;
    if (type === 'bet' || type === 'raise' || type === 'showhand') {
        const inc = to - B;
        if (!state.opened) {
            // 開這一輪的第一注（梭哈也可能是第一注）：不算加注
            opened = true;
            minRaise = Math.max(inc, state.ante);
            raiseSeq += 1;
        } else {
            raised = true;
            const full = inc >= state.minRaise;
            if (full) minRaise = inc;
            // 不足額的全下加注不重開加注（自由全下制）；加到上限的不足額加注照常
            if (full || !(free && to === stackOf(p))) raiseSeq += 1;
        }
        aggressor = playerId;
        if (!free && lockAt === 0 && to >= X) lockAt = X;
    }
    const folded = type === 'fold';
    const players = [...state.players];
    players[seat] = {
        ...p,
        chips: p.chips - paid,
        bet: to,
        folded,
        acted: true,
        raised,
        actedSeq: raiseSeq,
        faced: p.faced + (facing ? 1 : 0),
        foldedToBet: p.foldedToBet + (facing && folded ? 1 : 0),
        acts: p.acts + (forced ? 0 : 1),
        aggr: p.aggr + (!forced && (type === 'bet' || type === 'raise' || type === 'showhand') ? 1 : 0),
    };
    const entry: ShowHandLogEntry = {
        player: playerId,
        action: type,
        street: state.street,
        to,
        paid,
        allIn: !folded && players[seat].chips === 0,
        forced,
    };
    let next: ShowHandGameState = { ...state, players, opened, minRaise, raiseSeq, aggressor, lockAt, log: [...state.log, entry] };
    next = pushEvent(next, type, playerId, paid);
    if (lockAt > 0 && state.lockAt === 0) next = pushEvent(next, 'lock', playerId, lockAt);
    return advance(next, seat);
}

export const checkMove = (state: ShowHandGameState, playerId: string) => applyAction(state, playerId, { type: 'check' });
export const callMove = (state: ShowHandGameState, playerId: string) => applyAction(state, playerId, { type: 'call' });
export const betMove = (state: ShowHandGameState, playerId: string, to: number) => applyAction(state, playerId, { type: 'bet', to });
export const raiseMove = (state: ShowHandGameState, playerId: string, to: number) => applyAction(state, playerId, { type: 'raise', to });
export const showHandMove = (state: ShowHandGameState, playerId: string) => applyAction(state, playerId, { type: 'showhand' });
export const foldMove = (state: ShowHandGameState, playerId: string) => applyAction(state, playerId, { type: 'fold' });

/** 逾時、託管：能過牌就過牌，否則棄牌（§8.2） */
export function passiveMove(state: ShowHandGameState, playerId: string): ShowHandMove {
    return legalActions(state, playerId).check ? { type: 'check' } : { type: 'fold' };
}

/**
 * 中途離開：當手視同棄牌（不必輪到他）。已經跟了梭哈（或自由全下制已全下）的人照常開牌。
 * 回傳新的牌局；這一手他本來就不在局中時回傳原本的牌局。
 */
export function foldOutOfTurn(state: ShowHandGameState, playerId: string): ShowHandGameState {
    const seat = seatOf(state, playerId);
    if (seat < 0 || state.gameStatus !== 'playing') return state;
    const p = state.players[seat];
    if (!isLive(p)) return state;
    const committed = (isLocked(state) && p.bet >= state.lockAt) || (state.rules.cap === 'free' && p.chips === 0);
    if (committed) return state;
    if (state.phase === 'bet' && state.currentTurn === playerId) return applyAction(state, playerId, { type: 'fold' }, true) ?? state;
    const B = maxBet(state);
    const players = [...state.players];
    // 自選明牌還沒選：當作後發的那張是明牌
    const chosen = p.choosing ? { hole: p.pending[0] ?? p.hole, up: p.pending[1] ? [p.pending[1]] : p.up, pending: [], choosing: false } : {};
    players[seat] = {
        ...p,
        ...chosen,
        folded: true,
        faced: p.faced + (B > p.bet ? 1 : 0),
        foldedToBet: p.foldedToBet + (B > p.bet ? 1 : 0),
    };
    const entry: ShowHandLogEntry = { player: playerId, action: 'fold', street: state.street, to: p.bet, paid: 0, allIn: false, forced: true };
    let next: ShowHandGameState = { ...state, players, log: [...state.log, entry] };
    next = pushEvent(next, 'fold', playerId, 0);
    if (liveSeats(next).length <= 1) return finishHand(next, false);
    if (next.phase === 'choose') return next.players.some(o => isLive(o) && o.choosing) ? next : startBetting(next);
    if (streetDone(next)) return next.street >= 4 ? finishHand(next, true) : runOut(next);
    const current = seatOf(next, next.currentTurn);
    if (current >= 0 && needsToAct(next, current)) return next;
    const after = nextToAct(next, current >= 0 ? current : seat);
    return after >= 0 ? { ...next, currentTurn: next.players[after].id } : runOut(next);
}

/** 給畫面用：梭哈從第幾輪開放 */
export const showHandStreet = (state: ShowHandGameState) => SHOW_HAND_STREET[state.rules.showHandFrom];
