import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { ref, set, onValue, push, update, remove, runTransaction, serverTimestamp } from 'firebase/database';
import { db } from '../firebase/config';
import type { UserProfile, ChatMessage, Room, GameType, MahjongGameState, BigTwoGameState } from '../types';
import { createMahjongGame, getNextRoundInfo, normalizeMahjongState, setAutoPlay, toFirebaseValue } from '../utils/mahjongEngine';
import { commitMahjongAction } from './useMahjongController';
import { createBigTwoGame, isLegacyBigTwo, isMatchOver as isBigTwoMatchOver, normalizeBigTwoState, setAutoPlay as setBigTwoAutoPlay } from '../utils/bigTwoEngine';
import { commitBigTwoAction } from './useBigTwoController';
import { boardModuleFor } from '../games/registry';
import { LEVEL_OPTION, hasOptions, resolveOptions, tableSizeOf } from '../games/options';
import {
    createSevensGame, isLegacySevens, isMatchOver as isSevensMatchOver, normalizeSevensState, optionsFromRoom,
    setAutoPlay as setSevensAutoPlay, type SevensGameState
} from '../games/sevens';
import { commitSevensAction } from '../games/sevens/ui/useSevensController';
import { commitBoardAction } from '../games/common/useBoardController';
import { nextSeries, resign as resignBoard, sideOf, swappedSeats } from '../games/common/envelope';
import type { AnyBoardState } from '../games/common/types';
import { GAME_CONFIGS } from '../utils/gameConfig';
import { useRoomJanitor } from './useRoomJanitor';
import { awayFor, playersAwayFor, LOBBY_HIDE_MS, BIG_TWO_AWAY_MS, type UserMap } from '../firebase/roomPresence';
import { usePlayerPresence } from './usePlayerPresence';
import {
    changeSettings, enterRoom, findRoom, leaveMember, normalizeRoom, publishGame,
    rematchSeats, returnToWaiting, roomMember, sameSettings,
} from '../firebase/roomLifecycle';
import { readAim, type Aim } from '../games/pool/match';
import { createPool, normalizePool, type PoolState } from '../games/pool/game';
import { setMatchStatus } from '../firebase/setMatchStatus';
import {
    createShowHandGame, isLegacyShowHand, isMatchOver as isShowHandMatchOver, leaveSeat,
    normalizeShowHandState, rulesFromRoom, type ShowHandGameState
} from '../games/showhand';
import { commitShowHandAction } from '../games/showhand/ui/useShowHandController';
// 狼人殺：大廳只需要讀取牌局；流程（開局、離開）和牌桌畫面在用到時才下載
import { MAX_PLAYERS as WEREWOLF_MAX, MIN_PLAYERS as WEREWOLF_MIN } from '../games/werewolf/roles';
import {
    isLegacyWerewolf, isMatchOver as isWerewolfMatchOver, normalizeWerewolfChat, normalizeWerewolfState,
} from '../games/werewolf/normalize';
import { rulesFromRoom as werewolfRulesFromRoom } from '../games/werewolf/rules';
import type { WwChat, WwState } from '../games/werewolf/types';
const loadWerewolf = () => Promise.all([import('../games/werewolf/engine'), import('../games/werewolf/ui/commit')]);

export { SESSION_KICKED_KEY, USER_ID_KEY } from './usePlayerPresence';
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

