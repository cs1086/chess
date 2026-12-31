import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { DataSnapshot } from 'firebase/database';
import { db } from '../firebase/config';
import type { ChatMessage, Room, GameType, MahjongGameState, BigTwoGameState } from '../types';
import { createMahjongGame, getNextRoundInfo, normalizeMahjongState, setAutoPlay } from '../utils/mahjongEngine';
import { commitMahjongAction } from './useMahjongController';
import { createBigTwoGame, isLegacyBigTwo, isMatchOver as isBigTwoMatchOver, normalizeBigTwoState, setAutoPlay as setBigTwoAutoPlay } from '../utils/bigTwoEngine';
import { commitBigTwoAction } from './useBigTwoController';
import { boardModuleFor } from '../games/registry';
import { tableSizeOf } from '../games/options';
import {
    createSevensGame, isLegacySevens, isMatchOver as isSevensMatchOver, normalizeSevensState,
    setAutoPlay as setSevensAutoPlay, type SevensGameState
} from '../games/sevens';
import { commitSevensAction } from '../games/sevens/ui/useSevensController';
import { commitBoardAction, recordBoardResult } from '../firebase/board';
import { alreadyScored } from '../games/common/stats';
import { nextSeries, resign as resignBoard, sideOf, swappedSeats } from '../games/common/envelope';
import type { AnyBoardState } from '../games/common/types';
import { createMatch } from '../games/createMatch';
import { useRoomJanitor } from './useRoomJanitor';
import { awayFor, playersAwayFor, LOBBY_HIDE_MS, BIG_TWO_AWAY_MS } from '../firebase/roomPresence';
import { usePlayerPresence, SESSION_KICKED_KEY } from './usePlayerPresence';
import { rematchSeats } from '../firebase/roomLifecycle';
import { watchLobby, watchGame, watchChat, type LobbyData } from '../firebase/subscriptions';
import { settle } from '../firebase/presenceSession';
import { resetStats } from '../firebase/accounts';
import * as actions from '../firebase/roomActions';
import { readAim, type Aim } from '../games/pool/match';
import { normalizePool, type PoolState } from '../games/pool/game';
import { setMatchStatus } from '../firebase/setMatchStatus';
import {
    createShowHandGame, isLegacyShowHand, isMatchOver as isShowHandMatchOver, leaveSeat,
    normalizeShowHandState, type ShowHandGameState
} from '../games/showhand';
import { commitShowHandAction } from '../games/showhand/ui/useShowHandController';
// 狼人殺：大廳只需要讀取牌局；流程（開局、離開）和牌桌畫面在用到時才下載
import {
    isLegacyWerewolf, isMatchOver as isWerewolfMatchOver, normalizeWerewolfChat, normalizeWerewolfState,
} from '../games/werewolf/normalize';
import type { WwChat, WwState } from '../games/werewolf/types';
const loadWerewolf = () => Promise.all([import('../games/werewolf/engine'), import('../games/werewolf/ui/commit')]);

export { SESSION_KICKED_KEY };
export interface Notice { id: number; text: string }
const ADMIN_ID = 'mouse530';

interface GameSnapshot {
    id: string;
    missing?: boolean;
    legacy?: boolean;
    board?: AnyBoardState;
    pool?: PoolState;
    aim?: Aim;
    mahjong?: MahjongGameState;
    bigTwo?: BigTwoGameState;
    sevens?: SevensGameState;
    showHand?: ShowHandGameState;
    werewolf?: { state: WwState; chat: WwChat[] };
}

