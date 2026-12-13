
import { useState, useEffect, useRef } from 'react';
import { ref, set, onValue, push, update, remove, onDisconnect, increment, runTransaction } from 'firebase/database';
import { db } from '../firebase/config';
import type { UserProfile, ChatMessage, GameState, Room, GameType, MahjongGameState, Piece, BigTwoGameState, BigTwoPlayer, BigTwoPlay } from '../types';
import { initializeBoard, canCapture, isValidMove, checkWinner } from '../utils/gameLogic';
import { createMahjongGame, normalizeMahjongState, setAutoPlay, toFirebaseValue } from '../utils/mahjongEngine';
import { commitMahjongAction } from './useMahjongController';
import {
    initializeBigTwoDeck, shuffleBigTwoDeck, dealBigTwoCards,
    findClub3Holder, isValidPlay, detectHandType, botSelectCards
} from '../utils/bigTwoLogic';
import { GAME_CONFIGS } from '../utils/gameConfig';

const ADMIN_ID = 'mouse530';

const generateSessionId = () => Math.random().toString(36).substring(2, 15);

/** Firebase 會把陣列存成物件：讀回來轉成陣列 */
const toUserList = (v: unknown): UserProfile[] =>
    (Array.isArray(v) ? v.filter(Boolean) : v && typeof v === 'object' ? Object.values(v) : []) as UserProfile[];

/**
 * 用 transaction 改房間（加入、準備、離開、踢人）：一律改資料庫裡最新的房間，
 * 好幾個人同時操作時才不會把別人的變更蓋掉。
 * change 回傳 undefined 表示不改；回傳 null 表示刪掉房間。
 */
const changeRoom = (roomId: string, change: (room: Room) => Room | null | undefined) =>
    runTransaction(ref(db, `rooms/${roomId}`), (raw: unknown) => {
        if (!raw) return raw; // 本機還沒有資料：SDK 會拿伺服器上的值重試
        const current = raw as Room;
        const next = change({ ...current, players: toUserList(current.players), spectators: toUserList(current.spectators) });
        return next === undefined ? undefined : next;
    }).catch(err => {
        console.error('更新房間失敗', err);
    });

