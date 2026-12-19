import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ref, runTransaction } from 'firebase/database';
import { db } from '../../firebase/config';
import { setMatchStatus } from '../../firebase/setMatchStatus';
import { toFirebaseValue } from '../../utils/firebaseValue';
import type { AnyBoardState } from './types';
import { isBotId } from './types';
import type { BoardModule } from './module';
import { boardModuleOfKind } from '../registry';
import { recordBoardResult } from './stats';
import {
    ABANDON_MS, GRACE_MS, acceptOffer, cancelOffer, claimAbandon, deadlineOf, declineOffer, makeOffer, rematchReady, resign, sideOf, timeout, wantRematch
} from './envelope';

/** 玩家可以做的動作（都會在 transaction 裡用最新的棋局再檢查一次） */
export interface BoardActions<S extends AnyBoardState> {
    move: (apply: (s: S, side: number, now: number) => S | null) => Promise<S | null>;
    /** 不限輪到誰的動作（例如開局選色）；apply 自己檢查 */
    act: (apply: (s: S, side: number, now: number) => S | null) => Promise<S | null>;
    resign: () => Promise<S | null>;
    offerDraw: () => Promise<S | null>;
    requestUndo: () => Promise<S | null>;
    cancelOffer: () => Promise<S | null>;
    acceptOffer: () => Promise<S | null>;
    declineOffer: () => Promise<S | null>;
    claimAbandon: () => Promise<S | null>;
    rematch: () => Promise<S | null>;
}

/** 電腦至少想這麼久才走（太快看起來不自然，也來不及看清楚上一步） */
const BOT_MIN_THINK_MS = 650;
/** 電腦回應求和、悔棋前停一下 */
const OFFER_REPLY_MS = 1100;
/** 房主沒反應時，其他玩家的瀏覽器多等這麼久再接手（判超時、回應提議） */
const BACKUP_DELAY_MS = 3000;
/** 電腦走棋的接手要等更久：電腦最多會想好幾秒 */
const BOT_BACKUP_MS = 9000;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 用 transaction 套用一個動作：一律套在資料庫裡最新的棋局上，已經不合法（連點兩下、
 * 對手剛好先動了）就放棄。棋局結束或重新開始時，房間狀態跟著改。
 */
export async function commitBoardAction<S extends AnyBoardState>(
    gameId: string,
    roomId: string | undefined,
    normalize: (raw: unknown) => S,
    action: (s: S) => S | null
): Promise<S | null> {
    const run: { before?: S; after?: S } = {};
    try {
        const result = await runTransaction(ref(db, `games/${gameId}`), (current: unknown) => {
            run.before = undefined;
            run.after = undefined;
            if (!current) return current; // 本機還沒有資料：SDK 會拿伺服器上的值重試
            run.before = normalize(current);
            run.after = action(run.before) ?? undefined;
            if (!run.after) return; // 動作不合法：放棄
            return toFirebaseValue(run.after);
        }, { applyLocally: false });
        const { before, after } = run;
        if (!result.committed || !before || !after) return null;
        if (roomId && before.status !== after.status) {
            await setMatchStatus(roomId, gameId, after.status).catch(err => console.error('房間狀態同步失敗', err));
        }
        // 這個動作讓這一盤結束：記戰績（只有這個 transaction 會走到這裡，所以每盤只記一次）
        if (before.status === 'playing' && after.status === 'ended' && boardModuleOfKind(after.kind)?.recordsStats) {
            await recordBoardResult(after).catch(err => console.error('戰績寫入失敗', err));
        }
        return after;
    } catch (err) {
        console.error('棋局動作寫入失敗', err);
        return null;
    }
}

