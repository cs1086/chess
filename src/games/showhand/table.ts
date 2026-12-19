import type { ShowHandEventType, ShowHandGameState, ShowHandPlayer } from './types';
import { SHOW_HAND_STREET, floorTo, streetCapFor } from './rules';

/*
 * 牌桌的共用小工具：座位、彩池、梭哈額、各輪上限、事件。
 * 名詞沿用規格：U＝底注；M＝這一手底注後還能下注的籌碼（籌碼＋本手已下注）；T＝本手累計下注；
 * B＝未棄牌者中最大的 T；S＝梭哈額；C_r＝第 r 輪的累計上限。
 */

export const SHOW_HAND_VERSION = 1;
const MAX_EVENTS = 24;

export const isShowHandBot = (id: string) => id.startsWith('bot_');
export const seatOf = (state: ShowHandGameState, playerId: string) => state.players.findIndex(p => p.id === playerId);
/** 改版前的舊牌局不能用這套規則接著打 */
export const isLegacyShowHand = (state: ShowHandGameState) => state.version !== SHOW_HAND_VERSION;

/** 這一手有發牌、還沒棄牌 */
export const isLive = (p: ShowHandPlayer) => p.inHand && !p.folded;
/** M：這一手底注後能下注的籌碼 */
export const stackOf = (p: ShowHandPlayer) => p.chips + p.bet;
/** 還能行動：沒棄牌、籌碼還沒全押上 */
export const canStillBet = (p: ShowHandPlayer) => isLive(p) && p.chips > 0;
/** 由電腦（AI）決定動作的座位：電腦玩家，或真人離開後由電腦接手 */
export const isAiSeat = (p: ShowHandPlayer) => isShowHandBot(p.id) || p.botControl;

export function liveSeats(state: ShowHandGameState): number[] {
    const out: number[] = [];
    state.players.forEach((p, i) => {
        if (isLive(p)) out.push(i);
    });
    return out;
}

/** B：未棄牌者中最大的 T */
export function maxBet(state: ShowHandGameState): number {
    let b = 0;
    for (const p of state.players) if (isLive(p) && p.bet > b) b = p.bet;
    return b;
}

/** 彩池：所有人的底注＋下注（棄牌者已下的籌碼也在裡面） */
export function potTotal(state: ShowHandGameState): number {
    return state.players.reduce((sum, p) => sum + (p.inHand ? p.ante + p.bet : 0), 0);
}

/** 從 start 開始依行動方向排的所有座位（含 start） */
export function seatsFrom(state: ShowHandGameState, start: number): number[] {
    const n = state.players.length;
    return Array.from({ length: n }, (_, k) => (((start + k) % n) + n) % n);
}

/** 梭哈鎖定了 */
export const isLocked = (state: ShowHandGameState) => state.lockAt > 0;

/**
 * 這一手的上限：全梭制是梭哈額 S（未棄牌者 M 的最小值）；封頂是 ⌊S/2⌋_U；固定上限是 min(S, L)；
 * 自由全下制是 E（未棄牌者中第二大的 M）。鎖定後固定在鎖定時的梭哈額。
 */
export function handCap(state: ShowHandGameState): number {
    if (state.lockAt > 0) return state.lockAt;
    const stacks = state.players.filter(isLive).map(stackOf).sort((a, b) => b - a);
    if (stacks.length === 0) return 0;
    const { cap, limitUnits } = state.rules;
    if (cap === 'free') return stacks.length >= 2 ? stacks[1] : 0;
    const s = stacks[stacks.length - 1];
    if (cap === 'half') return floorTo(s / 2, state.ante);
    if (cap === 'limit') return Math.min(s, limitUnits * state.ante);
    return s;
}

/** 這一輪的累計上限 C_r */
export function streetCap(state: ShowHandGameState, cap = handCap(state)): number {
    return streetCapFor(state.rules.showHandFrom, state.street, cap, state.ante);
}

/** 這一輪已經可以梭哈 */
export const showHandOpen = (state: ShowHandGameState) => state.street >= SHOW_HAND_STREET[state.rules.showHandFrom];

export function updatePlayer(state: ShowHandGameState, seat: number, patch: Partial<ShowHandPlayer>): ShowHandGameState {
    const players = [...state.players];
    players[seat] = { ...players[seat], ...patch };
    return { ...state, players };
}

export function pushEvent(state: ShowHandGameState, type: ShowHandEventType, player = '', amount = 0): ShowHandGameState {
    const seq = (state.eventSeq || 0) + 1;
    const event = { seq, type, player, amount, street: state.street };
    return { ...state, eventSeq: seq, events: [...(state.events || []), event].slice(-MAX_EVENTS) };
}
