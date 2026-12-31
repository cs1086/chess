import { get, increment, push, ref, runTransaction, serverTimestamp, set, update, type Database } from 'firebase/database';
import type { GameType, Member, Room } from '../types';
import { hasOptions, resolveOptions, tableSizeOf } from '../games/options';
import { boardModuleFor } from '../games/registry';
import { GAME_CONFIGS } from '../utils/gameConfig';
import { toFirebaseValue } from '../utils/firebaseValue';
import { confirmBoardResult } from './board';
import { denied } from './accounts';
import { collections, composeRooms, leavePatch, overflow, readyMark } from './roomLifecycle';
import { sweepRoom, type UserMap } from './roomPresence';

const write = (db: Database, patch: Record<string, unknown>) => update(ref(db, 'v2'), patch);
const membership = (role: Member['role']) => ({ role, at: serverTimestamp() });

function settings(gameType: GameType, fillWithBots: boolean, values?: Room['options']) {
    const options = hasOptions(gameType) ? resolveOptions(gameType, values, fillWithBots) : undefined;
    const size = tableSizeOf(gameType, options);
    const { minPlayers, maxPlayers } = GAME_CONFIGS[gameType];
    return {
        fillWithBots, minPlayers: size ?? minPlayers, maxPlayers: size ?? maxPlayers,
        ...(options ? { options } : {}),
    };
}

export async function createRoom(db: Database, hostId: string, gameType: GameType, password = '',
    allowSpectators = false, fillWithBots = false, options?: Room['options']) {
    const r = push(ref(db, 'v2/rooms')).key!;
    await write(db, {
        ['rooms/' + r]: {
            hostId, gameType, allowSpectators, locked: !!password, rev: 0, createdAt: serverTimestamp(),
            ...settings(gameType, fillWithBots, options),
        },
        ['members/' + r + '/' + hostId]: membership('player'),
        ...(password ? { ['secrets/' + r]: password } : {}),
    });
    return r;
}

export function changeSettings(db: Database, room: Room, change: { options?: Room['options']; fillWithBots?: boolean }) {
    const next = settings(room.gameType, change.fillWithBots ?? room.fillWithBots, { ...room.options, ...change.options });
    if (room.players.length > next.maxPlayers) throw new Error('房間裡的人比新的桌子多，不能改人數');
    return update(ref(db, 'v2/rooms/' + room.id), { ...next, rev: room.rev + 1 });
}

export function toggleReady(db: Database, room: Room, me: string) {
    return set(ref(db, 'v2/members/' + room.id + '/' + me + '/ready'),
        room.members[me].ready === readyMark(room) ? null : readyMark(room));
}

export function kickPlayer(db: Database, room: Room, id: string) {
    return write(db, {
        ['members/' + room.id + '/' + id]: null,
        ['rooms/' + room.id + '/kicked/' + id]: serverTimestamp(),
    });
}

export function sendMessage(db: Database, room: Room, from: string, content: string) {
    return push(ref(db, 'v2/chat/' + room.id), { from, content: content.trim(), timestamp: serverTimestamp() });
}

async function readRoom(db: Database, r: string, withPresence = false) {
    const [data, members, users] = await Promise.all([
        get(ref(db, 'v2/rooms/' + r)), get(ref(db, 'v2/members/' + r)),
        withPresence ? get(ref(db, 'v2/users')) : undefined,
    ]);
    return composeRooms({ [r]: data.val() }, { [r]: members.val() }, users?.val() ?? {})[0];
}

export async function leaveRoom(db: Database, room: Room, me: string, missed: () => void) {
    await confirmBoardResult(db, room, me, missed);
    for (let attempt = 0; ; attempt++) {
        try { await write(db, leavePatch(room, me)); return; }
        catch (error) {
            if (!denied(error) || attempt >= 4) throw error;
            // 有大廳訂閱時 get 會讀快取。等入座或離房的通知抵達，再重選房主或關房。
            await new Promise(resolve => setTimeout(resolve, 60 * (attempt + 1)));
            const current = await readRoom(db, room.id, true);
            if (!current || !Object.hasOwn(current.members, me)) return;
            if (current.activeGameId !== room.activeGameId) await confirmBoardResult(db, current, me, missed);
            room = current;
        }
    }
}

const seatProblem = (started: boolean, watching = false) =>
    (started ? '牌局已開始' : '房間已滿') + (watching ? '，已改為觀戰' : '');

// 尚未加入就遇到滿座或開局。另一個分頁若已入座，保留它的位子。
async function watchInstead(db: Database, key: string, started: boolean) {
    const result = await runTransaction(ref(db, 'v2/members/' + key),
        entry => entry ? undefined : membership('watch'), { applyLocally: false });
    if (result.committed) return seatProblem(started, true);
}

export async function resolveOverflow(db: Database, room: Room, me: string) {
    const current = await readRoom(db, room.id);
    if (!current || !overflow(current, me) || current.members[me].at !== room.members[me]?.at) {
        throw new Error('座位已變更');
    }
    // 排隊中的自動轉觀戰或離房不能改到重新入座的那一筆，也不能把已離開的人加回來。
    const target = ref(db, 'v2/members/' + room.id + '/' + me);
    const result = await runTransaction(target, (entry: Member | null) => {
        if (!entry) return null; // 快取可能為空，交給伺服器核對。
        if (entry.role !== 'player' || entry.at !== current.members[me].at) return;
        return current.allowSpectators ? membership('watch') : null;
    }, { applyLocally: false });
    if (!result.committed) throw new Error('座位已變更');
    return seatProblem(current.status !== 'waiting', current.allowSpectators);
}

