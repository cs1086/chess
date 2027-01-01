import { useCallback, useEffect, useMemo } from 'react';
import { serverTimestamp } from 'firebase/database';
import { nextTurnStamp, tableTurnStart } from '../utils/tableClock';
import { transactGame } from '../firebase/gameSync';
import { db } from '../firebase/config';
import { setMatchStatus } from '../firebase/setMatchStatus';
import type { MahjongGameState } from '../types';
import {
    claimChi, claimHu, claimKong, claimPong, declareSelfKong, discardTile, drawTile, getNextRoundInfo,
    getPendingActorId, getPlayerTileState, markActive, normalizeMahjongState, pendingKind, readyForNextRound, runAutoStep,
    runBotStep, runTimeoutStep, setAutoPlay, skipClaim, startNextMahjongRound, toFirebaseValue
} from '../utils/mahjongEngine';

/** 自己打牌（含自摸、暗槓的決定）的時間 */
export const TURN_LIMIT_MS = 15000;
/** 吃、碰、槓、胡的決定時間 */
export const CLAIM_LIMIT_MS = 10000;
/** 結算畫面停留多久後自動開下一局 */
export const RESULT_LIMIT_MS = 12000;
const BOT_CLAIM_DELAY_MS = 900;
const BOT_TURN_DELAY_MS = 1100;
const AUTO_DELAY_MS = 800;
const SELF_DRAW_DELAY_MS = 300;
/** 房主（或玩家本人）沒反應時，其他玩家的瀏覽器多等這麼久再接手 */
const BACKUP_DELAY_MS = 3000;
/** 每局一開始先等骰子動畫播完，電腦和托管才出手 */
const DEAL_INTRO_MS = 1800;

export type MahjongTurnPhase = 'draw' | 'discard' | 'claim' | 'result';

export interface MahjongTurn {
    key: string;
    actorId: string | null;
    phase: MahjongTurnPhase;
    limitMs: number;
    /** 這個回合的倒數從什麼時候開始（依伺服器時間；每局第一手再加上骰子動畫） */
    startedAt: number;
}

/**
 * 用 transaction 套用一個麻將動作：動作一律套在資料庫裡最新的牌局上，
 * 動作已經不合法（連點兩下、別的分頁先動了）就放棄，不會把牌局寫壞。
 * 回傳寫入後的牌局；沒有寫入時回傳 null。
 */
export async function commitMahjongAction(
    gameId: string,
    roomId: string | undefined,
    action: (state: MahjongGameState) => MahjongGameState | null
): Promise<MahjongGameState | null> {
    const run: { before?: MahjongGameState; after?: MahjongGameState } = {};
    try {
        const result = await transactGame(db, gameId, (current: unknown) => {
            run.before = undefined;
            run.after = undefined;
            if (!current) return current; // 本機還沒有資料：SDK 會拿伺服器上的值重試
            run.before = normalizeMahjongState(current);
            run.after = action(run.before) ?? undefined;
            if (!run.after) return; // 動作不合法：放棄
            const turnStartedAt = nextTurnStamp(run.before.turnStartedAt, describeTurn(run.before).key, describeTurn(run.after).key, serverTimestamp);
            return toFirebaseValue({ ...run.after, turnStartedAt });
        });
        const { before, after } = run;
        if (!result.committed || !before || !after) return null;
        // 房間狀態跟著「一將」走：局與局之間仍是進行中（大廳顯示觀戰），整將打完才算結束
        const matchOver = (s: MahjongGameState) => s.gameStatus === 'ended' && getNextRoundInfo(s).matchOver;
        if (roomId && matchOver(before) !== matchOver(after)) {
            await setMatchStatus(db, roomId, gameId, matchOver(after) ? 'ended' : 'playing');
        }
        return after;
    } catch (err) {
        console.error('麻將動作寫入失敗', err);
        return null;
    }
}

function describeTurn(state: MahjongGameState, timed = false): Omit<MahjongTurn, 'startedAt'> {
    if (state.gameStatus === 'ended') {
        return { key: `end:${state.round}:${state.lianZhuangCount}`, actorId: null, phase: 'result', limitMs: RESULT_LIMIT_MS };
    }
    const actorId = getPendingActorId(state);
    const kind = pendingKind(state);
    const actor = state.players.find(p => p.id === actorId);
    const discards = state.players.reduce((s, p) => s + (p.discardCount || 0), 0);
    const meldTiles = state.players.reduce((s, p) => s + (p.melds || []).reduce((t, m) => t + m.tiles.length, 0), 0);
    let phase: MahjongTurnPhase = 'discard';
    if (kind && kind !== 'self') phase = 'claim';
    else if (!kind && actor && getPlayerTileState(actor) === 'need_draw') phase = 'draw';
    return {
        // 打過的牌數只增不減、牌牆只減不增、副露的牌只增不減：同一局裡不會出現兩個一樣的 key
        key: `${state.round}:${state.lianZhuangCount}:${discards}:${meldTiles}:${state.wall.length}:${actorId}:${kind}:${phase}:${state.pendingAction?.targetPlayers?.[0] ?? ''}`,
        actorId,
        phase,
        limitMs: !timed ? 0 : phase === 'claim' ? CLAIM_LIMIT_MS : TURN_LIMIT_MS,
    };
}

