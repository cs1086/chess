import { isLive, type ShowHandGameState } from '..';

/*
 * 梭哈牌桌的節奏（毫秒）。發牌、開牌的動畫時間不算在行動時間內（規格 §8.1），
 * 所以每個回合的倒數都從動畫播完才開始；所有瀏覽器用同一套算法，代打的時間點才會一致。
 */
export const SH_TIMING = {
    /** 發牌前的停頓 */
    dealLeadMs: 350,
    /** 每發一張牌 */
    dealCardMs: 170,
    /** 自選明牌選好後，翻開明牌 */
    flipMs: 700,
    /** 開牌時每翻一張底牌 */
    revealStepMs: 900,
    /** 託管、斷線代打：輪到後 2 秒（§8.3） */
    autoDelayMs: 2000,
    /** 開牌後停多久再發下一手（不含發牌、翻牌動畫） */
    showdownHoldMs: 6500,
    /** 其餘全棄（沒開牌）時停多久 */
    quickHoldMs: 4500,
    /** 預選動作輪到時稍等一下再送出，讓人看得到輪到自己 */
    preActionMs: 450,
};

const liveCount = (state: ShowHandGameState) => state.players.filter(isLive).length;
const inHandCount = (state: ShowHandGameState) => state.players.filter(p => p.inHand).length;

/** 這一輪下注開始前的發牌（或翻牌）動畫要多久；不是剛發完牌時是 0 */
export function introMsOf(state: ShowHandGameState): number {
    if (state.gameStatus !== 'playing') return 0;
    const { dealLeadMs, dealCardMs, flipMs } = SH_TIMING;
    if (state.phase === 'choose') return dealLeadMs + 2 * inHandCount(state) * dealCardMs;
    if (state.log.some(e => e.street === state.street)) return 0;
    if (state.street === 1) return state.rules.chooseUp ? flipMs : dealLeadMs + 2 * inHandCount(state) * dealCardMs;
    return dealLeadMs + liveCount(state) * dealCardMs;
}

/** 這一手結束後：補發剩下的牌（梭哈鎖定、全下後直接發完）要幾張 */
export function finalDealCards(state: ShowHandGameState): number {
    const r = state.result;
    if (state.gameStatus !== 'ended' || !r?.showdown) return 0;
    const last = state.log.length ? state.log[state.log.length - 1].street : state.street;
    return Math.max(0, state.street - last) * liveCount(state);
}

/** 結算的動畫（補發牌、依序翻開底牌）要多久 */
export function resultIntroMs(state: ShowHandGameState): number {
    const r = state.result;
    if (state.gameStatus !== 'ended' || !r) return 0;
    if (!r.showdown) return 600;
    const deal = finalDealCards(state);
    return (deal ? SH_TIMING.dealLeadMs + deal * SH_TIMING.dealCardMs : 0) + r.revealOrder.length * SH_TIMING.revealStepMs + 400;
}

/** 結算畫面停多久才自動發下一手 */
export function resultMsOf(state: ShowHandGameState): number {
    const r = state.result;
    return resultIntroMs(state) + (r?.showdown ? SH_TIMING.showdownHoldMs : SH_TIMING.quickHoldMs);
}

/** 1234567 → 1,234,567 */
export const formatChips = (n: number) => Math.round(n).toLocaleString('en-US');

/** +1,200／-800／0 */
export function formatDelta(n: number) {
    const s = formatChips(Math.abs(n));
    return n > 0 ? `+${s}` : n < 0 ? `-${s}` : '0';
}
