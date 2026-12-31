import { useCallback, useEffect, useMemo } from 'react';
import { serverTimestamp } from 'firebase/database';
import { nextTurnStamp, tableTurnStart } from '../../../utils/tableClock';
import { transactGame } from '../../../firebase/gameSync';
import { db } from '../../../firebase/config';
import { setMatchStatus } from '../../../firebase/setMatchStatus';
import { toFirebaseValue } from '../../../utils/firebaseValue';
import {
    applyAction, botDelayMs, chooseUpCard, isLegacyShowHand, isMatchOver, markActive, normalizeShowHandState, readyForNextHand,
    revealHole, runBotStep, runTimeoutStep, seatOf, setAutoPlay, spendTimeBank, startNextHand, turnInfo, type ShowHandGameState,
    type ShowHandMove
} from '..';
import { SH_TIMING, introMsOf, resultMsOf } from './timing';

/** 房主（或玩家本人）沒反應時，其他玩家的瀏覽器多等這麼久再接手 */
const BACKUP_DELAY_MS = 3000;

export interface ShowHandTurnView {
    key: string;
    phase: 'choose' | 'bet' | 'result';
    /** 要行動的人：下注時是輪到的那一位；自選明牌時是還沒選的所有人 */
    actors: string[];
    /** 這一步的時限（不含延時額度）；結算畫面是自動發下一手前的停留時間 */
    limitMs: number;
    /** 輪到的人還剩的延時額度 */
    bankMs: number;
    /** 倒數從什麼時候開始（依伺服器時間，加上發牌動畫） */
    startedAt: number;
}

/**
 * 用 transaction 套用一個梭哈動作：動作一律套在資料庫裡最新的牌局上，
 * 已經不合法（連點兩下、別的分頁先動了）就放棄，不會把牌局寫壞。回傳寫入後的牌局；沒有寫入時回傳 null。
 */
export async function commitShowHandAction(
    gameId: string,
    roomId: string | undefined,
    action: (state: ShowHandGameState) => ShowHandGameState | null
): Promise<ShowHandGameState | null> {
    const run: { before?: ShowHandGameState; after?: ShowHandGameState } = {};
    try {
        const result = await transactGame(db, gameId, (current: unknown) => {
            run.before = undefined;
            run.after = undefined;
            if (!current) return current; // 本機還沒有資料：SDK 會拿伺服器上的值重試
            run.before = normalizeShowHandState(current);
            run.after = action(run.before) ?? undefined;
            if (!run.after) return; // 動作不合法：放棄
            const turnStartedAt = nextTurnStamp(run.before.turnStartedAt, turnInfo(run.before).key, turnInfo(run.after).key, serverTimestamp);
            return toFirebaseValue({ ...run.after, turnStartedAt });
        });
        const { before, after } = run;
        if (!result.committed || !before || !after) return null;
        // 房間狀態跟著「一場」走：手與手之間仍是進行中（大廳顯示觀戰），整場打完才算結束
        if (roomId && isMatchOver(before) !== isMatchOver(after)) {
            await setMatchStatus(db, roomId, gameId, isMatchOver(after) ? 'ended' : 'playing');
        }
        return after;
    } catch (err) {
        console.error('梭哈動作寫入失敗', err);
        return null;
    }
}

interface ControllerOptions {
    connected?: boolean | null;
    serverOffset?: number;
    state: ShowHandGameState | null;
    gameId: string | null;
    roomId: string | undefined;
    hostId: string | undefined;
    /** 觀戰的人傳 undefined：只看不動作 */
    userId: string | undefined;
    /** 還在房間裡的玩家 */
    presentIds: string[];
    /** 離線太久的玩家：由系統替他過牌或棄牌（§8.4），回來就自動交還 */
    awayIds: string[];
}

/**
 * 梭哈牌桌的控制：玩家的動作、電腦出手、逾時、託管、斷線代打、自動發下一手。
 * 電腦和代打由房主的瀏覽器負責；房主也不在時，其他玩家的瀏覽器晚幾秒接手。
 * 每個動作都用 transaction 檢查過才寫入，所以多個瀏覽器同時代打也只會生效一次。
 */