interface ControllerOptions {
    connected?: boolean | null;
    serverOffset?: number;
    state: MahjongGameState | null;
    gameId: string | null;
    roomId: string | undefined;
    hostId: string | undefined;
    userId: string | undefined;
    timed: boolean;
    /** 還在房間裡的玩家（離開的人的托管位子由房主代打，不用多等） */
    presentIds: string[];
    awayIds: string[];
}

/**
 * 麻將牌桌的控制：玩家的動作、電腦出手、超時代打、托管、自動開下一局。
 * 電腦和沒反應的玩家由房主的瀏覽器代打；房主也不在時，其他玩家的瀏覽器晚幾秒接手。
 * 每個動作都用 transaction 檢查過才寫入，所以多個瀏覽器同時代打也只會生效一次。
 */
export function useMahjongController({ state, gameId, roomId, hostId, connected = true, serverOffset = 0, userId, timed, presentIds, awayIds }: ControllerOptions) {
    const presentKey = presentIds.join('|');
    const awayKey = awayIds.join('|');
    const described = useMemo(() => (state ? describeTurn(state, timed) : null), [state, timed]);
    const turnKey = described ? `${gameId}|${described.key}` : null;
    const turn = useMemo<MahjongTurn | null>(() => {
        if (!state || !described || !turnKey) return null;
        // 每局第一手：倒數從骰子動畫播完才開始
        const fresh = state.gameStatus === 'playing' && state.players.every(p => (p.discardCount || 0) === 0 && (p.melds || []).length === 0);
        return { ...described, startedAt: tableTurnStart(turnKey, state.turnStartedAt, serverOffset) + (fresh ? DEAL_INTRO_MS : 0) };
    }, [state, described, turnKey, serverOffset]);

    const commit = useCallback(
        (action: (s: MahjongGameState) => MahjongGameState | null) =>
            gameId ? commitMahjongAction(gameId, roomId, action) : Promise.resolve(null),
        [gameId, roomId]
    );

    /** 玩家自己的動作：順便把超時次數歸零 */
    const act = useCallback(
        (action: (s: MahjongGameState, me: string) => MahjongGameState | null) => {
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
        discard: (tileId: string) => act((s, me) => discardTile(s, me, tileId)),
        hu: () => act(claimHu),
        pong: () => act(claimPong),
        kong: () => act(claimKong),
        chi: (optionIndex: number) => act((s, me) => claimChi(s, me, optionIndex)),
        skip: () => act(skipClaim),
        selfKong: (tileId: string) => act((s, me) => declareSelfKong(s, me, tileId)),
        setAuto: (on: boolean) => act((s, me) => setAutoPlay(s, me, on)),
        /** 結算畫面按「下一局」：大家都按了才開 */
        nextRound: () => act((s, me) => readyForNextRound(s, me)),
    }), [act]);

    // 驅動：電腦出手、托管、超時、自己摸牌、自動開下一局
    useEffect(() => {
        if (!connected || !state || !turn || !gameId || !userId) return;
        const mySeat = state.players.findIndex(p => p.id === userId);
        const amHost = hostId === userId;
        if (mySeat < 0 && !amHost) return; // 觀戰的人不出手
        const backup = BACKUP_DELAY_MS + Math.max(0, mySeat) * 700;
        const elapsed = Date.now() - turn.startedAt;
        const after = (ms: number) => Math.max(0, ms - elapsed);

        let delay: number;
        let action: (s: MahjongGameState) => MahjongGameState | null;
        if (state.gameStatus === 'ended') {
            if (getNextRoundInfo(state).matchOver) return;
            delay = after(RESULT_LIMIT_MS + (amHost ? 0 : backup + 2000));
            action = s => startNextMahjongRound(s);
        } else {
            const actorId = turn.actorId;
            const actor = state.players.find(p => p.id === actorId);
            if (!actorId || !actor) return;
            if (actorId.startsWith('bot_')) {
                delay = after((turn.phase === 'claim' ? BOT_CLAIM_DELAY_MS : BOT_TURN_DELAY_MS) + (amHost ? 0 : backup));
                action = s => runBotStep(s, actorId);
            } else if (actor.auto) {
                const ownerGone = !presentKey.split('|').includes(actorId);
                const mine = actorId === userId || (ownerGone && amHost);
                delay = after(AUTO_DELAY_MS + (mine ? 0 : backup));
                action = s => runAutoStep(s, actorId, true);
            } else if (turn.phase === 'draw' && actorId === userId) {
                delay = after(SELF_DRAW_DELAY_MS);
                action = s => drawTile(s, userId);
            } else if (!turn.limitMs) {
                // 不計時仍讓離線的座位有人代打，避免整桌停住。
                if (presentKey.split('|').includes(actorId) && !awayKey.split('|').includes(actorId)) return;
                delay = after(AUTO_DELAY_MS + (amHost ? 0 : backup));
                action = s => runAutoStep(s, actorId, false);
            } else if (actorId === userId) {
                delay = after(turn.limitMs);
                action = s => runTimeoutStep(s, userId);
            } else {
                // 別的玩家沒反應（可能斷線了）：多等一下再替他走
                delay = after((turn.phase === 'draw' ? 0 : turn.limitMs) + backup + 2000);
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

export type MahjongController = ReturnType<typeof useMahjongController>;
