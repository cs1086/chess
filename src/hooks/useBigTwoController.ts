import { useCallback, useEffect, useMemo } from 'react';
import { serverTimestamp } from 'firebase/database';
import { nextTurnStamp, tableTurnStart } from '../utils/tableClock';
import { transactGame } from '../firebase/gameSync';
import { db } from '../firebase/config';
import { setMatchStatus } from '../firebase/setMatchStatus';
import type { BigTwoGameState } from '../types';
import {
    isBigTwoBot, isLegacyBigTwo, isMatchOver, markActive, normalizeBigTwoState, passTurn, playCards, readyForNextGame,
    runBotStep, runTimeoutStep, setAutoPlay, startNextGame
} from '../utils/bigTwoEngine';
import { toFirebaseValue } from '../utils/firebaseValue';

/** 每一手的思考時間 */
export const TURN_LIMIT_MS = 20000;
/** 結算畫面停留多久後自動開下一局 */
export const RESULT_LIMIT_MS = 15000;
/** 每局一開始先等發牌動畫播完，倒數和電腦才開始 */
export const DEAL_INTRO_MS = 2200;
const BOT_DELAY_MS = 1100;
const AUTO_DELAY_MS = 900;
/** 房主（或玩家本人）沒反應時，其他玩家的瀏覽器多等這麼久再接手 */
const BACKUP_DELAY_MS = 3000;

export interface BigTwoTurn {
    key: string;
    actorId: string | null;
    phase: 'play' | 'result';
    limitMs: number;
    /** 倒數從什麼時候開始（依伺服器時間；每局第一手再加上發牌動畫） */
    startedAt: number;
}

/**
 * 用 transaction 套用一個大老二動作：動作一律套在資料庫裡最新的牌局上，
 * 已經不合法（連點兩下、別的分頁先動了）就放棄，不會把牌局寫壞。回傳寫入後的牌局；沒有寫入時回傳 null。
 */
export async function commitBigTwoAction(
    gameId: string,
    roomId: string | undefined,
    action: (state: BigTwoGameState) => BigTwoGameState | null
): Promise<BigTwoGameState | null> {
    const run: { before?: BigTwoGameState; after?: BigTwoGameState } = {};
    try {
        const result = await transactGame(db, gameId, (current: unknown) => {
            run.before = undefined;
            run.after = undefined;
            if (!current) return current; // 本機還沒有資料：SDK 會拿伺服器上的值重試
            run.before = normalizeBigTwoState(current);
            run.after = action(run.before) ?? undefined;
            if (!run.after) return; // 動作不合法：放棄
            const turnStartedAt = nextTurnStamp(run.before.turnStartedAt, describeTurn(run.before).key, describeTurn(run.after).key, serverTimestamp);
            return toFirebaseValue({ ...run.after, turnStartedAt });
        });
        const { before, after } = run;
        if (!result.committed || !before || !after) return null;
        // 房間狀態跟著「一場」走：局與局之間仍是進行中（大廳顯示觀戰），整場打完才算結束
        if (roomId && isMatchOver(before) !== isMatchOver(after)) {
            await setMatchStatus(db, roomId, gameId, isMatchOver(after) ? 'ended' : 'playing');
        }
        return after;
    } catch (err) {
        console.error('大老二動作寫入失敗', err);
        return null;
    }
}

function describeTurn(state: BigTwoGameState, timed = false): Omit<BigTwoTurn, 'startedAt'> {
    if (state.gameStatus === 'ended') {
        return { key: `end:${state.round}`, actorId: null, phase: 'result', limitMs: RESULT_LIMIT_MS };
    }
    // 手上的牌只減不增、這一輪喊過的人只增不減、輪數只增不減：同一局裡不會出現兩個一樣的 key
    const left = state.players.reduce((sum, p) => sum + p.hand.length, 0);
    const passed = state.players.filter(p => p.passed).length;
    return {
        key: `${state.round}:${state.trickNo}:${left}:${passed}:${state.currentTurn}`,
        actorId: state.currentTurn || null,
        phase: 'play',
        limitMs: timed ? TURN_LIMIT_MS : 0,
    };
}

interface ControllerOptions {
    connected?: boolean | null;
    serverOffset?: number;
    state: BigTwoGameState | null;
    gameId: string | null;
    roomId: string | undefined;
    hostId: string | undefined;
    /** 觀戰的人傳 undefined：只看不動作 */
    userId: string | undefined;
    timed: boolean;
    /** 還在房間裡的玩家 */
    presentIds: string[];
    /** 離線太久的玩家：由電腦代打，回來就自動交還 */
    awayIds: string[];
}