export const useFirebase = (initialUserId: string | null) => {
    const [user, setUser] = useState<UserProfile | null>(null);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [gameState, setGameState] = useState<GameState | null>(null);
    const [mahjongState, setMahjongState] = useState<MahjongGameState | null>(null);
    const [bigTwoState, setBigTwoState] = useState<BigTwoGameState | null>(null);
    const [leaderboard, setLeaderboard] = useState<UserProfile[]>([]);
    const [currentGameId, setCurrentGameId] = useState<string | null>(null);
    const [mySessionId] = useState(generateSessionId());

    // Room System States
    const [rooms, setRooms] = useState<Room[]>([]);
    const [currentRoom, setCurrentRoom] = useState<Room | null>(null);
    const [isInLobby, setIsInLobby] = useState<boolean>(true);


    const isAdmin = initialUserId === ADMIN_ID;

    // --- User Management ---
    useEffect(() => {
        if (!initialUserId) return;

        const userRef = ref(db, `users/${initialUserId}`);
        const unsubscribeUser = onValue(userRef, (snapshot) => {
            // 新帳號：下面的 update(isOnline, sessionId) 會比這裡先寫進去，
            // 所以看到的資料「存在」卻少了戰績等欄位。只補缺的欄位，不動已有的戰績。
            const stored = (snapshot.val() ?? {}) as Partial<UserProfile>;
            const defaults: UserProfile = {
                id: initialUserId,
                name: initialUserId,
                wins: 0,
                losses: 0,
                surrenders: 0,
                runaways: 0,
                rejections: 0,
                lastOnline: Date.now(),
                inChatRoom: false,
                isOnline: true,
                sessionId: mySessionId
            };
            const missing = Object.fromEntries(
                Object.entries(defaults).filter(([key]) => stored[key as keyof UserProfile] === undefined)
            );
            if (Object.keys(missing).length > 0) {
                update(userRef, missing); // 補好之後會再收到一次完整的資料
            } else {
                const userData = snapshot.val() as UserProfile;
                if (!isAdmin && userData.sessionId && userData.sessionId !== mySessionId && userData.isOnline) {
                    alert('您的帳號已在其他地方登入。您將被強制登出。');
                    localStorage.removeItem('chess_userId');
                    window.location.reload();
                    return;
                }
                setUser({
                    ...userData,
                    id: initialUserId,
                    name: userData.name || initialUserId
                });

                // If user has an active game, restore it
                if (!isAdmin && userData.activeGameId && !currentGameId) {
                    setCurrentGameId(userData.activeGameId);
                    setIsInLobby(false);
                }
            }
        });

        const statusRef = ref(db, `users/${initialUserId}`);
        update(statusRef, {
            isOnline: true,
            sessionId: mySessionId
        });
        onDisconnect(statusRef).update({
            isOnline: false,
            lastOnline: Date.now()
        });

        // Listen for all users (Leaderboard)
        const allUsersRef = ref(db, 'users');
        const unsubscribeAllUsers = onValue(allUsersRef, (snapshot) => {
            const data = snapshot.val();
            if (data) {
                const users = Object.entries(data).map(([key, value]) => {
                    const val = value as UserProfile;
                    return { ...val, id: key };
                });
                setLeaderboard(users.filter(u => u.id !== ADMIN_ID && (u.wins + u.losses > 0)).sort((a, b) => {
                    if (b.wins !== a.wins) return b.wins - a.wins;
                    return 0; // Simplified sort
                }).slice(0, 10));
            }
        });

        return () => {
            unsubscribeUser();
            unsubscribeAllUsers();
        };
    }, [initialUserId, mySessionId, isAdmin, currentGameId]);

    // --- Room & Lobby Management ---

    // Listen for Rooms
    useEffect(() => {
        if (!user) return;
        const roomsRef = ref(db, 'rooms');
        const unsubscribeRooms = onValue(roomsRef, (snapshot) => {
            const data = snapshot.val();
            if (data) {
                const roomList = (Object.values(data) as any[]).map(r => ({
                    ...r,
                    players: (Array.isArray(r.players) ? r.players.filter(Boolean) : (r.players ? Object.values(r.players) : [])) as UserProfile[],
                    spectators: (Array.isArray(r.spectators) ? r.spectators.filter(Boolean) : (r.spectators ? Object.values(r.spectators) : [])) as UserProfile[]
                })) as Room[];
                setRooms(roomList);

                // Update current room if user is in one
                if (user.id) {
                    const myRoom = roomList.find(r =>
                        r.players.some(p => p.id === user.id) ||
                        r.spectators.some(s => s.id === user.id)
                    );
                    setCurrentRoom(myRoom || null);
                    if (myRoom) {
                        setIsInLobby(false);
                        // Sync game ID if room is playing
                        if (myRoom.activeGameId && currentGameId !== myRoom.activeGameId) {
                            setCurrentGameId(myRoom.activeGameId);
                        }
                    }
                }
            } else {
                setRooms([]);
                setCurrentRoom(null);
            }
        });

        return () => unsubscribeRooms();
    }, [user?.id]);

    const createRoom = async (gameType: GameType, password?: string, allowSpectators: boolean = true, fillWithBots: boolean = false) => {
        if (!user) return;

        try {
            const config = GAME_CONFIGS[gameType];
            const newRoomId = push(ref(db, 'rooms')).key;
            if (!newRoomId) return;

            const newRoom: Room = {
                id: newRoomId,
                hostId: user.id,
                gameType,
                ...(password ? { password } : {}),
                allowSpectators,
                fillWithBots,
                players: [user],
                spectators: [],
                maxPlayers: config.maxPlayers,
                minPlayers: config.minPlayers,
                status: 'waiting',
                createdAt: Date.now(),
                name: `${user.name} 的房間`
            };

            // Optimistic Update: Switch to room immediately
            // This prevents flicker and makes UI responsive
            setCurrentRoom(newRoom);
            setIsInLobby(false);

            await set(ref(db, `rooms/${newRoomId}`), newRoom);
        } catch (error) {
            console.error(error);
            alert('建立房間失敗，請稍後再試');
            // Revert if failed
            setIsInLobby(true);
            setCurrentRoom(null);
        }
    };

    const joinRoom = async (roomId: string, password?: string) => {
        if (!user) return;
        const room = rooms.find(r => r.id === roomId);
        if (!room) { alert('房間不存在'); return; }

        if (room.password && room.password !== password) {
            alert('密碼錯誤');
            return;
        }

        // 遊戲進行中（大廳顯示「觀戰」）：進去觀戰，不要變成沒有位子的玩家
        if (room.status === 'playing') {
            if (room.allowSpectators) await joinSpectateRoom(roomId);
            else alert('遊戲進行中');
            return;
        }

        // 用 transaction 加入：好幾個人同時加入時才不會互相蓋掉
        let outcome = 'joined' as 'joined' | 'full';
        const result = await changeRoom(roomId, r => {
            if (r.players.some(p => p.id === user.id)) { outcome = 'joined'; return undefined; }
            if (r.players.length >= r.maxPlayers) { outcome = 'full'; return undefined; }
            outcome = 'joined';
            return { ...r, players: [...r.players, user], spectators: r.spectators.filter(sp => sp.id !== user.id) };
        });
        if (!result) return; // 寫入失敗（錯誤已記錄）
        if (!result.snapshot.exists()) { alert('房間不存在'); return; }
        if (outcome === 'full') {
            // If full, try generic spectate if allowed
            if (room.allowSpectators) {
                await joinSpectateRoom(roomId);
                return;
            }
            alert('房間已滿');
            return;
        }
        setIsInLobby(false);
    };

    const joinSpectateRoom = async (roomId: string) => {
        if (!user) return;
        const result = await changeRoom(roomId, r => (
            r.spectators.some(sp => sp.id === user.id) ? undefined : { ...r, spectators: [...r.spectators, user] }
        ));
        if (result?.snapshot.exists()) setIsInLobby(false); // 房間已經不在了：留在大廳
    }

    const leaveRoom = async () => {
        if (!user || !currentRoom) return;

        await changeRoom(currentRoom.id, r => {
            const players = r.players.filter(p => p.id !== user.id);
            const spectators = r.spectators.filter(sp => sp.id !== user.id);
            if (players.length === 0) return null; // Room empty, delete it
            // If host left, assign new host
            return { ...r, players, spectators, hostId: r.hostId === user.id ? players[0].id : r.hostId };
        });

        setIsInLobby(true);
        setCurrentRoom(null);
    };

    const kickPlayer = async (userIdToKick: string) => {
        if (!user || !currentRoom || currentRoom.hostId !== user.id) return;
        if (userIdToKick === user.id) return; // Cannot kick self

        await changeRoom(currentRoom.id, r => (r.hostId !== user.id ? undefined : {
            ...r,
            players: r.players.filter(p => p.id !== userIdToKick),
            spectators: r.spectators.filter(sp => sp.id !== userIdToKick),
        }));
    };

    const toggleReady = async () => {
        if (!user || !currentRoom) return;
        await changeRoom(currentRoom.id, r => (!r.players.some(p => p.id === user.id) ? undefined : {
            ...r,
            players: r.players.map(p => (p.id === user.id ? { ...p, isReady: !p.isReady } : p)),
        }));
    };

    const startGame = async () => {
        if (!user || !currentRoom || currentRoom.hostId !== user.id) return;

        // Check if all players (except host) are ready
        const allReady = currentRoom.players.every(p => p.id === user.id || p.isReady);
        if (!allReady) {
            alert('尚有玩家未準備');
            return;
        }

        let activePlayers = [...currentRoom.players];

        // Handle Bot Filling
        if (currentRoom.fillWithBots && (currentRoom.gameType === 'mahjong' || currentRoom.gameType === 'chinese_dark_chess' || currentRoom.gameType === 'big_two')) {
            const config = GAME_CONFIGS[currentRoom.gameType];
            const needed = (config?.maxPlayers || 4) - activePlayers.length;
            if (needed > 0) {
                for (let i = 0; i < needed; i++) {
                    const botId = `bot_${Date.now()}_${i}`;
                    activePlayers.push({
                        id: botId,
                        name: `電腦玩家 ${i + 1}`,
                        wins: 0,
                        losses: 0,
                        isOnline: true,
                        activeGameId: '',
                        inChatRoom: false,
                        surrenders: 0,
                        runaways: 0,
                        rejections: 0,
                        lastOnline: Date.now()
                    });
                }
            }
        }

        if (activePlayers.length < currentRoom.minPlayers) {
            alert(`人數不足，至少需要 ${currentRoom.minPlayers} 人 (含電腦)`);
            return;
        }

        // Initialize Game based on type
        // Currently only Chinese Dark Chess has logic

        const gameId = `game_${currentRoom.id}_${Date.now()}`;

        let newGame: GameState | null = null;
        let newMahjongGame: MahjongGameState | null = null;

        if (currentRoom.gameType === 'chinese_dark_chess') {
            const initialBoard = initializeBoard();
            newGame = {
                board: initialBoard,
                currentPlayer: Math.random() > 0.5 ? 'red' : 'black',
                players: {
                    red: activePlayers[0].id === user.id ?
                        { id: activePlayers[0].id, name: activePlayers[0].name, wins: 0, losses: 0 } :
                        { id: activePlayers[1].id, name: activePlayers[1].name, wins: 0, losses: 0 },
                    // Randomly assign for now, or just fixed order. Random is better.
                    // Let's shuffle players for fairness or just take as is.
                    // Re-mapping players to colors properly:
                },
                gameStatus: 'playing',
                turnStartTime: Date.now(),
                isColorAssigned: false
            };

            // Proper Color Assignment for 2 players
            const p1 = activePlayers[0];
            const p2 = activePlayers[1];
            const p1IsRed = Math.random() > 0.5;

            newGame.players = {
                red: p1IsRed ? { ...p1, wins: 0, losses: 0 } : { ...p2, wins: 0, losses: 0 },
                black: !p1IsRed ? { ...p1, wins: 0, losses: 0 } : { ...p2, wins: 0, losses: 0 }
            };
        } else if (currentRoom.gameType === 'mahjong') {
            newMahjongGame = createMahjongGame(activePlayers.slice(0, 4).map(p => ({ id: p.id, name: p.name })));
        } else if (currentRoom.gameType === 'big_two') {
            const deck = shuffleBigTwoDeck(initializeBigTwoDeck());
            const hands = dealBigTwoCards(deck);
            const starterIndex = findClub3Holder(hands);

            const bigTwoPlayers: BigTwoPlayer[] = activePlayers.slice(0, 4).map((p, index) => ({
                id: p.id,
                name: p.name,
                hand: hands[index],
                cardCount: hands[index].length
            }));

            // Turn order starting from the club-3 holder
            const turnOrder: string[] = [];
            for (let i = 0; i < bigTwoPlayers.length; i++) {
                turnOrder.push(bigTwoPlayers[(starterIndex + i) % bigTwoPlayers.length].id);
            }

            const newBigTwoGame: BigTwoGameState = {
                players: bigTwoPlayers,
                currentTurn: bigTwoPlayers[starterIndex].id,
                turnOrder,
                consecutivePasses: 0,
                gameStatus: 'playing',
                roundStarter: bigTwoPlayers[starterIndex].id
            };

            await set(ref(db, `games/${gameId}`), newBigTwoGame);
            await update(ref(db, `rooms/${currentRoom.id}`), {
                status: 'playing',
                activeGameId: gameId
            });
            currentRoom.players.forEach(p => {
                update(ref(db, `users/${p.id}`), { activeGameId: gameId });
            });
            setCurrentGameId(gameId);
        } else {
            // Placeholder for other games
            // Create empty game state to satisfy types, but UI will handle "Not Implemented"
        }


        if (newGame) {
            await set(ref(db, `games/${gameId}`), newGame);
            await update(ref(db, `rooms/${currentRoom.id}`), {
                status: 'playing',
                activeGameId: gameId,
            });
            // Update all players activeGameId
            currentRoom.players.forEach(p => {
                update(ref(db, `users/${p.id}`), { activeGameId: gameId });
            });
            setCurrentGameId(gameId);
        } else if (newMahjongGame) {
            await set(ref(db, `games/${gameId}`), toFirebaseValue(newMahjongGame));
            await update(ref(db, `rooms/${currentRoom.id}`), {
                status: 'playing',
                activeGameId: gameId,
            });
            currentRoom.players.forEach(p => {
                update(ref(db, `users/${p.id}`), { activeGameId: gameId });
            });
            setCurrentGameId(gameId);
        } else if (currentRoom.gameType !== 'big_two') {
            // Placeholder for other games (Big Two is handled above)
            // Just set the status to playing so they see the "開發中" screen
            await update(ref(db, `rooms/${currentRoom.id}`), {
                status: 'playing',
                activeGameId: gameId,
            });
            currentRoom.players.forEach(p => {
                update(ref(db, `users/${p.id}`), { activeGameId: gameId });
            });
            setCurrentGameId(gameId);
        }
    };


    // --- Chat Management (Room specific or Global) ---
    // Refactor: Chat messages now should probably be per room? 
    // Or keep global chat? 
    // Requirement implies "Room", so let's make chat room-based if in room, global if in lobby?
    // For now, let's keep the single chat ref but maybe scope it later.
    // Let's stick to the existing chat hook logic but allow it to be used in lobby.

    useEffect(() => {
        // Chat ref: 'chat/messages' is global. 
        // Room chat: 'rooms/{roomId}/messages'

        let messagesRef = ref(db, 'chat/messages');
        if (currentRoom) {
            messagesRef = ref(db, `rooms/${currentRoom.id}/messages`);
        } else {
            // Lobby chat
            messagesRef = ref(db, 'chat/lobby_messages');
        }

        const unsubscribeMessages = onValue(messagesRef, (snapshot) => {
            const data = snapshot.val();
            if (data) {
                const msgs = Object.values(data) as ChatMessage[];
                setMessages(msgs.slice(-50));
            } else {
                setMessages([]);
            }
        });

        return () => unsubscribeMessages();
    }, [currentRoom?.id]);

    const sendMessage = (content: string) => {
        if (!user) return;
        const newMessage: ChatMessage = {
            id: Date.now().toString(),
            from: user.id,
            fromName: user.name,
            content,
            timestamp: Date.now(),
        };

        let messagesRef = ref(db, 'chat/lobby_messages');
        if (currentRoom) {
            messagesRef = ref(db, `rooms/${currentRoom.id}/messages`);
        }

        push(messagesRef, newMessage);
    };

    // --- Game Logic ---
    // Listen for Game State
    useEffect(() => {
        if (!currentGameId) {
            setGameState(null);
            setMahjongState(null);
            setBigTwoState(null);
            return;
        }
        const gameRef = ref(db, `games/${currentGameId}`);
        const unsubscribeGame = onValue(gameRef, (snapshot) => {
            const data = snapshot.val();
            if (data) {
                // Check game type based on structure
                if (data.turnOrder) {
                    // Big Two game
                    const btState = data as BigTwoGameState;
                    // Normalize arrays from Firebase
                    btState.players = (btState.players || []).map(p => ({
                        ...p,
                        hand: Array.isArray(p.hand) ? p.hand : (p.hand ? Object.values(p.hand) : []),
                        cardCount: p.cardCount ?? (Array.isArray(p.hand) ? p.hand.length : (p.hand ? Object.values(p.hand).length : 0))
                    }));
                    btState.turnOrder = Array.isArray(btState.turnOrder) ? btState.turnOrder : Object.values(btState.turnOrder || {});
                    if (btState.lastPlay) {
                        btState.lastPlay.cards = Array.isArray(btState.lastPlay.cards) ? btState.lastPlay.cards : Object.values(btState.lastPlay.cards || {});
                    }
                    if (btState.centerCards) {
                        btState.centerCards = Array.isArray(btState.centerCards) ? btState.centerCards : Object.values(btState.centerCards || {});
                    }
                    setBigTwoState(btState);
                    setGameState(null);
                    setMahjongState(null);
                } else if (data.wall !== undefined || data.prevailingWind !== undefined) {
                    // Mahjong: Firebase 會把陣列存成物件、刪掉空陣列，讀回來時先整理
                    setMahjongState(normalizeMahjongState(data));
                    setGameState(null);
                    setBigTwoState(null);
                } else {
                    const rawBoard = data.board || [];
                    const normalizedBoard = Array.from({ length: 32 }, (_, i) => rawBoard[i] || null);
                    const spectators = data.spectators ? Object.values(data.spectators) as UserProfile[] : [];
                    setGameState({
                        ...data,
                        board: normalizedBoard,
                        spectators
                    } as GameState);
                    setMahjongState(null);
                    setBigTwoState(null);
                }
            }
        });
        return () => unsubscribeGame();
    }, [currentGameId]);

    // Existing Game Logic (handleMove, handleFlip, etc.)...
    const handleMove = (from: number, to: number) => {
        if (isAdmin || !gameState || !currentGameId || !user) return;
        // Same logic as before... 
        // Copying previous implementation logic for brevity, assuming dark chess
        // Note: For other games, needs generic handler or switch
        if (currentRoom && currentRoom.gameType !== 'chinese_dark_chess') return;

        const playerColor = gameState.players.red?.id === user.id ? 'red' :
            gameState.players.black?.id === user.id ? 'black' : null;

        if (gameState.currentPlayer !== playerColor) return;

        const currentCaptured = gameState.capturedPieces || { red: [], black: [] };
        const capturedPieces = {
            red: Array.isArray(currentCaptured.red) ? [...currentCaptured.red] : Object.values(currentCaptured.red || {}),
            black: Array.isArray(currentCaptured.black) ? [...currentCaptured.black] : Object.values(currentCaptured.black || {})
        };
        const board = [...gameState.board];
        const attacker = board[from];
        const target = board[to];
        if (!attacker) return;
        if (target) {
            if (canCapture(attacker, target, board)) {
                if (gameState.currentPlayer === 'red') capturedPieces.red.push(target);
                else capturedPieces.black.push(target);
                board[to] = { ...attacker, position: to };
                board[from] = null;
            } else return;
        } else {
            if (isValidMove(from, to)) {
                board[to] = { ...attacker, position: to };
                board[from] = null;
            } else return;
        }
        const winner = checkWinner(board);
        const nextPlayer = gameState.currentPlayer === 'red' ? 'black' : 'red';
        update(ref(db, `games/${currentGameId}`), {
            board,
            currentPlayer: winner ? null : nextPlayer,
            gameStatus: winner ? 'ended' : 'playing',
            winner: winner || null,
            turnStartTime: Date.now(),
            lastMove: { from, to, type: target ? 'capture' : 'move' },
            capturedPieces
        });
        if (winner) updateStats(winner, 'normal');
    };

    const handleFlip = (index: number) => {
        if (isAdmin || !gameState || !currentGameId || !user) return;
        if (currentRoom && currentRoom.gameType !== 'chinese_dark_chess') return;

        const playerColor = gameState.players.red?.id === user.id ? 'red' :
            gameState.players.black?.id === user.id ? 'black' : null;

        if (gameState.currentPlayer !== playerColor) return;

        const board = [...gameState.board];
        const piece = board[index];
        if (!piece || piece.isFlipped) return;
        board[index] = { ...piece, isFlipped: true };
        const nextPlayer = gameState.currentPlayer === 'red' ? 'black' : 'red';

        const finalUpdates: any = {
            board,
            currentPlayer: nextPlayer,
            turnStartTime: Date.now(),
            lastMove: { from: index, to: index, type: 'flip' }
        };

        if (!gameState.isColorAssigned) {
            finalUpdates.isColorAssigned = true;
            if (piece.color !== gameState.currentPlayer) {
                const redP = gameState.players.red;
                const blackP = gameState.players.black;
                finalUpdates.players = {
                    red: blackP,
                    black: redP
                };
                finalUpdates.currentPlayer = gameState.currentPlayer;
            }
        }
        update(ref(db, `games/${currentGameId}`), finalUpdates);
    };

    const updateStats = (winnerColor: string, reason: 'normal' | 'surrender' | 'runaway' = 'normal') => {
        if (!gameState) return;
        const players = gameState.players;
        const winnerId = winnerColor === 'red' ? players.red?.id : players.black?.id;
        const loserId = winnerColor === 'red' ? players.black?.id : players.red?.id;
        if (winnerId && winnerId !== ADMIN_ID) update(ref(db, `users/${winnerId}`), { wins: increment(1) });
        if (loserId && loserId !== ADMIN_ID) {
            const updates: any = { losses: increment(1) };
            if (reason === 'surrender') updates.surrenders = increment(1);
            if (reason === 'runaway') updates.runaways = increment(1);
            update(ref(db, `users/${loserId}`), { ...updates });
        }
    };

    // Existing Surrender, Rematch, etc.
    const surrender = () => {
        if (isAdmin || !gameState || !currentGameId) return;
        const winner = gameState.players.red?.id === user?.id ? 'black' : 'red';
        update(ref(db, `games/${currentGameId}`), {
            gameStatus: 'ended',
            winner,
            endReason: 'surrender'
        });
        updateStats(winner, 'surrender');
    };

    const requestRematch = async () => {
        if (!user || !currentRoom) return;

        // For dark chess, just start a new game in the same room
        if (currentRoom.gameType === 'chinese_dark_chess') {
            const activePlayers = currentRoom.players.filter(p => p.id && !p.id.startsWith('bot_'));

            // Fill with bots if needed
            let allPlayers = [...activePlayers];
            if (currentRoom.fillWithBots) {
                const config = GAME_CONFIGS[currentRoom.gameType];
                const needed = (config?.maxPlayers || 2) - allPlayers.length;
                for (let i = 0; i < needed; i++) {
                    const botId = `bot_${Date.now()}_${i}`;
                    allPlayers.push({
                        id: botId,
                        name: `電腦玩家 ${i + 1}`,
                        wins: 0,
                        losses: 0,
                        isOnline: true,
                        activeGameId: '',
                        inChatRoom: false,
                        surrenders: 0,
                        runaways: 0,
                        rejections: 0,
                        lastOnline: Date.now()
                    });
                }
            }

            if (allPlayers.length < 2) {
                alert('人數不足，無法再戰一局');
                return;
            }

            const gameId = `game_${currentRoom.id}_${Date.now()}`;
            const initialBoard = initializeBoard();

            const p1 = allPlayers[0];
            const p2 = allPlayers[1];
            const p1IsRed = Math.random() > 0.5;

            const newGame: GameState = {
                board: initialBoard,
                currentPlayer: Math.random() > 0.5 ? 'red' : 'black',
                players: {
                    red: p1IsRed ? { ...p1, wins: 0, losses: 0 } : { ...p2, wins: 0, losses: 0 },
                    black: !p1IsRed ? { ...p1, wins: 0, losses: 0 } : { ...p2, wins: 0, losses: 0 }
                },
                gameStatus: 'playing',
                turnStartTime: Date.now(),
                isColorAssigned: false
            };

            await set(ref(db, `games/${gameId}`), newGame);
            await update(ref(db, `rooms/${currentRoom.id}`), {
                status: 'playing',
                activeGameId: gameId,
            });
            currentRoom.players.forEach(p => {
                update(ref(db, `users/${p.id}`), { activeGameId: gameId });
            });
            setCurrentGameId(gameId);
        } else {
            // For other game types, exit to room and let players ready up again
            await exitGame();
        }
    };

    const exitGame = async () => {
        console.log("useFirebase: exitGame called", { userId: user?.id, currentGameId, roomId: currentRoom?.id });
        if (!user) return;

        // Always try to clear activeGameId in DB if user is logged in
        if (user.id) {
            await update(ref(db, `users/${user.id}`), { activeGameId: null });
        }

        setCurrentGameId(null);

        // User remains in room, but we reset room status to waiting
        if (currentRoom) {
            // Reset all players to not ready
            await changeRoom(currentRoom.id, r => {
                const next: Room = { ...r, status: 'waiting', players: r.players.map(p => ({ ...p, isReady: false })) };
                delete next.activeGameId;
                return next;
            });
        }
    };

    // Admin tools
    const clearChat = async () => { if (isAdmin) await remove(ref(db, 'chat')); };
    const clearGames = async () => {
        if (!isAdmin) return;
        await remove(ref(db, 'games'));
        await remove(ref(db, 'rooms'));
        setRooms([]);
    };
    const clearUsers = async () => { if (!isAdmin) await remove(ref(db, 'users')); };
    const clearStats = async () => {
        if (!isAdmin) return;
        // Implementation...
    };

    // --- Mahjong ---
    // 規則在 utils/mahjongEngine.ts，玩家動作與代打在 hooks/useMahjongController.ts；這裡只管房間。

    /**
     * 一將打完後，房主用同一桌再開一將：還在房間的玩家留在原位，
     * 已經離開的人換成電腦；房間裡沒坐到位子的人優先補進空位。
     */
    const restartMahjongMatch = async () => {
        if (!user || !currentRoom || currentRoom.hostId !== user.id || !mahjongState) return;
        const isBot = (id: string) => id.startsWith('bot_');
        const roomHumans = (currentRoom.players || []).filter(p => !isBot(p.id));
        const old = mahjongState.players;
        const keep = old.map(p => (isBot(p.id) || roomHumans.some(h => h.id === p.id) ? p : null));
        const waiting = roomHumans.filter(h => !old.some(p => p.id === h.id));
        const usedNames = new Set(old.filter(p => isBot(p.id)).map(p => p.name));
        let botNo = 0;
        const newBotName = () => {
            do botNo++; while (usedNames.has(`電腦玩家 ${botNo}`));
            usedNames.add(`電腦玩家 ${botNo}`);
            return `電腦玩家 ${botNo}`;
        };
        const seats = keep.map((p, i) => {
            if (p && !isBot(p.id)) return { id: p.id, name: p.name };
            const human = waiting.shift();
            if (human) return { id: human.id, name: human.name };
            if (p) return { id: p.id, name: p.name };
            return { id: `bot_${Date.now()}_${i}`, name: newBotName() };
        });
        const gameId = `game_${currentRoom.id}_${Date.now()}`;
        await set(ref(db, `games/${gameId}`), toFirebaseValue(createMahjongGame(seats)));
        await update(ref(db, `rooms/${currentRoom.id}`), { status: 'playing', activeGameId: gameId });
        seats.forEach(s => {
            if (!isBot(s.id)) update(ref(db, `users/${s.id}`), { activeGameId: gameId });
        });
        setCurrentGameId(gameId);
    };

    /**
     * 離開麻將牌局。
     * 觀戰的人直接離開；還有其他真人坐在桌上時，自己的位子改由電腦托管、牌局繼續；
     * 只剩自己一個真人時，這一將結束、房間回到等待畫面。
     */
    const leaveMahjongMatch = async () => {
        if (!user || !currentRoom) return;
        const seated = !!mahjongState && mahjongState.players.some(p => p.id === user.id);
        const othersSeated = (currentRoom.players || []).some(p => p.id !== user.id && !!mahjongState?.players.some(s => s.id === p.id));
        if (seated && (!othersSeated || !currentGameId)) {
            await exitGame();
            return;
        }
        if (seated && currentGameId) {
            await commitMahjongAction(currentGameId, undefined, s => setAutoPlay(s, user.id, true) ?? s);
        }
        await update(ref(db, `users/${user.id}`), { activeGameId: null });
        // 先離開房間再清掉牌局，避免房間的監聽又把牌局接回來
        await leaveRoom();
        setCurrentGameId(null);
    };

    // Dark Chess Bot Logic
    useEffect(() => {
        if (!currentRoom || currentRoom.gameType !== 'chinese_dark_chess' || !gameState || !user || !currentGameId) return;
        if (gameState.gameStatus !== 'playing') return;

        const currentPlayerColor = gameState.currentPlayer; // 'red' or 'black'
        if (!currentPlayerColor) return;
        const currentPlayerId = currentPlayerColor === 'red' ? gameState.players.red?.id : gameState.players.black?.id;

        if (!currentPlayerId?.startsWith('bot_') || currentRoom.hostId !== user.id) return;

        const timer = setTimeout(async () => {
            // Re-check state is still valid
            if (!gameState || gameState.gameStatus !== 'playing' || !currentGameId) return;

            const board = [...gameState.board];
            const myPieces: { index: number, piece: Piece }[] = [];
            const unrevealed: number[] = [];

            board.forEach((p, i) => {
                if (p) {
                    if (!p.isFlipped) unrevealed.push(i);
                    else if (p.color === currentPlayerColor) myPieces.push({ index: i, piece: p });
                }
            });

            // --- Bot Flip (directly update Firebase) ---
            const botFlip = async (flipIndex: number) => {
                const newBoard = [...gameState.board];
                const piece = newBoard[flipIndex];
                if (!piece || piece.isFlipped) return;
                newBoard[flipIndex] = { ...piece, isFlipped: true };
                const nextPlayer = currentPlayerColor === 'red' ? 'black' : 'red';

                const finalUpdates: any = {
                    board: newBoard,
                    currentPlayer: nextPlayer,
                    turnStartTime: Date.now(),
                    lastMove: { from: flipIndex, to: flipIndex, type: 'flip' }
                };

                // Handle color assignment on first flip
                if (!gameState.isColorAssigned) {
                    finalUpdates.isColorAssigned = true;
                    if (piece.color !== currentPlayerColor) {
                        const redP = gameState.players.red;
                        const blackP = gameState.players.black;
                        finalUpdates.players = { red: blackP, black: redP };
                        finalUpdates.currentPlayer = currentPlayerColor;
                    }
                }

                await update(ref(db, `games/${currentGameId}`), finalUpdates);
            };

            // --- Bot Move/Capture (directly update Firebase) ---
            const botMove = async (from: number, to: number) => {
                const newBoard = [...gameState.board];
                const attacker = newBoard[from];
                const target = newBoard[to];
                if (!attacker) return;

                const currentCaptured = gameState.capturedPieces || { red: [], black: [] };
                const capturedPieces = {
                    red: Array.isArray(currentCaptured.red) ? [...currentCaptured.red] : Object.values(currentCaptured.red || {}),
                    black: Array.isArray(currentCaptured.black) ? [...currentCaptured.black] : Object.values(currentCaptured.black || {})
                };

                if (target) {
                    if (!canCapture(attacker, target, newBoard)) return;
                    if (currentPlayerColor === 'red') capturedPieces.red.push(target);
                    else capturedPieces.black.push(target);
                    newBoard[to] = { ...attacker, position: to };
                    newBoard[from] = null;
                } else {
                    if (!isValidMove(from, to)) return;
                    newBoard[to] = { ...attacker, position: to };
                    newBoard[from] = null;
                }

                const winner = checkWinner(newBoard);
                const nextPlayer = currentPlayerColor === 'red' ? 'black' : 'red';

                await update(ref(db, `games/${currentGameId}`), {
                    board: newBoard,
                    currentPlayer: winner ? null : nextPlayer,
                    gameStatus: winner ? 'ended' : 'playing',
                    winner: winner || null,
                    turnStartTime: Date.now(),
                    lastMove: { from, to, type: target ? 'capture' : 'move' },
                    capturedPieces
                });
            };

            // --- Bot Decision Logic ---

            // 1. Try to capture
            let possibleCaptures: { from: number, to: number }[] = [];
            for (const { index, piece } of myPieces) {
                for (let to = 0; to < board.length; to++) {
                    const target = board[to];
                    if (target && target.isFlipped && target.color !== currentPlayerColor) {
                        if (canCapture(piece, target, board)) {
                            possibleCaptures.push({ from: index, to });
                        }
                    }
                }
            }
            if (possibleCaptures.length > 0) {
                const move = possibleCaptures[Math.floor(Math.random() * possibleCaptures.length)];
                await botMove(move.from, move.to);
                return;
            }

            // 2. Flip or Move
            const shouldFlip = unrevealed.length > 0 && (Math.random() < 0.6 || myPieces.length === 0);
            if (shouldFlip) {
                const flipIndex = unrevealed[Math.floor(Math.random() * unrevealed.length)];
                await botFlip(flipIndex);
                return;
            }

            // 3. Random move
            let possibleMoves: { from: number, to: number }[] = [];
            for (const { index } of myPieces) {
                for (let to = 0; to < board.length; to++) {
                    if (!board[to] && isValidMove(index, to)) {
                        possibleMoves.push({ from: index, to });
                    }
                }
            }
            if (possibleMoves.length > 0) {
                const move = possibleMoves[Math.floor(Math.random() * possibleMoves.length)];
                await botMove(move.from, move.to);
                return;
            }

            // 4. Fallback: flip if stuck
            if (unrevealed.length > 0) {
                const flipIndex = unrevealed[Math.floor(Math.random() * unrevealed.length)];
                await botFlip(flipIndex);
            }
        }, 1200);

        return () => clearTimeout(timer);
    }, [gameState?.currentPlayer, gameState?.gameStatus, currentRoom?.gameType, user?.id, currentGameId]);

    // --- Big Two Actions ---

    const playBigTwoCards = async (cardIds: string[]) => {
        if (!bigTwoState || !currentGameId || !user) return;
        if (bigTwoState.currentTurn !== user.id) return;

        const playerIndex = bigTwoState.players.findIndex(p => p.id === user.id);
        if (playerIndex === -1) return;
        const player = bigTwoState.players[playerIndex];

        const selectedCards = (player.hand || []).filter(c => cardIds.includes(c.id));
        if (selectedCards.length === 0) return;

        const isNewRound = bigTwoState.consecutivePasses >= (bigTwoState.players.filter(p => (p.hand?.length || 0) > 0).length - 1) || !bigTwoState.lastPlay;
        const isFirstPlay = !bigTwoState.lastPlay && bigTwoState.roundStarter === bigTwoState.turnOrder[0];

        const validation = isValidPlay(selectedCards, bigTwoState.lastPlay, isNewRound, isFirstPlay);
        if (!validation.valid || !validation.handType) {
            alert(validation.error || '不合法的出牌');
            return;
        }

        // Remove cards from hand
        const newHand = (player.hand || []).filter(c => !cardIds.includes(c.id));
        const newPlayers = [...bigTwoState.players];
        newPlayers[playerIndex] = {
            ...player,
            hand: newHand,
            cardCount: newHand.length
        };

        const newPlay: BigTwoPlay = {
            cards: selectedCards,
            handType: validation.handType,
            playerId: user.id
        };

        // Check win condition
        if (newHand.length === 0) {
            await update(ref(db, `games/${currentGameId}`), {
                players: newPlayers,
                lastPlay: newPlay,
                lastPlayerId: user.id,
                centerCards: selectedCards,
                consecutivePasses: 0,
                gameStatus: 'ended',
                winner: user.id
            });
            await update(ref(db, `rooms/${currentRoom?.id}`), { status: 'ended' });
            return;
        }

        // Next turn
        const currentTurnIdx = bigTwoState.turnOrder.indexOf(user.id);
        let nextTurnIdx = (currentTurnIdx + 1) % bigTwoState.turnOrder.length;
        // Skip players with no cards
        while (newPlayers.find(p => p.id === bigTwoState.turnOrder[nextTurnIdx])?.hand?.length === 0) {
            nextTurnIdx = (nextTurnIdx + 1) % bigTwoState.turnOrder.length;
        }

        await update(ref(db, `games/${currentGameId}`), {
            players: newPlayers,
            currentTurn: bigTwoState.turnOrder[nextTurnIdx],
            lastPlay: newPlay,
            lastPlayerId: user.id,
            centerCards: selectedCards,
            consecutivePasses: 0,
            roundStarter: user.id
        });
    };

    const passBigTwoTurn = async () => {
        if (!bigTwoState || !currentGameId || !user) return;
        if (bigTwoState.currentTurn !== user.id) return;

        const newPasses = (bigTwoState.consecutivePasses || 0) + 1;
        const activePlayers = bigTwoState.players.filter(p => (p.hand?.length || 0) > 0);

        const currentTurnIdx = bigTwoState.turnOrder.indexOf(user.id);
        let nextTurnIdx = (currentTurnIdx + 1) % bigTwoState.turnOrder.length;
        while (bigTwoState.players.find(p => p.id === bigTwoState.turnOrder[nextTurnIdx])?.hand?.length === 0) {
            nextTurnIdx = (nextTurnIdx + 1) % bigTwoState.turnOrder.length;
        }

        // If everyone else passed, round resets
        if (newPasses >= activePlayers.length - 1) {
            await update(ref(db, `games/${currentGameId}`), {
                currentTurn: bigTwoState.lastPlayerId || bigTwoState.turnOrder[nextTurnIdx],
                consecutivePasses: 0,
                lastPlay: null,
                centerCards: null,
                roundStarter: bigTwoState.lastPlayerId || bigTwoState.turnOrder[nextTurnIdx]
            });
        } else {
            await update(ref(db, `games/${currentGameId}`), {
                currentTurn: bigTwoState.turnOrder[nextTurnIdx],
                consecutivePasses: newPasses
            });
        }
    };

    // Big Two Bot Logic
    const bigTwoBotInProgress = useRef(false);
    useEffect(() => {
        if (!bigTwoState || !currentRoom || currentRoom.gameType !== 'big_two') return;
        if (bigTwoState.gameStatus !== 'playing') return;

        const currentPlayerId = bigTwoState.currentTurn;
        if (!currentPlayerId?.startsWith('bot_') || currentRoom.hostId !== user?.id) return;
        if (bigTwoBotInProgress.current) return;

        const playerIndex = bigTwoState.players.findIndex(p => p.id === currentPlayerId);
        if (playerIndex === -1) return;
        const botPlayer = bigTwoState.players[playerIndex];
        if ((botPlayer.hand?.length || 0) === 0) return;

        bigTwoBotInProgress.current = true;

        const timer = setTimeout(async () => {
            try {
                if (!bigTwoState || !currentGameId) return;

                const activePlayers = bigTwoState.players.filter(p => (p.hand?.length || 0) > 0);
                const isNewRound = (bigTwoState.consecutivePasses || 0) >= (activePlayers.length - 1) || !bigTwoState.lastPlay;
                const isFirstPlay = !bigTwoState.lastPlay && bigTwoState.roundStarter === bigTwoState.turnOrder[0];

                const selectedCards = botSelectCards(
                    botPlayer.hand || [],
                    bigTwoState.lastPlay || undefined,
                    isNewRound,
                    isFirstPlay
                );

                if (selectedCards) {
                    // Bot plays
                    const handType = detectHandType(selectedCards);
                    if (!handType) { bigTwoBotInProgress.current = false; return; }

                    const newHand = (botPlayer.hand || []).filter(c => !selectedCards.some(s => s.id === c.id));
                    const newPlayers = [...bigTwoState.players];
                    newPlayers[playerIndex] = { ...botPlayer, hand: newHand, cardCount: newHand.length };

                    const newPlay: BigTwoPlay = { cards: selectedCards, handType, playerId: currentPlayerId };

                    if (newHand.length === 0) {
                        await update(ref(db, `games/${currentGameId}`), {
                            players: newPlayers, lastPlay: newPlay, lastPlayerId: currentPlayerId,
                            centerCards: selectedCards, consecutivePasses: 0,
                            gameStatus: 'ended', winner: currentPlayerId
                        });
                        await update(ref(db, `rooms/${currentRoom?.id}`), { status: 'ended' });
                    } else {
                        const cIdx = bigTwoState.turnOrder.indexOf(currentPlayerId);
                        let nIdx = (cIdx + 1) % bigTwoState.turnOrder.length;
                        while (newPlayers.find(p => p.id === bigTwoState.turnOrder[nIdx])?.hand?.length === 0) {
                            nIdx = (nIdx + 1) % bigTwoState.turnOrder.length;
                        }
                        await update(ref(db, `games/${currentGameId}`), {
                            players: newPlayers, currentTurn: bigTwoState.turnOrder[nIdx],
                            lastPlay: newPlay, lastPlayerId: currentPlayerId,
                            centerCards: selectedCards, consecutivePasses: 0,
                            roundStarter: currentPlayerId
                        });
                    }
                } else {
                    // Bot passes
                    const newPasses = (bigTwoState.consecutivePasses || 0) + 1;
                    const cIdx = bigTwoState.turnOrder.indexOf(currentPlayerId);
                    let nIdx = (cIdx + 1) % bigTwoState.turnOrder.length;
                    while (bigTwoState.players.find(p => p.id === bigTwoState.turnOrder[nIdx])?.hand?.length === 0) {
                        nIdx = (nIdx + 1) % bigTwoState.turnOrder.length;
                    }

                    if (newPasses >= activePlayers.length - 1) {
                        await update(ref(db, `games/${currentGameId}`), {
                            currentTurn: bigTwoState.lastPlayerId || bigTwoState.turnOrder[nIdx],
                            consecutivePasses: 0, lastPlay: null, centerCards: null,
                            roundStarter: bigTwoState.lastPlayerId || bigTwoState.turnOrder[nIdx]
                        });
                    } else {
                        await update(ref(db, `games/${currentGameId}`), {
                            currentTurn: bigTwoState.turnOrder[nIdx],
                            consecutivePasses: newPasses
                        });
                    }
                }
            } finally {
                bigTwoBotInProgress.current = false;
            }
        }, 1200);

        return () => { clearTimeout(timer); bigTwoBotInProgress.current = false; };
    }, [bigTwoState?.currentTurn, bigTwoState?.gameStatus, currentRoom?.gameType, user?.id, currentGameId]);


    return {
        user,
        leaderboard,
        messages,
        gameState,
        mahjongState,
        bigTwoState,
        isAdmin,
        rooms,
        currentRoom,
        isInLobby,
        createRoom,
        joinRoom,
        leaveRoom,
        kickPlayer,
        startGame,
        sendMessage,
        handleMove,
        handleFlip,
        surrender,
        requestRematch,
        exitGame,
        joinSpectate: joinSpectateRoom, // Alias adapted
        clearChat,
        clearGames,
        clearUsers,
        clearStats,
        currentGameId,
        restartMahjongMatch,
        leaveMahjongMatch,
        toggleReady,
        playBigTwoCards,
        passBigTwoTurn
    };
};
