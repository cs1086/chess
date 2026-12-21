import { useCallback, useEffect, useMemo } from 'react';
import { tableTurnStart } from '../../../utils/tableClock';
import {
    advance, botDelayMs, isAiSeat, isLegacyWerewolf, isMatchOver, playerOf, runBotStep, runTimeoutStep, seatOf, turnInfo, type WwState,
    type WwTurn,
} from '..';
import { commitWerewolfAction } from './commit';

/** 房主沒反應時，其他玩家的瀏覽器多等這麼久再接手 */
const BACKUP_DELAY_MS = 3000;
/** 玩家離線、離開時，多久之後由系統代為行動 */
const AWAY_DELAY_MS = 2500;

export interface WwTurnView extends WwTurn {
    /** 倒數從什麼時候開始（依伺服器時間） */
    startedAt: number;
}

interface ControllerOptions {
    state: WwState;
    gameId: string;
    roomId: string;
    hostId: string;
    /** 坐在桌上的自己；觀戰或已離開時是 undefined */
    userId: string | undefined;
    connected: boolean;
    serverOffset: number;
    presentIds: string[];
    awayIds: string[];
}

/**
 * 狼人殺的控制：玩家的動作、電腦行動、逾時、離線代打、系統推進（天黑、夜晚結束、等待）。
 * 法官的工作由房主的瀏覽器負責；房主也不在時，其他玩家的瀏覽器晚幾秒接手。
 * 每個動作都用 transaction 檢查過才寫入，多個瀏覽器同時推進也只會生效一次。
 */
export function useWerewolfController({ state, gameId, roomId, hostId, userId, connected, serverOffset, presentIds, awayIds }: ControllerOptions) {
    const legacy = isLegacyWerewolf(state);
    const info = useMemo(() => (legacy ? null : turnInfo(state)), [state, legacy]);
    const startStamp = state.turnStartedAt;
    const turn = useMemo<WwTurnView | null>(() => {
        if (!info) return null;
        return { ...info, startedAt: tableTurnStart(`${gameId}|${info.key}`, startStamp, serverOffset) };
    }, [info, gameId, startStamp, serverOffset]);

    const commit = useCallback(
        (action: (s: WwState) => WwState | null) => commitWerewolfAction(gameId, roomId, action),
        [gameId, roomId],
    );

    /** 自己的動作：strict 時只套用在同一個步驟（避免投到下一輪） */
    const act = useCallback(
        (action: (s: WwState, me: string) => WwState | null, strict = true) => {
            if (!connected || !userId || !turn) return Promise.resolve(null);
            const key = turn.key;
            return commit(s => (strict && turnInfo(s).key !== key ? null : action(s, userId)));
        },
        [commit, connected, userId, turn],
    );

    const presentKey = presentIds.join('|');
    const awayKey = awayIds.join('|');
    const mySeat = seatOf(state, userId ?? '');
    useEffect(() => {
        if (!connected || !turn || isMatchOver(state)) return;
        const amHost = hostId === userId;
        if (mySeat < 0 && !amHost) return;
        const present = presentKey.split('|');
        const away = awayKey.split('|');
        const backup = BACKUP_DELAY_MS + Math.max(0, mySeat) * 600;
        const elapsed = Date.now() - turn.startedAt;
        const after = (ms: number) => Math.max(0, ms - elapsed);
        let best: { delay: number; action: (s: WwState) => WwState | null } | null = null;
        const consider = (delay: number, action: (s: WwState) => WwState | null) => {
            if (!best || delay < best.delay) best = { delay, action };
        };
        if (!turn.actors.length && turn.autoMs !== null) consider(after(turn.autoMs + (amHost ? 0 : backup)), s => advance(s));
        for (const actorId of turn.actors) {
            const p = playerOf(state, actorId);
            if (!p) continue;
            const gone = !present.includes(actorId) || away.includes(actorId);
            if (isAiSeat(p)) consider(after(botDelayMs(state, actorId) + (amHost ? 0 : backup)), s => runBotStep(s, actorId));
            else if (gone) consider(after(AWAY_DELAY_MS + (amHost ? 0 : backup)), s => runBotStep(s, actorId, true));
            else if (turn.limitMs) {
                // 自己的時間到了由自己送出；別人沒反應（可能斷線）時多等一下再替他
                const extra = actorId === userId ? 0 : amHost ? 1500 : backup + 2000;
                consider(after(turn.limitMs + extra), s => runTimeoutStep(s, actorId));
            }
        }
        const chosen = best as { delay: number; action: (s: WwState) => WwState | null } | null;
        if (!chosen) return;
        const key = turn.key;
        const timer = setTimeout(() => {
            void commit(s => (turnInfo(s).key === key ? chosen.action(s) : null));
        }, chosen.delay);
        return () => clearTimeout(timer);
    }, [connected, state, turn, hostId, userId, mySeat, presentKey, awayKey, commit]);

    return { turn, act, commit };
}

export type WerewolfController = ReturnType<typeof useWerewolfController>;
