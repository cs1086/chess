import type { ShowHandCard, ShowHandGameState, ShowHandLogEntry, ShowHandMove } from './types';
import { describeHand } from './hands';
import { legalActions, type ShowHandLegal } from './betting';
import { buildPots } from './settle';
import { isLive, seatOf, seatsFrom } from './table';

/*
 * 畫面用：每個人看得到什麼（§8.4、§8.6）、按鈕和快捷金額（§3.9）、牌型提示（§8.8）、動作文字。
 */

/**
 * 給某位玩家（或觀戰者，viewerId 傳 null）看的牌局：
 * - 別人的底牌只有開牌（或贏家自願亮牌）後才看得到，其餘是 null；自選明牌還沒選時的兩張暗牌也看不到。
 * - 牌堆整個拿掉。
 * - 房間選「翻面收走」時，棄牌者的明牌看不到（自己的除外）。
 * 電腦也只拿這份資料做決定。
 */
export function viewFor(state: ShowHandGameState, viewerId?: string | null): ShowHandGameState {
    const hideFolded = state.rules.foldedCards === 'hide';
    return {
        ...state,
        deck: [],
        players: state.players.map(p => {
            if (p.id === viewerId) return p;
            return {
                ...p,
                hole: p.shown ? p.hole : null,
                pending: [],
                up: hideFolded && p.folded ? [] : p.up,
            };
        }),
    };
}

export interface QuickAmount {
    /** 例如「底注 ×2」「半池」「一池」「最大」 */
    label: string;
    /** 下注到、加注到（本手累計） */
    to: number;
    kind: 'bet' | 'raise';
}

/** 把任意金額調整成最接近的合法金額（滑桿用）；現在不能下注或加注時回傳 null */
export function snapAmount(L: ShowHandLegal, to: number): number | null {
    const range = L.bet ?? L.raise;
    if (!range) return null;
    if (!(to < range.max)) return range.max;
    if (to <= range.min) return range.min;
    const v = L.current + Math.round((to - L.current) / L.unit) * L.unit;
    return Math.min(range.max, Math.max(range.min, v));
}

/** 快捷金額：底注 ×1、×2、半池、一池、最大（第一、二輪的最大不叫梭哈） */
export function quickAmounts(state: ShowHandGameState, playerId: string): QuickAmount[] {
    const L = legalActions(state, playerId);
    const range = L.bet ?? L.raise;
    if (!range) return [];
    const kind = L.bet ? 'bet' : 'raise';
    const U = L.unit;
    const wants: [string, number][] = [
        ['底注 ×1', L.current + U],
        ['底注 ×2', L.current + 2 * U],
        ['半池', L.current + Math.floor(L.pot / 2 / U) * U],
        ['一池', L.current + Math.floor(L.pot / U) * U],
    ];
    const out: QuickAmount[] = [];
    for (const [label, want] of wants) {
        if (want < range.min || want >= range.max) continue;
        if (out.some(q => q.to === want)) continue;
        out.push({ label, to: want, kind });
    }
    out.push({ label: '最大', to: range.max, kind });
    return out;
}

/** 目前的彩池（主池、邊池）；全梭制只有一個 */
export function currentPots(state: ShowHandGameState): { amount: number; eligible: string[] }[] {
    const paid = state.players.map(p => (p.inHand ? p.ante + p.bet : 0));
    const live = state.players.map(isLive);
    const allIn = state.players.map((p, i) => live[i] && p.chips === 0);
    return buildPots(paid, live, allIn).map(p => ({ amount: p.amount, eligible: p.eligible.map(i => state.players[i].id) }));
}

/** 明牌的牌型提示，例如「明牌：一對 K」；沒有明牌時是空字串 */
export function upCardsText(state: ShowHandGameState, playerId: string): string {
    const p = state.players[seatOf(state, playerId)];
    if (!p || p.up.length === 0) return '';
    return `明牌：${describeHand(p.up, state.rules)}`;
}

/** 自己的牌型提示（含底牌），例如「你的牌：兩對 J、10」；看不到底牌時是空字串 */
export function ownHandText(state: ShowHandGameState, playerId: string): string {
    const p = state.players[seatOf(state, playerId)];
    if (!p || !p.hole || p.up.length === 0) return '';
    return `你的牌：${describeHand([p.hole, ...p.up], state.rules)}`;
}

/** 貓哥透視：別人的整手牌（底牌加明牌）是什麼牌型 */
export function peekHandText(state: ShowHandGameState, playerId: string): string {
    const p = state.players[seatOf(state, playerId)];
    if (!p || !p.hole || p.up.length === 0) return '';
    return `透視：${describeHand([p.hole, ...p.up], state.rules)}`;
}

/**
 * 貓哥透視：下一輪明牌會發給誰哪一張（牌局原始資料，不是 viewFor 的結果）。
 * 照現在還沒棄牌的人、從莊家下一位起每人一張；這一輪有人棄牌，順序就會跟著變。
 */
export function peekNextCards(state: ShowHandGameState): Map<string, ShowHandCard> {
    const out = new Map<string, ShowHandCard>();
    if (state.gameStatus !== 'playing' || state.result || state.street >= 4) return out;
    const order = seatsFrom(state, state.dealer + 1).filter(i => isLive(state.players[i]));
    if (order.length < 2 || state.deck.length < order.length) return out;
    order.forEach((seat, k) => out.set(state.players[seat].id, state.deck[k]));
    return out;
}

/** 下注紀錄的文字，例如「下注 200」「下注到 400」「加注到 600」「跟注 400（全下）」「梭哈 900」（「到」是本手累計） */
export function actionText(entry: ShowHandLogEntry): string {
    const allIn = entry.allIn ? '（全下）' : '';
    switch (entry.action) {
        case 'check':
            return '過牌';
        case 'bet':
            return entry.paid === entry.to ? `下注 ${entry.to}${allIn}` : `下注到 ${entry.to}${allIn}`;
        case 'call':
            return `跟注 ${entry.paid}${allIn}`;
        case 'raise':
            return `加注到 ${entry.to}${allIn}`;
        case 'showhand':
            return `梭哈 ${entry.to}`;
        case 'fold':
            return '棄牌';
        default:
            return '';
    }
}

/** 預選動作的種類（§8.8） */
export type ShowHandPreAction = 'check_fold' | 'check' | 'call' | 'call_any';

/**
 * 預選動作（§8.8）：輪到之前先選好，輪到時直接送出。
 * - check_fold：能過就過，否則棄牌。
 * - check：只在能過牌時過牌；有人下注就取消。
 * - call：跟注 expectedToCall（預選當下要跟的差額）；差額變了（有人加注）就取消。
 * - call_any：跟任何注；沒人下注時過牌。
 * 回傳要送出的動作；預選已經不成立（或還沒輪到他）時回傳 null，畫面應該取消預選。
 */
export function preActionMove(state: ShowHandGameState, playerId: string, pre: ShowHandPreAction, expectedToCall = 0): ShowHandMove | null {
    const L = legalActions(state, playerId);
    if (!L.canAct) return null;
    switch (pre) {
        case 'check_fold':
            return L.check ? { type: 'check' } : { type: 'fold' };
        case 'check':
            return L.check ? { type: 'check' } : null;
        case 'call':
            if (L.call) return L.toCall === expectedToCall ? { type: 'call' } : null;
            return L.check && expectedToCall === 0 ? { type: 'check' } : null;
        case 'call_any':
            if (L.call) return { type: 'call' };
            return L.check ? { type: 'check' } : null;
        default:
            return null;
    }
}