interface ControllerOptions<S extends AnyBoardState> {
    module: BoardModule<S>;
    state: S | null;
    gameId: string | null;
    roomId: string | undefined;
    hostId: string | undefined;
    /** 觀戰的人傳 undefined：只看不動作 */
    userId: string | undefined;
    connected: boolean;
    awayMs: Record<string, number>;
    /** 伺服器時間 - 本機時間 */
    serverOffset: number;
    /** 雙方都按了「再來一盤」：由房主開下一盤 */
    onRematchReady?: () => void;
}

/**
 * 雙人棋類的控制：玩家的動作、電腦走棋與回應提議、超時判負、再來一盤。
 * 電腦和超時由房主的瀏覽器負責；房主不在時，其他玩家的瀏覽器晚幾秒接手。
 * 每個動作都在 transaction 裡用最新的棋局檢查，所以多個瀏覽器同時處理也只會生效一次。
 */
export function useBoardController<S extends AnyBoardState>({ module, state, gameId, roomId, hostId, userId, connected, awayMs, serverOffset, onRematchReady }: ControllerOptions<S>) {
    const presence = useRef({ connected, awayMs, userId, gameId });
    useEffect(() => {
        presence.current = { connected, awayMs, userId, gameId };
        return () => { presence.current.connected = false; };
    }, [connected, awayMs, userId, gameId]);
    const now = useCallback(() => Date.now() + serverOffset, [serverOffset]);
    const commit = useCallback(
        (action: (s: S) => S | null) => {
            if (!connected || !gameId || !userId) return Promise.resolve(null);
            return commitBoardAction(gameId, roomId, module.normalize, s => {
                const latest = presence.current;
                if (!latest.connected || latest.userId !== userId || latest.gameId !== gameId || sideOf(s, userId) < 0) return null;
                return action(s);
            });
        },
        [connected, gameId, roomId, module, userId]
    );

    const actions = useMemo((): BoardActions<S> => {
        const mine = (fn: (s: S, side: number) => S | null) => {
            if (!userId) return Promise.resolve(null);
            return commit(s => {
                const side = sideOf(s, userId);
                return side < 0 ? null : fn(s, side);
            });
        };
        // 網路延遲時，對手可能已撤回提議，改成另一種。只回應玩家在畫面上看到的那一次。
        const sameOffer = (s: S) => !!state?.offer && s.eventSeq === state.eventSeq &&
            s.offer?.type === state.offer.type && s.offer.by === state.offer.by && s.offer.ply === state.offer.ply;
        const winCheck = module.lossNeedsWinner ? module.canStillWin : undefined;
        return {
            /** 走棋：apply 由各遊戲提供，會在 transaction 裡用最新的盤面再檢查一次 */
            move: (apply: (s: S, side: number, now: number) => S | null) => mine((s, side) =>
                s.turn === side && s.ply === state?.ply && s.turnStartedAt === state.turnStartedAt ? apply(s, side, now()) : null),
            act: (apply: (s: S, side: number, now: number) => S | null) => mine((s, side) => apply(s, side, now())),
            resign: () => mine((s, side) => resign(s, side, now(), winCheck)),
            offerDraw: () => mine((s, side) => (module.noDraw || (module.drawOnOwnTurn && s.turn !== side) ? null : makeOffer(s, side, 'draw'))),
            requestUndo: () => mine((s, side) => (module.allowUndo && (!module.undoEnabled || module.undoEnabled(s)) && (!module.canUndo || module.canUndo(s, side)) ? makeOffer(s, side, 'undo') : null)),
            cancelOffer: () => mine((s, side) => (!sameOffer(s) || (module.drawFinal && s.offer?.type === 'draw') ? null : cancelOffer(s, side))),
            acceptOffer: () => mine((s, side) => sameOffer(s) ? acceptOffer(s, side, now(), module.undo) : null),
            declineOffer: () => mine((s, side) => sameOffer(s) ? declineOffer(s, side) : null),
            claimAbandon: () => mine((s, side) => {
                const opponent = s.seats[1 - side];
                const away = opponent && presence.current.awayMs[opponent.id];
                if (!opponent || isBotId(opponent.id) || !(away >= ABANDON_MS)) return null;
                return claimAbandon(s, side, now(), winCheck);
            }),
            rematch: () => (userId ? commit(s => wantRematch(s, userId)) : Promise.resolve(null)),
        };
    }, [commit, userId, now, module, state]);

    // 驅動：電腦走棋、電腦回應提議、超時
    useEffect(() => {
        if (!connected || !state || !gameId || !userId || state.status !== 'playing') return;
        const side = sideOf(state, userId);
        const amHost = hostId === userId;
        if (side < 0) return;
        const backup = BACKUP_DELAY_MS + Math.max(0, side) * 700;
        const ply = state.ply;
        const turn = state.turn;
        const same = (s: S) => s.status === 'playing' && s.ply === ply && s.turn === turn && s.turnStartedAt === state.turnStartedAt;
        let cancelled = false;
        const timers: ReturnType<typeof setTimeout>[] = [];
        const at = (ms: number, fn: () => void) => {
            timers.push(setTimeout(() => { if (!cancelled) fn(); }, Math.max(0, ms)));
        };

        // 對電腦提出求和、悔棋：悔棋一律同意，和棋看局勢
        const offer = state.offer;
        if (offer) {
            const target = 1 - offer.by;
            if (isBotId(state.seats[target]?.id)) {
                at(OFFER_REPLY_MS + (amHost ? 0 : backup), () => {
                    const accept = offer.type === 'undo' || module.botAcceptsDraw(state, target);
                    commit(s => {
                        if (!s.offer || s.offer.by !== offer.by || s.offer.type !== offer.type || !same(s)) return null;
                        // 悔棋退不回去（例如開局階段）就拒絕，不要讓提議一直掛著
                        return (accept ? acceptOffer(s, target, now(), module.undo) : null) ?? declineOffer(s, target);
                    });
                });
            }
        }

        // 輪到電腦：在背景想好再走（等著同意悔棋時先不走）
        const actorId = state.seats[turn]?.id;
        if (isBotId(actorId) && !(offer && offer.type === 'undo')) {
            const started = Date.now();
            const think = async (retry: boolean) => {
                const action = await module.botMove(state, turn).catch(() => null);
                if (cancelled) return;
                // Worker 初次載入失敗時，aiClient 下一次改在本機運算。
                if (!action) {
                    if (retry) at(BOT_MIN_THINK_MS, () => think(false));
                    return;
                }
                const wait = BOT_MIN_THINK_MS - (Date.now() - started);
                if (wait > 0) await sleep(wait);
                if (cancelled) return;
                commit(s => (same(s) && s.offer?.type !== 'undo' ? action(s, now()) : null));
            };
            at(amHost ? 0 : BOT_BACKUP_MS, () => think(true));
        }

        // 時間到：判超時（房主先判，其他玩家晚一點接手）
        const deadline = module.deadline ? module.deadline(state) : deadlineOf(state);
        if (deadline !== null) {
            at(deadline + GRACE_MS + 80 - now() + (amHost ? 0 : backup), () => {
                commit(s => {
                    if (!same(s)) return null;
                    return module.onTimeout ? module.onTimeout(s, now()) : timeout(s, now(), module.canStillWin);
                });
            });
        }
        return () => {
            cancelled = true;
            timers.forEach(clearTimeout);
        };
    }, [connected, state, gameId, userId, hostId, commit, module, now]);

    // 雙方都想再來一盤：房主開下一盤（每盤只開一次）
    const restarted = useRef<string | null>(null);
    useEffect(() => {
        if (!connected) { restarted.current = null; return; }
        if (!state || !gameId || !onRematchReady || !userId || hostId !== userId || sideOf(state, userId) < 0) return;
        if (!rematchReady(state) || restarted.current === gameId) return;
        restarted.current = gameId;
        onRematchReady();
    }, [connected, state, gameId, hostId, userId, onRematchReady]);

    return { actions, now };
}