export const useFirebase = (initialUserId: string | null) => {
    const isAdmin = initialUserId === ADMIN_ID;
    const { connected, user, serverOffset, loginError, logout } = usePlayerPresence(initialUserId, isAdmin);
    const [readError, setReadError] = useState<string | null>(null);
    const userId = user?.id;
    const [leaderboard, setLeaderboard] = useState<UserProfile[]>([]);
    const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
    // Room System States
    const [rooms, setRooms] = useState<Room[]>([]);
    // 房間是唯一的對局來源。另一人回到等待室、被請出、換盤時，立刻停止使用前一盤的資料。
    const currentRoom = useMemo(() => userId ? findRoom(rooms, userId) : null, [rooms, userId]);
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
    const entering = useRef(false);
    const starting = useRef(false);

    // 線上狀態（大廳整理房間、大老二斷線代打用）
    const [allUsers, setAllUsers] = useState<UserMap>({});
    /** 每個玩家最新的戰績（房間裡顯示用；房間名單裡的戰績是加入房間當下複製的，不會更新） */
    const [records, setRecords] = useState<Record<string, { wins: number; losses: number }>>({});
    const [usersLoaded, setUsersLoaded] = useState(false);
    const [roomsLoaded, setRoomsLoaded] = useState(false);
    const [clock, setClock] = useState(() => Date.now());
    const [notice, setNotice] = useState<Notice | null>(null);
    const notify = useCallback((text: string) => setNotice({ id: Date.now(), text }), []);
    const clearNotice = useCallback(() => setNotice(null), []);
    /** 自己正在離開的房間：房間監聽看到自己不在裡面時，不要誤報「被請出房間」 */
    const leavingRoomRef = useRef<string | null>(null);
    const lastRoomRef = useRef<string | null>(null);
    useEffect(() => {
        const timer = setInterval(() => setClock(Date.now()), 5000);
        return () => clearInterval(timer);
    }, []);

    // 戰績與線上狀態。登入前的排行榜也使用此訂閱。
    useEffect(() => {
        const allUsersRef = ref(db, 'users');
        const unsubscribeAllUsers = onValue(allUsersRef, (snapshot) => {
            const data = (snapshot.val() || {}) as Record<string, UserProfile>;
            const users = Object.entries(data).map(([key, value]) => ({ ...value, id: key }));
            setAllUsers(Object.fromEntries(users.map(u => [u.id, { isOnline: u.isOnline, lastOnline: u.lastOnline }])));
            setRecords(Object.fromEntries(users.map(u => [u.id, { wins: Number(u.wins) || 0, losses: Number(u.losses) || 0 }])));
            setUsersLoaded(true);
            setLeaderboard(users.filter(u => u.id !== ADMIN_ID && (u.wins + u.losses > 0)).sort((a, b) => {
                if (b.wins !== a.wins) return b.wins - a.wins;
                return 0; // Simplified sort
            }).slice(0, 10));
        }, error => {
            console.error('讀取玩家狀態失敗', error);
            if (initialUserId) notify('無法取得線上狀態，已暫停離線判定');
            setUsersLoaded(false);
        });
        return unsubscribeAllUsers;
    }, [initialUserId, notify]);

    useEffect(() => {
        if (!userId) return;
        const myId = userId;
        return onValue(ref(db, 'rooms'), snapshot => {
            const data = (snapshot.val() || {}) as Record<string, Room>;
            const roomList = Object.entries(data)
                .filter(([, room]) => room && GAME_CONFIGS[room.gameType] && room.hostId)
                .map(([id, room]) => normalizeRoom({ ...room, id }));
            setRooms(roomList);
            setRoomsLoaded(true);
            const myRoom = findRoom(roomList, myId);
            // 離開後即使再以觀戰者身分進入同一盤，也要等新的訂閱，不能短暫顯示舊手牌。
            setSnapshot(previous => previous?.id === myRoom?.activeGameId ? previous : null);
            // 自己不在原本的房間了、也不是自己按離開的：告訴玩家發生了什麼事
            const before = lastRoomRef.current;
            if (!myRoom && before && leavingRoomRef.current !== before) {
                const still = roomList.find(r => r.id === before);
                notify(!still ? '房間已經關閉' : still.kicked?.[myId] ? '你已被房主請出房間' : '你離線太久，已被移出房間');
            }
            lastRoomRef.current = myRoom?.id ?? null;
            if (myRoom?.id !== leavingRoomRef.current) leavingRoomRef.current = null;
        }, error => {
            console.error('讀取房間失敗', error);
            setReadError('無法讀取房間，請確認連線和資料庫權限後重試');
        });
    }, [userId, notify]);

    // 舊版帳號的 activeGameId 只作為顯示欄位，不能用來繞過房間名單重連。
    const activeId = seated ? currentGameId : null;
    useEffect(() => {
        if (!connected || !roomsLoaded || !userId || (user?.activeGameId ?? null) === activeId) return;
        void runTransaction(ref(db, `users/${userId}`), profile => {
            if (!profile || profile.sessionId !== user?.sessionId) return;
            return { ...profile, activeGameId: activeId };
        }, { applyLocally: false }).catch(error => console.error('更新玩家對局失敗', error));
    }, [connected, roomsLoaded, userId, user?.activeGameId, user?.sessionId, activeId]);

    // 只讓已確認的交易改變畫面，避免衝突重試時被暫時移出房間或誤入牌桌。
    const changeRoom = async (id: string, change: (room: Room) => Room | null | undefined) => {
        if (!connected) { notify('連線恢復後再試'); return; }
        try {
            return await runTransaction(ref(db, `rooms/${id}`), (raw: Room | null) => {
                if (!raw) return raw;
                return change(normalizeRoom(raw));
            }, { applyLocally: false });
        } catch (error) {
            console.error('更新房間失敗', error);
            notify('更新房間失敗，請稍後再試');
        }
    };

    // 大廳整理：房主離線換人、移出離線太久的人、刪掉沒有人的房間
    useRoomJanitor({ rooms, users: allUsers, enabled: usersLoaded && roomsLoaded && connected === true && !!user, serverOffset });

    /** 大廳顯示的房間：遊戲中、但玩家全部離線一陣子的房間不顯示（等著被整理掉） */
    const lobbyRooms = useMemo(() => {
        const now = clock + serverOffset;
        return rooms.filter(r => !usersLoaded || r.status === 'waiting' || playersAwayFor(r, allUsers, now) < LOBBY_HIDE_MS);
    }, [rooms, allUsers, clock, serverOffset, usersLoaded]);

    const createRoom = async (gameType: GameType, password?: string, allowSpectators: boolean = false, fillWithBots: boolean = false, options?: Record<string, string>) => {
        if (!connected || !user || currentRoom || entering.current) return;
        clearNotice();
        entering.current = true;
        try {
            const config = GAME_CONFIGS[gameType];
            const newRoomId = push(ref(db, 'rooms')).key;
            if (!newRoomId) return;
            const roomOptions = hasOptions(gameType) ? resolveOptions(gameType, options, fillWithBots) : undefined;
            // 固定人數的牌桌，房間人數上下限跟著設定走。
            const tableSize = tableSizeOf(gameType, roomOptions);

            const newRoom: Room = {
                id: newRoomId,
                hostId: user.id,
                gameType,
                ...(password ? { password } : {}),
                allowSpectators,
                fillWithBots,
                players: [roomMember(user)],
                spectators: [],
                maxPlayers: tableSize ?? config.maxPlayers,
                minPlayers: tableSize ?? config.minPlayers,
                status: 'waiting',
                createdAt: Date.now() + serverOffset,
                name: `${user.name} 的房間`,
                ...(roomOptions ? { options: roomOptions } : {}),
            };

            await set(ref(db, `rooms/${newRoomId}`), newRoom);
        } catch (error) {
            console.error(error);
            notify('建立房間失敗，請稍後再試');
        } finally {
            entering.current = false;
        }
    };

    const joinRoom = async (roomId: string, password?: string, watchOnly = false) => {
        if (!user || entering.current || (currentRoom && currentRoom.id !== roomId)) return;
        clearNotice();
        entering.current = true;
        try {
            let refusal = '';
            const result = await changeRoom(roomId, room => {
                const next = enterRoom(room, user, password, watchOnly);
                if (typeof next === 'string') { refusal = next; return; }
                refusal = '';
                return next;
            });
            if (refusal) notify(refusal);
            else if (result && !result.snapshot.exists()) notify('房間已經關閉');
        } finally {
            entering.current = false;
        }
    };

    const leaveRoom = async () => {
        if (!user || !currentRoom || leavingRoomRef.current === currentRoom.id) return;
        leavingRoomRef.current = currentRoom.id;
        const result = await changeRoom(currentRoom.id, room => leaveMember(room, currentRoom, user.id));
        if (!result?.committed) {
            leavingRoomRef.current = null;
            if (result) notify('牌局已變更，請重新確認是否離開');
        }
    };

    const kickPlayer = async (userIdToKick: string) => {
        if (!user || !currentRoom || currentRoom.hostId !== user.id) return;
        if (userIdToKick === user.id) return; // Cannot kick self

        await changeRoom(currentRoom.id, r => (r.hostId !== user.id || r.status !== 'waiting' ? undefined : {
            ...r,
            players: r.players.filter(p => p.id !== userIdToKick),
            spectators: r.spectators.filter(sp => sp.id !== userIdToKick),
            kicked: { ...(r.kicked || {}), [userIdToKick]: Date.now() }, // 讓被請出的人看到原因
        }));
    };

    const toggleReady = async () => {
        if (!user || !currentRoom) return;
        const ready = !currentRoom.players.find(p => p.id === user.id)?.isReady;
        const result = await changeRoom(currentRoom.id, r => {
            if (r.status !== 'waiting' || r.hostId === user.id || !r.players.some(p => p.id === user.id)) return;
            if (!sameSettings(r, currentRoom)) return;
            return { ...r, players: r.players.map(p => (p.id === user.id ? { ...p, isReady: ready } : p)) };
        });
        if (result && !result.committed) notify('房間已變更，請重新確認設定');
    };

    /**
     * 先把完整的牌局寫好，再讓房間指向它。多人同時加入、房主連按、上一盤結果
     * 延遲送到等情況，一律用最新名單核對，不會把房間指向錯誤的對局。
     */
    const openGame = async (create: () => object) => {
        if (!connected || !user || !currentRoom || currentRoom.hostId !== user.id || starting.current) return;
        const gameId = push(ref(db, 'games')).key;
        if (!gameId) return;
        const gameRef = ref(db, `games/${gameId}`);
        starting.current = true;
        try {
            const initial = create();
            // 狼人殺的牌局在 games/{id}/state，計時起點寫在裡面（開局時一起帶上）
            const stamped = boardModuleFor(currentRoom.gameType) || currentRoom.gameType === 'werewolf';
            const game = stamped ? initial : { ...initial, turnStartedAt: serverTimestamp() };
            await set(gameRef, toFirebaseValue(game));
            const result = await changeRoom(currentRoom.id, room => publishGame(room, currentRoom, user.id, gameId));
            if (result && (!result.committed || !result.snapshot.exists())) {
                notify('房間成員或設定已變更，請重新確認後開局');
                await remove(gameRef);
            }
        } catch (error) {
            console.error('開局失敗', error);
            notify('開局失敗，請稍後再試');
        } finally {
            starting.current = false;
        }
    };

    const startGame = async () => {
        if (!user || !currentRoom || currentRoom.status !== 'waiting' || currentRoom.hostId !== user.id) return;

        // Check if all players (except host) are ready
        const allReady = currentRoom.players.every(p => p.id === user.id || p.isReady);
        if (!allReady) {
            notify('尚有玩家未準備');
            return;
        }

        const seats = currentRoom.players.map(({ id, name }) => ({ id, name }));
        if (currentRoom.fillWithBots) {
            const target = tableSizeOf(currentRoom.gameType, currentRoom.options) ?? GAME_CONFIGS[currentRoom.gameType].maxPlayers;
            const needed = target - seats.length;
            for (let i = 0; i < needed; i++) {
                seats.push({ id: `bot_${Date.now()}_${i}`, name: `電腦玩家 ${i + 1}` });
            }
        }

        if (seats.length < currentRoom.minPlayers) {
            notify(`人數不足，至少需要 ${currentRoom.minPlayers} 人 (含電腦)`);
            return;
        }

        if (seats.length > currentRoom.maxPlayers) { notify('玩家人數超過桌位，請確認房間設定'); return; }
        // 雙人棋類：隨機決定誰先走
        const boardModule = boardModuleFor(currentRoom.gameType);
        if (boardModule) {
            const options = resolveOptions(currentRoom.gameType, currentRoom.options, seats.some(p => p.id.startsWith('bot_')));
            const levelName = LEVEL_OPTION.choices.find(c => c.value === options.level)?.label ?? '';
            const players = seats.map(p => ({ id: p.id, name: p.id.startsWith('bot_') ? `電腦（${levelName}）` : p.name }));
            // 座位 0 先走：有的遊戲依房間設定安排（圍棋由房主選執黑或執白），其他隨機決定誰先
            const pair = boardModule.arrangeSeats
                ? boardModule.arrangeSeats(players, options, currentRoom.hostId)
                : Math.random() < 0.5 ? [...players].reverse() : players;
            return openGame(() => boardModule.create(pair, options, Date.now() + serverOffset));
        }
        switch (currentRoom.gameType) {
            case 'pool': return openGame(() => createPool(seats));
            case 'sevens':
                if (seats.length !== tableSizeOf('sevens', currentRoom.options)) {
                    notify('牌七桌的人數與設定不符，請重新確認');
                    return;
                }
                return openGame(() => createSevensGame(seats, {
                    ...optionsFromRoom(currentRoom.options, seats.length), spectators: currentRoom.allowSpectators,
                }));
            case 'mahjong': return openGame(() => createMahjongGame(seats));
            case 'big_two': return openGame(() => createBigTwoGame(seats));
            case 'show_hand':
                return openGame(() => createShowHandGame(seats, {
                    ...rulesFromRoom(currentRoom.options, seats.length), spectators: currentRoom.allowSpectators,
                }));
            case 'werewolf': {
                const size = tableSizeOf('werewolf', currentRoom.options);
                if ((size !== null && seats.length !== size) || seats.length < WEREWOLF_MIN || seats.length > WEREWOLF_MAX) {
                    notify(size ? `這一桌是 ${size} 人局，目前有 ${seats.length} 人` : `狼人殺需要 ${WEREWOLF_MIN}～${WEREWOLF_MAX} 人`);
                    return;
                }
                const engine = await loadWerewolf().then(([m]) => m, () => null);
                if (!engine) { notify('載入狼人殺失敗，請重新整理頁面後再試'); return; }
                const rules = { ...werewolfRulesFromRoom(currentRoom.options, seats.length), spectators: currentRoom.allowSpectators };
                return openGame(() => ({ kind: 'werewolf', state: { ...engine.createWerewolfGame(seats, rules), turnStartedAt: serverTimestamp() } }));
            }
            default: notify('這個遊戲尚未開放');
        }
    };

    // 房間監聽本身已包含聊天紀錄。交易內檢查身份，避免延遲的訊息重建已關閉的房間。
    const messages = useMemo(() => Object.values(currentRoom?.messages ?? {}).slice(-50), [currentRoom?.messages]);
    const sendMessage = async (content: string) => {
        if (!user || !currentRoom || !content.trim()) return;
        const key = push(ref(db, `rooms/${currentRoom.id}/messages`)).key;
        if (!key) return;
        const message: ChatMessage = { id: key, from: user.id, fromName: user.name, content: content.trim(), timestamp: Date.now() + serverOffset };
        await changeRoom(currentRoom.id, room => {
            if (!room.players.some(p => p.id === user.id) && !room.spectators.some(p => p.id === user.id)) return;
            return { ...room, messages: { ...room.messages, [key]: message } };
        });
    };

    // 牌局資料綁定牌局 ID，切換對局的第一幀不會拿上次的手牌或棋盤操作新對局。
    const gameType = currentRoom?.gameType;
    useEffect(() => {
        if (!currentGameId) return;
        const id = currentGameId;
        // 狼人殺分開監聽牌局和聊天：語音連線的訊號（games/{id}/voice）寫在同一局底下，不需要因此重畫牌桌
        if (gameType === 'werewolf') {
            let state: WwState | null | undefined;
            let chat: WwChat[] = [];
            const publish = () => {
                if (state !== undefined) setSnapshot(state ? { id, werewolf: { state, chat } } : { id, missing: true });
            };
            const failed = (error: Error) => {
                console.error('讀取牌局失敗', error);
                setReadError('無法讀取對局，請重新連線或確認資料庫權限');
            };
            const offState = onValue(ref(db, `games/${id}/state`), snapshot => {
                try {
                    state = snapshot.exists() ? normalizeWerewolfState(snapshot.val()) : null;
                } catch (error) {
                    console.error('牌局資料格式錯誤', error);
                    setSnapshot({ id, legacy: true });
                    return;
                }
                publish();
            }, failed);
            const offChat = onValue(ref(db, `games/${id}/chat`), snapshot => {
                chat = normalizeWerewolfChat(snapshot.val());
                publish();
            }, failed);
            return () => { offState(); offChat(); };
        }
        return onValue(ref(db, `games/${id}`), snapshot => {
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
        }, error => {
            console.error('讀取牌局失敗', error);
            setReadError('無法讀取對局，請重新連線或確認資料庫權限');
        });
    }, [currentGameId, gameType]);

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
            void setMatchStatus(id, currentGameId, 'ended').catch(error => console.error('更新結算失敗', error));
        }, 2000);
        return () => clearTimeout(timer);
    }, [connected, seated, over, currentGameId, currentRoom?.id, currentRoom?.status]);

    const exitGame = async () => {
        if (!user || !currentRoom) return;
        if (!seated) return leaveRoom();
        await changeRoom(currentRoom.id, room => returnToWaiting(room, currentRoom, user.id));
    };

    // Admin tools
    const clearChat = async () => { if (isAdmin) await remove(ref(db, 'chat')); };
    const clearGames = async () => {
        if (!isAdmin || !window.confirm('確定要刪除所有房間和牌局嗎？正在玩的人會被送回大廳。')) return;
        await remove(ref(db, 'games'));
        await remove(ref(db, 'rooms'));
        setRooms([]);
    };
    const clearUsers = async () => {
        if (!isAdmin || !window.confirm('確定要刪除所有用戶資料（含戰績）嗎？這無法復原。')) return;
        await remove(ref(db, 'users'));
    };
    const clearStats = async () => {
        if (!isAdmin || !window.confirm('確定要把所有人的戰績歸零嗎？這無法復原。')) return;
        const updates: Record<string, number> = {};
        for (const id of Object.keys(allUsers)) {
            for (const key of ['wins', 'losses', 'surrenders', 'runaways', 'rejections']) updates[`${id}/${key}`] = 0;
        }
        if (Object.keys(updates).length > 0) await update(ref(db, 'users'), updates);
        notify('戰績已全部歸零');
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
        return openGame(() => ({ kind: 'werewolf', state: { ...engine.createWerewolfGame(seats, werewolfState.rules), turnStartedAt: serverTimestamp() } }));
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
            const next = await commitBoardAction(currentGameId, currentRoom.id, module.normalize, s => {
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
        // 房間裡的人已經比新的桌子多，就不能改
        const wanted = change.options ? tableSizeOf(currentRoom.gameType, { ...(currentRoom.options || {}), ...change.options }) : null;
        if (wanted !== null && currentRoom.players.length > wanted) {
            notify(`房間裡已經有 ${currentRoom.players.length} 人，不能改成 ${wanted} 人一桌`);
            return;
        }
        let refused = false;
        await changeRoom(currentRoom.id, r => {
            if (r.hostId !== user.id || r.status !== 'waiting') return undefined;
            const fill = change.fillWithBots ?? r.fillWithBots;
            const options = hasOptions(r.gameType) ? resolveOptions(r.gameType, { ...r.options, ...change.options }, fill) : undefined;
            const next = changeSettings(r, options, fill, tableSizeOf(r.gameType, options), GAME_CONFIGS[r.gameType]);
            refused = !next;
            return next;
        });
        if (refused) notify('房間裡的人比新的桌子多，不能改人數');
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
        for (const seat of boardState.seats) if (!seat.id.startsWith('bot_')) out[seat.id] = awayFor(allUsers, seat.id, now);
        return out;
    }, [boardState, allUsers, usersLoaded, clock, serverOffset]);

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
        records,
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
        logout,
        leaveSpectating,
        leaveBigTwoMatch,
        restartBigTwoMatch,
        mahjongAwayIds: awayIds,
        bigTwoAwayIds: awayIds,
        sevensState,
        sevensAwayIds: awayIds,
        leaveSevensMatch,
        restartSevensMatch,
        clearChat,
        clearGames,
        clearUsers,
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
