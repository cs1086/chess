import { useCallback, useEffect, useMemo } from 'react';
import { serverTimestamp } from 'firebase/database';
import { nextTurnStamp, tableTurnStart } from '../../../utils/tableClock';
import { transactGame } from '../../../firebase/gameSync';
import { db } from '../../../firebase/config';
import { setMatchStatus } from '../../../firebase/setMatchStatus';
import { toFirebaseValue } from '../../../utils/firebaseValue';
import {
    SEVENS_TIMING, coverCard, isFreshDeal, isLegacySevens, isMatchOver, isSevensBot, markActive, normalizeSevensState, playCard,
    readyForNextGame, runBotStep, runTimeoutStep, setAutoPlay, startNextGame, turnKey, turnLimitMs, type SevensGameState
} from '..';

/** 房主（或玩家本人）沒反應時，其他玩家的瀏覽器多等這麼久再接手 */
const BACKUP_DELAY_MS = 3000;

/** 電腦的思考時間：每一手固定（由回合代號算出來），所有瀏覽器一致 */
function botThinkMs(key: string): number {
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    const span = SEVENS_TIMING.botMaxMs - SEVENS_TIMING.botMinMs;
    return SEVENS_TIMING.botMinMs + ((h >>> 0) % (span + 1));
}

export interface SevensTurn {
    key: string;
    actorId: string | null;
    phase: 'play' | 'result';
    limitMs: number;
    /** 倒數從什麼時候開始（依伺服器時間；每局第一手再加上發牌動畫） */
    startedAt: number;
}

/**
 * 用 transaction 套用一個牌七動作：動作一律套在資料庫裡最新的牌局上，
 * 已經不合法（連點兩下、別的分頁先動了）就放棄，不會把牌局寫壞。回傳寫入後的牌局；沒有寫入時回傳 null。
 */
export async function commitSevensAction(
    gameId: string,
    roomId: string | undefined,
    action: (state: SevensGameState) => SevensGameState | null
): Promise<SevensGameState | null> {
    const run: { before?: SevensGameState; after?: SevensGameState } = {};
    try {
        const result = await transactGame(db, gameId, (current: unknown) => {
            run.before = undefined;
            run.after = undefined;
            if (!current) return current; // 本機還沒有資料：SDK 會拿伺服器上的值重試
            run.before = normalizeSevensState(current);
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
        console.error('牌七動作寫入失敗', err);
        return null;
    }
}

function describeTurn(state: SevensGameState): Omit<SevensTurn, 'startedAt'> {
    if (state.gameStatus === 'ended') {
        return { key: turnKey(state), actorId: null, phase: 'result', limitMs: SEVENS_TIMING.resultMs };
    }
    return { key: turnKey(state), actorId: state.currentTurn || null, phase: 'play', limitMs: turnLimitMs(state) };
}

interface ControllerOptions {
    connected?: boolean | null;
    serverOffset?: number;
    state: SevensGameState | null;
    gameId: string | null;
    roomId: string | undefined;
    hostId: string | undefined;
    /** 觀戰的人傳 undefined：只看不動作 */
    userId: string | undefined;
    /** 還在房間裡的玩家 */
    presentIds: string[];
    /** 離線太久的玩家：開了「電腦接手」就由電腦代打，回來就自動交還 */
    awayIds: string[];
}

/**
 * 牌七牌桌的控制：玩家的動作、電腦出手、逾時、託管、代打、自動開下一局。
 * 電腦和代打由房主的瀏覽器負責；房主也不在時，其他玩家的瀏覽器晚幾秒接手。
 * 每個動作都用 transaction 檢查過才寫入，所以多個瀏覽器同時代打也只會生效一次。
 */
export function useSevensController({ state, gameId, roomId, hostId, connected = true, serverOffset = 0, userId, presentIds, awayIds }: ControllerOptions) {
    const presentKey = presentIds.join('|');
    const awayKey = awayIds.join('|');
    const described = useMemo(() => (state && !isLegacySevens(state) ? describeTurn(state) : null), [state]);
    const fullKey = described ? `${gameId}|${described.key}` : null;
    const turn = useMemo<SevensTurn | null>(() => {
        if (!state || !described || !fullKey) return null;
        return { ...described, startedAt: tableTurnStart(fullKey, state.turnStartedAt, serverOffset) + (isFreshDeal(state) ? SEVENS_TIMING.dealIntroMs : 0) };
    }, [state, described, fullKey, serverOffset]);

    const commit = useCallback(
        (action: (s: SevensGameState) => SevensGameState | null) => (gameId ? commitSevensAction(gameId, roomId, action) : Promise.resolve(null)),
        [gameId, roomId]
    );

    /** 玩家自己的動作：順便把逾時次數歸零 */
    const act = useCallback(
        (action: (s: SevensGameState, me: string) => SevensGameState | null) => {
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
        play: (cardId: string) => act((s, me) => playCard(s, me, cardId)),
        cover: (cardId: string) => act((s, me) => coverCard(s, me, cardId)),
        setAuto: (on: boolean) => act((s, me) => setAutoPlay(s, me, on)),
        /** 結算畫面按「下一局」：大家都按了才開 */
        nextGame: () => act((s, me) => readyForNextGame(s, me)),
    }), [act]);

    // 驅動：電腦出手、託管、代打、逾時、自動開下一局
    useEffect(() => {
        if (!connected || !state || !turn || !gameId || !userId || isLegacySevens(state)) return;
        const mySeat = state.players.findIndex(p => p.id === userId);
        const amHost = hostId === userId;
        if (mySeat < 0 && !amHost) return;
        const present = presentKey.split('|');
        const away = awayKey.split('|');
        const backup = BACKUP_DELAY_MS + Math.max(0, mySeat) * 700;
        const elapsed = Date.now() - turn.startedAt;
        const after = (ms: number) => Math.max(0, ms - elapsed);

        let delay: number;
        let action: (s: SevensGameState) => SevensGameState | null;
        if (state.gameStatus === 'ended') {
            if (isMatchOver(state)) return;
            delay = after(SEVENS_TIMING.resultMs + (amHost ? 0 : backup + 2000));
            action = s => startNextGame(s);
        } else {
            const actorId = turn.actorId;
            const actor = state.players.find(p => p.id === actorId);
            if (!actorId || !actor) return;
            const gone = !present.includes(actorId) || away.includes(actorId);
            const takeover = state.options.botTakeover;
            if (isSevensBot(actorId)) {
                delay = after(botThinkMs(turn.key) + (amHost ? 0 : backup));
                action = s => runBotStep(s, actorId);
            } else if (actor.auto || (gone && takeover) || (!turn.limitMs && !present.includes(actorId))) {
                // 託管：本人的瀏覽器出手；人不在（離開房間、離線太久）：房主代打
                const primary = actor.auto && !gone ? actorId === userId : amHost;
                delay = after(SEVENS_TIMING.autoDelayMs + (primary ? 0 : backup));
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

export type SevensController = ReturnType<typeof useSevensController>;
