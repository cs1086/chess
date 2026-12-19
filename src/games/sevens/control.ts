import { byPointsThenSuit } from './cards';
import { botViewOf, chooseBotAction, type BotOptions } from './bot';
import {
    applyAction, countTimeout, coverableCards, isLegacySevens, isSevensBot, legalCards, seatOf, smallestCover
} from './engine';
import type { SevensAction, SevensGameState } from './types';

/*
 * 電腦出手、逾時、託管（規格 §7.2、§7.3、§8.5）。
 * - 電腦座位依房間的「電腦難度」出手。
 * - 真人逾時、託管、斷線由系統代打：一律用「標準」難度（規格 §7.2 的建議，對斷線的玩家比較公平），
 *   出牌紀錄記為系統代打。逾時連續 3 次自動託管。
 */

/** 系統代打真人時用的難度 */
export const STAND_IN_LEVEL = 2;

const isMyTurn = (state: SevensGameState, playerId: string) =>
    !isLegacySevens(state) && state.gameStatus === 'playing' && state.currentTurn === playerId && seatOf(state, playerId) >= 0;

/** 這位玩家（電腦或代打）現在要做的動作；不是他的回合時回傳 null */
export function chooseAction(state: SevensGameState, playerId: string, opts: BotOptions = {}): SevensAction | null {
    if (!isMyTurn(state, playerId)) return null;
    const view = botViewOf(state, playerId);
    if (!view) return null;
    const level = opts.level ?? (isSevensBot(playerId) ? state.options.botLevel : STAND_IN_LEVEL);
    return chooseBotAction(view, { ...opts, level });
}

/** 平台慣例的最低限度代打：出能出的最小牌；沒有就蓋最小的牌（規格 §7.2） */
export function minimalAction(state: SevensGameState, playerId: string): SevensAction | null {
    if (!isMyTurn(state, playerId)) return null;
    const legal = [...legalCards(state, playerId)].sort(byPointsThenSuit);
    if (legal.length > 0) return { type: 'play', cardId: legal[0].id };
    const card = smallestCover(state, seatOf(state, playerId));
    return card ? { type: 'cover', cardId: card.id } : null;
}

function act(state: SevensGameState, playerId: string, opts: BotOptions): SevensGameState | null {
    const auto = !isSevensBot(playerId);
    const action = chooseAction(state, playerId, opts);
    const next = action ? applyAction(state, playerId, action, auto) : null;
    if (next) return next;
    const fallback = minimalAction(state, playerId);
    return fallback ? applyAction(state, playerId, fallback, auto) : null;
}

/** 電腦、託管或斷線代打出手一次 */
export function runBotStep(state: SevensGameState, playerId: string, opts: BotOptions = {}): SevensGameState | null {
    if (!isMyTurn(state, playerId)) return null;
    return act(state, playerId, opts);
}

/** 時間到：系統用標準難度代打這一手；連續 3 次逾時就託管 */
export function runTimeoutStep(state: SevensGameState, playerId: string): SevensGameState | null {
    if (!isMyTurn(state, playerId)) return null;
    const acted = act(state, playerId, { level: STAND_IN_LEVEL });
    return acted ? countTimeout(acted, playerId) : null;
}

/** 提示：標準難度建議的動作（只在輪到自己時） */
export function hintAction(state: SevensGameState, playerId: string): SevensAction | null {
    return chooseAction(state, playerId, { level: STAND_IN_LEVEL });
}

/**
 * 只剩一個可以做的動作時回傳它（只有一張可以出，或沒有牌可以出而只有一張可以蓋）。
 * 給玩家自己開啟的「自動出唯一可出牌」用；控制器要固定延遲約 1 秒再送出，避免從反應速度洩漏資訊（規格 §7.1）。
 */
export function forcedAction(state: SevensGameState, playerId: string): SevensAction | null {
    if (!isMyTurn(state, playerId)) return null;
    const legal = legalCards(state, playerId);
    if (legal.length === 1) return { type: 'play', cardId: legal[0].id };
    if (legal.length > 1) return null;
    const covers = coverableCards(state, playerId);
    return covers.length === 1 ? { type: 'cover', cardId: covers[0].id } : null;
}