/**
 * 大老二牌桌的控制：玩家的動作、電腦出手、超時、托管、代打、自動開下一局。
 * 電腦和代打由房主的瀏覽器負責；房主也不在時，其他玩家的瀏覽器晚幾秒接手。
 * 每個動作都用 transaction 檢查過才寫入，所以多個瀏覽器同時代打也只會生效一次。
 */
export function useBigTwoController({ state, gameId, roomId, hostId, connected = true, serverOffset = 0, userId, timed, presentIds, awayIds }: ControllerOptions) {
    const presentKey = presentIds.join('|');
    const awayKey = awayIds.join('|');
    const described = useMemo(() => (state && !isLegacyBigTwo(state) ? describeTurn(state, timed) : null), [state, timed]);
    const turnKey = described ? `${gameId}|${described.key}` : null;
    const turn = useMemo<BigTwoTurn | null>(() => {
        if (!state || !described || !turnKey) return null;
        const fresh = state.gameStatus === 'playing' && state.firstPlay;
        return { ...described, startedAt: tableTurnStart(turnKey, state.turnStartedAt, serverOffset) + (fresh ? DEAL_INTRO_MS : 0) };
    }, [state, described, turnKey, serverOffset]);

    const commit = useCallback(
        (action: (s: BigTwoGameState) => BigTwoGameState | null) =>
            gameId ? commitBigTwoAction(gameId, roomId, action) : Promise.resolve(null),
        [gameId, roomId]
    );

    /** 玩家自己的動作：順便把超時次數歸零 */
    const act = useCallback(
        (action: (s: BigTwoGameState, me: string) => BigTwoGameState | null) => {
            if (!connected || !userId || !turn) return Promise.resolve(null);
            return commit(s => {
                if (describeTurn(s).key !== turn.key) return null;
                const next = action(s, userId);
                return next ? markActive(next, userId) : null;
            });
        },
        [commit, userId, turn, connected]
    );

    const actions = useMemo(() => ({
        play: (cardIds: string[]) => act((s, me) => playCards(s, me, cardIds)),
        pass: () => act(passTurn),
        setAuto: (on: boolean) => act((s, me) => setAutoPlay(s, me, on)),
        /** 結算畫面按「下一局」：大家都按了才開 */
        nextGame: () => act((s, me) => readyForNextGame(s, me)),
    }), [act]);

    // 驅動：電腦出手、托管、代打、超時、自動開下一局
    useEffect(() => {
        if (!connected || !state || !turn || !gameId || !userId || isLegacyBigTwo(state)) return;
        const mySeat = state.players.findIndex(p => p.id === userId);
        const amHost = hostId === userId;
        if (mySeat < 0 && !amHost) return;
        const present = presentKey.split('|');
        const away = awayKey.split('|');
        const backup = BACKUP_DELAY_MS + Math.max(0, mySeat) * 700;
        const elapsed = Date.now() - turn.startedAt;
        const after = (ms: number) => Math.max(0, ms - elapsed);

        let delay: number;
        let action: (s: BigTwoGameState) => BigTwoGameState | null;
        if (state.gameStatus === 'ended') {
            if (isMatchOver(state)) return;
            delay = after(RESULT_LIMIT_MS + (amHost ? 0 : backup + 2000));
            action = s => startNextGame(s);
        } else {
            const actorId = turn.actorId;
            const actor = state.players.find(p => p.id === actorId);
            if (!actorId || !actor) return;
            const gone = !present.includes(actorId) || away.includes(actorId);
            if (isBigTwoBot(actorId)) {
                delay = after(BOT_DELAY_MS + (amHost ? 0 : backup));
                action = s => runBotStep(s, actorId);
            } else if (actor.auto || gone) {
                // 托管：本人的瀏覽器出手；人不在（離開房間、離線太久）：房主代打
                const primary = actor.auto && !gone ? actorId === userId : amHost;
                delay = after(AUTO_DELAY_MS + (primary ? 0 : backup));
                action = s => runBotStep(s, actorId);
            } else if (!turn.limitMs) {
                return;
            } else if (actorId === userId) {
                delay = after(turn.limitMs);
                action = s => runTimeoutStep(s, userId);
            } else {
                // 別的玩家沒反應（可能斷線了）：多等一下再替他走
                delay = after(turn.limitMs + backup + 2000);
                action = s => runTimeoutStep(s, actorId);
            }
        }
        // 斷線時的倒數可能在恢復連線後才送達，此時當事人可能已再次輪到，須核對原回合。
        const timer = setTimeout(() => {
            void commit(s => describeTurn(s).key === turn.key ? action(s) : null);
        }, delay);
        return () => clearTimeout(timer);
    }, [connected, state, turn, gameId, userId, hostId, presentKey, awayKey, commit]);

    return { turn, actions };
}

export type BigTwoController = ReturnType<typeof useBigTwoController>;