export const useFirebase = (userId: string) => {
    const isAdmin = userId === ADMIN_ID;
    const { connected, user, serverOffset, loginError, logout: endPresence } = usePlayerPresence(userId, isAdmin);
    const [readError, setReadError] = useState<string | null>(null);
    const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
    const [chat, setChat] = useState<{ room: string; messages: ChatMessage[] }>();
    const [lobby, setLobby] = useState<LobbyData | null>(null);
    const feed = useRef<ReturnType<typeof watchLobby> | null>(null);
    const rooms = lobby?.rooms ?? [];
    const currentRoom = lobby?.current ?? null;
    const usersLoaded = !!lobby;
    const roomsLoaded = !!lobby;
    const allUsers = useMemo(() => lobby?.users ?? {}, [lobby]);
    const leaderboard = useMemo(() => Object.entries(allUsers)
        .filter(([id, u]) => u && id !== ADMIN_ID && u.wins + u.losses > 0)
        .map(([id, profile]) => ({ ...profile, id, name: id }))
        .sort((a, b) => b.wins - a.wins).slice(0, 10), [allUsers]);
    const currentGameId = currentRoom && currentRoom.status !== 'waiting' ? currentRoom.activeGameId ?? null : null;
    const game = snapshot?.id === currentGameId ? snapshot : null;
    const boardState = game?.board ?? null;
    const mahjongState = game?.mahjong ?? null;
    const bigTwoState = game?.bigTwo ?? null;
    const sevensState = game?.sevens ?? null;
    const showHandState = game?.showHand ?? null;
    const werewolfState = game?.werewolf?.state ?? null;
    const werewolfChat = game?.werewolf?.chat;
    const seated = currentRoom?.players.some(p => p.id === userId) ?? false;
    const busy = useRef(false);
    const [clock, setClock] = useState(() => Date.now());
    const [notice, setNotice] = useState<Notice | null>(null);
    const notify = useCallback((text: string) => setNotice({ id: Date.now(), text }), []);
    const clearNotice = useCallback(() => setNotice(null), []);
    useEffect(() => {
        const timer = setInterval(() => setClock(Date.now()), 5000);
        return () => clearInterval(timer);
    }, []);

    const active = user?.id;
    useEffect(() => {
        if (!active) return;
        const listener = watchLobby(db, active, next => {
            setLobby(next);
            setChat(previous => previous?.room === next.current?.id ? previous : undefined);
            setSnapshot(previous => previous?.id === next.current?.activeGameId ? previous : null);
        }, notify, () => setReadError('無法取得大廳資料，請稍後重新載入'));
        feed.current = listener;
        return () => { listener.close(); feed.current = null; };
    }, [active, notify]);

    useRoomJanitor(lobby, userId, connected === true, serverOffset);
    const lobbyRooms = rooms.filter(r => r.players.length && (r.status === 'waiting'
        || playersAwayFor(r, allUsers, clock + serverOffset) < LOBBY_HIDE_MS));

    async function submit(action: () => Promise<unknown>, problem: string, leaving?: string) {
        if (!connected || !feed.current) { notify('連線恢復後再試'); return; }
        if (busy.current) return;
        busy.current = true;
        clearNotice();
        try {
            const message = await feed.current.confirm(action, leaving);
            if (typeof message === 'string') notify(message);
        } catch {
            notify(problem);
        } finally { busy.current = false; }
    }

    const createRoom = async (game: GameType, password?: string, watch?: boolean, bots?: boolean, options?: Room['options']) => {
        if (currentRoom) return;
        await submit(async () => { await actions.createRoom(db, userId, game, password, watch, bots, options); },
            '建立房間失敗，請稍後再試');
    };
    const joinRoom = async (id: string, password?: string, watch = false) => {
        if (currentRoom && currentRoom.id !== id) return;
        const room = rooms.find(r => r.id === id);
        if (!room) return notify('房間已經關閉');
        await submit(() => actions.joinRoom(db, room, userId, password, watch), '加入房間失敗，請稍後再試');
    };

    const missedScore = () => notify('這一局沒有記到戰績');
    const leaveRoom = async () => {
        if (!currentRoom) return;
        await submit(() => actions.leaveRoom(db, currentRoom, userId, missedScore), '牌局已變更，請重新確認是否離開', currentRoom.id);
    };
    const kickPlayer = async (id: string) => {
        if (currentRoom && id !== userId) await submit(() => actions.kickPlayer(db, currentRoom, id), '請出失敗，請重新確認名單');
    };
    const toggleReady = async () => {
        if (currentRoom && seated) await submit(() => actions.toggleReady(db, currentRoom, userId), '房間已變更，請重新確認設定');
    };

    const openGame = async (create: () => object) => {
        if (!currentRoom || currentRoom.hostId !== userId) return;
        await submit(async () => {
            await actions.startMatch(db, currentRoom, create(), missedScore);
        }, '房間成員或設定已變更，請重新確認後開局');
    };

    const startGame = async () => {
        if (!currentRoom || currentRoom.status !== 'waiting' || currentRoom.hostId !== userId) return;
        const initial = await createMatch(currentRoom, Date.now() + serverOffset);
        if (typeof initial === 'string') return notify(initial);
        return openGame(() => initial);
    };

    const roomId = currentRoom?.id;
    useEffect(() => {
        if (!roomId) return;
        return watchChat(db, userId, roomId, snap => {
            const messages: ChatMessage[] = [];
            snap.forEach(child => {
                const value = child.val();
                messages.push({ ...value, id: child.key, fromName: value.from });
            });
            setChat({ room: roomId, messages: messages.slice(-50) });
        }, () => notify('無法讀取房間聊天，請重新載入'));
    }, [roomId, userId, notify]);
    const messages = chat && chat.room === roomId ? chat.messages : [];
    const sendMessage = async (content: string) => {
        if (!currentRoom || !content.trim()) return;
        try { await actions.sendMessage(db, currentRoom, userId, content); }
        catch { notify('訊息未送出，請稍後再試'); }
    };

    // 牌局資料綁定牌局 ID，切換對局的第一幀不會拿上次的手牌或棋盤操作新對局。
    const gameType = currentRoom?.gameType;
    useEffect(() => {
        if (!currentGameId) return;
        const id = currentGameId;
        const failed = () => {
            setSnapshot(previous => previous?.id === id ? previous : { id, missing: true });
            notify('無法讀取對局，請重新載入');
        };
        const listen = (suffix: '' | '/state' | '/chat', receive: (value: DataSnapshot) => void) =>
            watchGame(db, userId, id, suffix, snapshot => {
                // 換盤或刪房的本機刪除事件不能提前清空桌面。
                if (!snapshot.exists() && feed.current?.isPending()) return;
                receive(snapshot);
            }, failed);
        if (gameType === 'werewolf') {
            let state: WwState | null | undefined;
            let chat: WwChat[] = [];
            const publish = () => {
                if (state !== undefined) setSnapshot(state ? { id, werewolf: { state, chat } } : { id, missing: true });
            };
            const offState = listen('/state', snapshot => {
                try {
                    state = snapshot.exists() ? normalizeWerewolfState(snapshot.val()) : null;
                } catch (error) {
                    console.error('牌局資料格式錯誤', error);
                    setSnapshot({ id, legacy: true });
                    return;
                }
                publish();
            });
            const offChat = listen('/chat', snapshot => {
                chat = normalizeWerewolfChat(snapshot.val());
                publish();
            });
            return () => { offState(); offChat(); };
        }
        return listen('', snapshot => {
            const data = snapshot.val();
            if (!data) { setSnapshot({ id, missing: true }); return; }
            const boardModule = gameType && boardModuleFor(gameType);
            try {
                if (gameType === 'pool' && data.kind === 'pool') {
                    const pool = normalizePool(data);
                    // 瞄準只改變球桿，保留原本的球局參照，避免反覆運算上一桿動畫。
                    const aim = readAim(data.aim, pool);
                    setSnapshot(prev => {
                        const old = prev?.id === id ? prev.pool : null;
                        const unchanged = old && old.status === pool.status && old.shot === pool.shot
                            && old.last?.at === pool.last?.at;
                        return { id, aim, pool: unchanged ? old : pool };
                    });
                }
                else if (gameType === 'show_hand' && data.game === 'show_hand') setSnapshot({ id, showHand: normalizeShowHandState(data) });
                else if (gameType === 'sevens' && data.kind === 'sevens') setSnapshot({ id, sevens: normalizeSevensState(data) });
                else if (boardModule && data.kind === boardModule.kind) setSnapshot({ id, board: boardModule.normalize(data) });
                else if (gameType === 'big_two' && data.turnOrder) setSnapshot({ id, bigTwo: normalizeBigTwoState(data) });
                else if (gameType === 'mahjong' && (data.wall !== undefined || data.prevailingWind !== undefined)) setSnapshot({ id, mahjong: normalizeMahjongState(data) });
                else setSnapshot({ id, legacy: true });
            } catch (error) {
                console.error('牌局資料格式錯誤', error);
                setSnapshot({ id, legacy: true });
            }
        });
    }, [currentGameId, gameType, userId, notify]);

    // 終局交易成功後，若送出者已斷線，另一名在座玩家也能補記。
    useEffect(() => {
        if (!connected || !seated || !currentGameId || boardState?.status !== 'ended'
            || alreadyScored(user?.last, currentGameId)) return;
        const retry = setTimeout(() => {
            void recordBoardResult(db, currentGameId, userId, boardState).catch(() => notify('戰績尚未同步，請稍後再試'));
        }, 1200);
        return () => clearTimeout(retry);
    }, [connected, seated, currentGameId, boardState, userId, user?.last, notify]);

    // 上一個寫入者可能在結算後、更新房間狀態前斷線。玩家重新連上後補登結算。
    const over = !!(game?.pool?.status === 'ended' || boardState?.status === 'ended'
        || (bigTwoState && isBigTwoMatchOver(bigTwoState))
        || (sevensState && isSevensMatchOver(sevensState))
        || (showHandState && isShowHandMatchOver(showHandState))
        || (werewolfState && isWerewolfMatchOver(werewolfState))
        || (mahjongState?.gameStatus === 'ended' && getNextRoundInfo(mahjongState).matchOver));
    useEffect(() => {
        if (!connected || !seated || !over || !currentGameId || currentRoom?.status !== 'playing') return;
        const id = currentRoom.id;
        const timer = setTimeout(() => {
            void setMatchStatus(db, id, currentGameId, 'ended').catch(error => console.error('更新結算失敗', error));
        }, 2000);
        return () => clearTimeout(timer);
    }, [connected, seated, over, currentGameId, currentRoom?.id, currentRoom?.status]);

    const exitGame = async () => {
        if (!user || !currentRoom) return;
        if (!seated) return leaveRoom();
        await submit(() => actions.returnToWaiting(db, currentRoom, userId, missedScore), '牌局已變更，請重新確認');
    };

    const clearGames = async () => {
        if (!isAdmin || !window.confirm('確定要刪除所有房間和牌局嗎？正在玩的人會被送回大廳。')) return;
        await submit(() => actions.clearGames(db), '清除遊戲失敗，請稍後再試');
    };
    const clearStats = async () => {
        if (!isAdmin || !window.confirm('確定要把所有人的戰績歸零嗎？這無法復原。')) return;
        await submit(async () => {
            await resetStats(db, Object.keys(allUsers));
            return '戰績已全部歸零';
        }, '重置戰績失敗，請稍後再試');
    };

    /** 觀戰者不論按離開、回房或退出結算畫面，都只能移除自己的觀戰資格。 */
    const leaveSpectating = async () => {
        if (!seated) await leaveRoom();
    };

    // 多人牌桌只剩一位真人、或已結算時，回等待室；中途離開時將座位交給電腦。
    const othersSeated = currentRoom?.players.some(p => p.id !== userId);
    const leaveShowHandMatch = async () => {
        if (!user || !currentRoom) return;
        if (!seated) return leaveSpectating();
        if (!currentGameId || !showHandState || !othersSeated || isLegacyShowHand(showHandState) || isShowHandMatchOver(showHandState)) {
            return exitGame();
        }
        const next = await commitShowHandAction(currentGameId, currentRoom.id, s => leaveSeat(s, user.id) ?? s);
        if (!next) { notify('離開牌桌失敗，請再試一次'); return; }
        return leaveRoom();
    };

    const restartShowHandMatch = async () => {
        if (!currentRoom || !showHandState || !isShowHandMatchOver(showHandState)) return;
        return openGame(() => createShowHandGame(rematchSeats(currentRoom, showHandState.players), showHandState.rules));
    };

    /** 狼人殺中途離開：座位和身分交給電腦，這一局繼續 */
    const leaveWerewolfMatch = async () => {
        if (!user || !currentRoom) return;
        if (!seated) return leaveSpectating();
        if (!currentGameId || !werewolfState || !othersSeated || isLegacyWerewolf(werewolfState) || isWerewolfMatchOver(werewolfState)) {
            return exitGame();
        }
        const gameId = currentGameId;
        const next = await loadWerewolf().then(
            ([engine, sync]) => sync.commitWerewolfAction(gameId, currentRoom.id, s => engine.leaveSeat(s, user.id) ?? s),
            () => null,
        );
        if (!next) { notify('離開牌局失敗，請再試一次'); return; }
        return leaveRoom();
    };

    const restartWerewolfMatch = async () => {
        if (!currentRoom || !werewolfState || !isWerewolfMatchOver(werewolfState)) return;
        const engine = await loadWerewolf().then(([m]) => m, () => null);
        if (!engine) { notify('載入狼人殺失敗，請重新整理頁面後再試'); return; }
        const seats = rematchSeats(currentRoom, werewolfState.players);
        return openGame(() => ({ kind: 'werewolf', state: engine.createWerewolfGame(seats, werewolfState.rules) }));
    };

    const leaveBigTwoMatch = async () => {
        if (!user || !currentRoom) return;
        if (!seated) return leaveSpectating();
        if (!currentGameId || !bigTwoState || !othersSeated || isLegacyBigTwo(bigTwoState) || isBigTwoMatchOver(bigTwoState)) {
            return exitGame();
        }
        const next = await commitBigTwoAction(currentGameId, undefined, s => setBigTwoAutoPlay(s, user.id, true) ?? s);
        if (!next) { notify('離開牌桌失敗，請再試一次'); return; }
        return leaveRoom();
    };

    const restartBigTwoMatch = async () => {
        if (!currentRoom || !bigTwoState || !isBigTwoMatchOver(bigTwoState)) return;
        return openGame(() => createBigTwoGame(rematchSeats(currentRoom, bigTwoState.players)));
    };

    const leaveSevensMatch = async () => {
        if (!user || !currentRoom) return;
        if (!seated) return leaveSpectating();
        if (!currentGameId || !sevensState || !othersSeated || isLegacySevens(sevensState) || isSevensMatchOver(sevensState)) {
            return exitGame();
        }
        if (sevensState.options.botTakeover) {
            const next = await commitSevensAction(currentGameId, undefined, s => setSevensAutoPlay(s, user.id, true) ?? s);
            if (!next) { notify('離開牌桌失敗，請再試一次'); return; }
        }
        return leaveRoom();
    };

    const restartSevensMatch = async () => {
        if (!currentRoom || !sevensState || !isSevensMatchOver(sevensState)) return;
        return openGame(() => createSevensGame(rematchSeats(currentRoom, sevensState.players), {
            ...sevensState.options, rounds: sevensState.totalRounds,
        }));
    };

    // --- 雙人棋類（象棋等） ---
    // 規則在 games/<遊戲>/，走棋、電腦、超時在 games/common/useBoardController.ts；這裡只管房間。

    /** 下到一半離開等於認輸（對手看得到結果）；觀戰的人直接離開 */
    const leaveBoardGame = async () => {
        if (!user || !currentRoom) return;
        const module = boardModuleFor(currentRoom.gameType);
        if (!seated) return leaveSpectating();
        if (module && currentGameId && boardState?.status === 'playing' && sideOf(boardState, user.id) >= 0) {
            const winCheck = module.lossNeedsWinner ? module.canStillWin : undefined;
            const next = await commitBoardAction(db, userId, currentGameId, currentRoom.id, module.normalize, s => {
                if (s.status === 'ended') return s;
                return resignBoard(s, sideOf(s, user.id), Date.now() + serverOffset, winCheck);
            });
            if (!next) { notify('離開棋局失敗，請再試一次'); return; }
        }
        return leaveRoom();
    };

    /** 雙方都按了「再來一盤」：房主開下一盤，交換先後手，比分帶過去 */
    const restartBoardGame = async () => {
        if (!user || !currentRoom || currentRoom.hostId !== user.id || !boardState) return;
        const module = boardModuleFor(currentRoom.gameType);
        if (!module) return;
        const seats = module.nextSeats ? module.nextSeats(boardState) : swappedSeats(boardState);
        if (seats.some(s => !s.id.startsWith('bot_') && !currentRoom.players.some(p => p.id === s.id))) {
            notify('對手已離開，請回到房間重新開局');
            return;
        }
        return openGame(() => module.create(seats, boardState.options, Date.now() + serverOffset, nextSeries(boardState)));
    };

    /** 房主在等待畫面改遊戲設定（時間、電腦棋力）或要不要由電腦補位 */
    const updateRoomSettings = async (change: { options?: Record<string, string>; fillWithBots?: boolean }) => {
        if (!user || !currentRoom || currentRoom.hostId !== user.id) return;
        if (busy.current) return notify('上一項設定還在儲存，請稍後再改');
        // 房間裡的人已經比新的桌子多，就不能改
        const wanted = change.options ? tableSizeOf(currentRoom.gameType, { ...(currentRoom.options || {}), ...change.options }) : null;
        if (wanted !== null && currentRoom.players.length > wanted) {
            notify(`房間裡已經有 ${currentRoom.players.length} 人，不能改成 ${wanted} 人一桌`);
            return;
        }
        await submit(() => actions.changeSettings(db, currentRoom, change), '房間已變更，請重新確認設定');
    };

    const restartMahjongMatch = async () => {
        if (!currentRoom || !mahjongState || !over) return;
        return openGame(() => createMahjongGame(rematchSeats(currentRoom, mahjongState.players)));
    };

    const leaveMahjongMatch = async () => {
        if (!user || !currentRoom) return;
        if (!seated) return leaveSpectating();
        if (!currentGameId || !othersSeated || over) return exitGame();
        const next = await commitMahjongAction(currentGameId, undefined, s => setAutoPlay(s, user.id, true) ?? s);
        if (!next) { notify('離開牌桌失敗，請再試一次'); return; }
        return leaveRoom();
    };

    /** 棋局裡每位真人離線多久（毫秒），對手斷線太久可以判他離線負 */
    const boardAwayMs = useMemo(() => {
        const out: Record<string, number> = {};
        // 帳號資料還沒載入時，每個人都當成在線（不然一進棋局就會看到對手「離線很久」）
        if (!boardState || !usersLoaded) return out;
        const now = clock + serverOffset;
        for (const seat of boardState.seats) {
            if (seat.id.startsWith('bot_')) continue;
            out[seat.id] = currentRoom?.members[seat.id]?.role === 'player'
                ? awayFor(allUsers, seat.id, now) : Infinity;
        }
        return out;
    }, [boardState, currentRoom, allUsers, usersLoaded, clock, serverOffset]);

    const tablePlayers = bigTwoState?.players ?? sevensState?.players ?? showHandState?.players ?? werewolfState?.players ?? mahjongState?.players;
    const awayIds = useMemo(() => {
        if (!tablePlayers || !usersLoaded) return [];
        const now = clock + serverOffset;
        return tablePlayers.map(p => p.id).filter(id => !id.startsWith('bot_') && awayFor(allUsers, id, now) >= BIG_TWO_AWAY_MS);
    }, [tablePlayers, usersLoaded, allUsers, clock, serverOffset]);

    return {
        user,
        connected,
        loginError: loginError ?? readError,
        roomsLoaded,
        showHandState,
        showHandAwayIds: awayIds,
        leaveShowHandMatch,
        restartShowHandMatch,
        werewolfState,
        werewolfChat,
        werewolfAwayIds: awayIds,
        leaveWerewolfMatch,
        restartWerewolfMatch,
        leaderboard,
        records: allUsers,
        presence: usersLoaded ? allUsers : undefined,
        messages,
        mahjongState,
        bigTwoState,
        isAdmin,
        rooms,
        currentRoom,
        isInLobby: !currentRoom,
        createRoom,
        joinRoom,
        leaveRoom,
        kickPlayer,
        startGame,
        sendMessage,
        exitGame,
        joinSpectate: (id: string, password?: string) => joinRoom(id, password, true),
        lobbyRooms,
        notice,
        clearNotice,
        logout: async () => {
            if (currentRoom && feed.current) {
                await settle(feed.current.confirm(() => actions.leaveRoom(db, currentRoom, userId, missedScore), currentRoom.id));
            }
            await endPresence();
        },
        leaveSpectating,
        leaveBigTwoMatch,
        restartBigTwoMatch,
        mahjongAwayIds: awayIds,
        bigTwoAwayIds: awayIds,
        sevensState,
        sevensAwayIds: awayIds,
        leaveSevensMatch,
        restartSevensMatch,
        clearGames,
        clearStats,
        currentGameId,
        restartMahjongMatch,
        leaveMahjongMatch,
        toggleReady,
        poolState: game?.pool,
        serverNow: clock + serverOffset,
        poolAim: game?.aim,
        boardState,
        gameMissing: !!game?.missing,
        legacyGame: !!game?.legacy,
        boardAwayMs,
        leaveBoardGame,
        restartBoardGame,
        updateRoomSettings,
        serverOffset,
    };
};