export function useShowHandController({ state, gameId, roomId, hostId, connected = true, serverOffset = 0, userId, presentIds, awayIds }: ControllerOptions) {
    const presentKey = presentIds.join('|');
    const awayKey = awayIds.join('|');
    const info = useMemo(() => (state && !isLegacyShowHand(state) ? turnInfo(state) : null), [state]);
    const fullKey = info ? `${gameId}|${info.key}` : null;
    const turn = useMemo<ShowHandTurnView | null>(() => {
        if (!state || !info || !fullKey) return null;
        const limitMs = info.phase === 'result' ? resultMsOf(state) : info.limitMs;
        return { ...info, limitMs, startedAt: tableTurnStart(fullKey, state.turnStartedAt, serverOffset) + introMsOf(state) };
    }, [state, info, fullKey, serverOffset]);

    const commit = useCallback(
        (action: (s: ShowHandGameState) => ShowHandGameState | null) => (gameId ? commitShowHandAction(gameId, roomId, action) : Promise.resolve(null)),
        [gameId, roomId]
    );

    /** 玩家自己的動作：順便把逾時次數歸零 */
    const act = useCallback(
        (action: (s: ShowHandGameState, me: string) => ShowHandGameState | null) => {
            if (!connected || !userId || !turn) return Promise.resolve(null);
            return commit(s => {
                if (turnInfo(s).key !== turn.key) return null;
                const next = action(s, userId);
                return next ? markActive(next, userId) : null;
            });
        },
        [commit, userId, turn, connected]
    );

    const actions = useMemo(() => ({
        /** 下注動作：超過每步秒數的部分從延時額度扣 */
        move: (move: ShowHandMove) => {
            // 以按下按鈕時的用量計算，交易重試不額外扣除延時額度。
            const used = turn?.phase === 'bet' && turn.limitMs > 0 ? Date.now() - turn.startedAt - turn.limitMs : 0;
            return act((s, me) => {
                const next = applyAction(s, me, move);
                return next && used > 0 ? spendTimeBank(next, me, used) : next;
            });
        },
        /** 自選明牌 */
        choose: (cardId: string) => act((s, me) => chooseUpCard(s, me, cardId)),
        setAuto: (on: boolean) => act((s, me) => setAutoPlay(s, me, on)),
        /** 結算畫面按「下一手」：該等的人都按了就直接發牌 */
        nextHand: () => act((s, me) => readyForNextHand(s, me)),
        /** 沒人跟而獲勝：自願亮底牌 */
        reveal: () => act((s, me) => revealHole(s, me)),
    }), [act, turn]);

    // 驅動：電腦出手、託管、代打、逾時、自動發下一手
    useEffect(() => {
        if (!connected || !state || !turn || !gameId || !userId || isLegacyShowHand(state)) return;
        const mySeat = seatOf(state, userId);
        const amHost = hostId === userId;
        if (mySeat < 0 && !amHost) return;
        const present = presentKey.split('|');
        const away = awayKey.split('|');
        const backup = BACKUP_DELAY_MS + Math.max(0, mySeat) * 700;
        const elapsed = Date.now() - turn.startedAt;
        const after = (ms: number) => Math.max(0, ms - elapsed);

        let best: { delay: number; action: (s: ShowHandGameState) => ShowHandGameState | null } | null = null;
        const consider = (delay: number, action: (s: ShowHandGameState) => ShowHandGameState | null) => {
            if (!best || delay < best.delay) best = { delay, action };
        };
        if (state.gameStatus === 'ended') {
            if (state.matchOver) return;
            consider(after(turn.limitMs + (amHost ? 0 : backup + 2000)), s => startNextHand(s));
        } else {
            for (const actorId of turn.actors) {
                const actor = state.players.find(p => p.id === actorId);
                if (!actor) continue;
                const gone = !present.includes(actorId) || away.includes(actorId);
                if (actorId.startsWith('bot_') || actor.botControl) {
                    consider(after(botDelayMs(state, actorId) + (amHost ? 0 : backup)), s => runBotStep(s, actorId));
                } else if (actor.auto || gone) {
                    // 託管：本人的瀏覽器出手；人不在（離開房間、離線太久）：房主代打（能過就過，否則棄牌）
                    const primary = actor.auto && !gone ? actorId === userId : amHost;
                    consider(after(SH_TIMING.autoDelayMs + (primary ? 0 : backup)), s => runBotStep(s, actorId));
                } else if (!turn.limitMs) {
                    continue;
                } else if (actorId === userId) {
                    consider(after(turn.limitMs + (state.phase === 'bet' ? actor.bankMs : 0)), s => runTimeoutStep(s, userId));
                } else {
                    // 別的玩家沒反應（可能斷線了）：多等一下再替他走
                    consider(after(turn.limitMs + (state.phase === 'bet' ? actor.bankMs : 0) + backup + 2000), s => runTimeoutStep(s, actorId));
                }
            }
        }
        const chosen = best as { delay: number; action: (s: ShowHandGameState) => ShowHandGameState | null } | null;
        if (!chosen) return;
        // 斷線時的倒數可能在恢復連線後才送達，此時當事人可能已再次輪到，須核對原回合。
        const timer = setTimeout(() => {
            void commit(s => turnInfo(s).key === turn.key ? chosen.action(s) : null);
        }, chosen.delay);
        return () => clearTimeout(timer);
    }, [connected, state, turn, gameId, userId, hostId, presentKey, awayKey, commit]);

    return { turn, actions };
}

export type ShowHandController = ReturnType<typeof useShowHandController>;