const lastKnocks = new WeakMap<Database, Map<string, number>>();
const tooFast = '請稍後再試，兩次輸入密碼需間隔 2 秒';

export async function joinRoom(db: Database, room: Room, me: string, guess = '', watch = false) {
    const previous = room.members[me]?.role;
    if (previous === 'player') return;
    const started = room.status !== 'waiting';
    const watching = watch || started || room.players.length >= room.maxPlayers;
    if (watching && !room.allowSpectators) return watch ? '這個房間不開放觀戰' : seatProblem(started);
    if (watching && previous === 'watch') return watch ? undefined : seatProblem(started);
    const key = room.id + '/' + me;
    const locked = room.locked && !previous;
    if (locked) {
        if (!guess || guess.length > 64) return '密碼錯誤';
        const attempts = lastKnocks.get(db) ?? new Map<string, number>();
        lastKnocks.set(db, attempts);
        const now = performance.now();
        if (now - (attempts.get(key) ?? -Infinity) < 2000) return tooFast;
        attempts.set(key, now);
        try {
            await set(ref(db, 'v2/knocks/' + key), { guess, at: serverTimestamp() });
        } catch (error) {
            if (denied(error)) return tooFast;
            throw error;
        }
    }
    try {
        if (!watch && watching) return await watchInstead(db, key, started);
        await set(ref(db, 'v2/members/' + key), membership(watching ? 'watch' : 'player'));
    } catch (error) {
        if (!denied(error)) throw error;
        // 入座時剛好開局。已在觀戰的玩家保留原身分，不重新排隊。
        const match = await get(ref(db, 'v2/rooms/' + room.id + '/match'));
        if (!watching && match.exists()) {
            if (previous || !room.allowSpectators) return seatProblem(true);
            try { return await watchInstead(db, key, true); }
            catch (retry) { if (!denied(retry)) throw retry; }
        }
        return locked ? '密碼錯誤' : '房間已變更，請重新加入';
    }
}

function clearRound(gameId: string) {
    return { ['games/' + gameId]: null, ['voice/' + gameId]: null };
}

export async function returnToWaiting(db: Database, room: Room, me: string, missed: () => void) {
    await confirmBoardResult(db, room, me, missed);
    const id = room.activeGameId!;
    const game = id.split('/')[1];
    try {
        await write(db, {
            ['rooms/' + room.id + '/match']: null,
            ['rooms/' + room.id + '/closed']: game,
            ...clearRound(id),
        });
    } catch (error) {
        if (!denied(error)) throw error;
        // 同桌的人可能已先回房或換局，舊局已清除便不必重送。
        const current = await get(ref(db, 'v2/rooms/' + room.id));
        if (current.child('match/gameId').val() === game) throw error;
    }
}

export async function startMatch(db: Database, room: Room, initial: object, missed: () => void) {
    await confirmBoardResult(db, room, room.hostId, missed);
    const r = room.id;
    // 載入遊戲模組期間可能有成員改變準備狀態或房主改設定。
    const current = await readRoom(db, r);
    if (!current || current.hostId !== room.hostId || current.rev !== room.rev || current.closed !== room.closed
        || current.activeGameId !== room.activeGameId || current.players.length !== room.players.length
        || current.players.some((p, i) => room.players[i].id !== p.id
            || (!current.activeGameId && p.id !== room.hostId && !p.isReady))) {
        throw new Error('房間成員或設定已變更');
    }
    const gameId = push(ref(db, 'v2/games/' + r)).key!;
    const seats = Object.fromEntries(room.players.map(p => [p.id, true]));
    const old = room.activeGameId;
    const game = toFirebaseValue(initial);
    if (room.gameType === 'werewolf' && 'state' in game && game.state && typeof game.state === 'object') {
        Object.assign(game.state, { turnStartedAt: serverTimestamp() });
    } else if (!boardModuleFor(room.gameType)) {
        Object.assign(game, { turnStartedAt: serverTimestamp() });
    }
    await write(db, {
        ['games/' + r + '/' + gameId]: game,
        ['rooms/' + r + '/match']: { gameId, seats, ...(old ? { prev: old.split('/')[1] } : {}) },
        ...(old ? clearRound(old) : {}),
    });
    return r + '/' + gameId;
}

export async function cleanRoom(db: Database, room: Room, users: UserMap, now: number, me: string, missingSince?: number) {
    const patch = sweepRoom(room, users, now, me, missingSince);
    if (!patch) return;
    try { await write(db, patch); }
    catch (error) {
        // 其他人先完成清理、有人重連或房主已交棒，等下次用新名單再判斷。
        if (!denied(error)) throw error;
    }
}

export function clearGames(db: Database) {
    return write(db, { ...Object.fromEntries(collections.map(key => [key, null])), clearRev: increment(1) });
}
