import type { Member, Room, UserProfile } from '../types';
import { GAME_CONFIGS } from '../utils/gameConfig';
import { zeroStats } from './accounts';

export type RoomData = Omit<Room, 'id' | 'players' | 'spectators' | 'members' | 'name' | 'status' | 'activeGameId'> & {
    match?: { gameId: string; seats: Record<string, true>; ended?: string; prev?: string };
};
type ProfileData = Omit<UserProfile, 'id' | 'name'>;
export type Users = Record<string, ProfileData>;
export type Members = Record<string, Record<string, Member>>;

export const readyMark = (room: Pick<Room, 'rev' | 'closed'>) => room.rev + ':' + (room.closed ?? '');

export function sortedMembers(members: Room['members']) {
    // 固定用字碼比較，避免不同裝置的語系改變同一毫秒入座的順位。
    return Object.entries(members).filter(([, m]) => m)
        .sort(([a, x], [b, y]) => x.at - y.at || (a < b ? -1 : a > b ? 1 : 0));
}

export function composeRooms(data: Record<string, RoomData>, lists: Members, users: Users): Room[] {
    const rooms: Room[] = [];
    for (const [id, entry] of Object.entries(data)) {
        if (!entry || !Object.hasOwn(GAME_CONFIGS, entry.gameType) || !entry.hostId) continue;
        const { match, ...room } = entry;
        const members = lists[id] ?? {};
        const players: UserProfile[] = [], spectators: UserProfile[] = [];
        for (const [key, member] of sortedMembers(members)) {
            const profile = Object.hasOwn(users, key) ? users[key] : null;
            const player = {
                ...(profile || { ...zeroStats, isOnline: false, lastOnline: 0 }),
                id: key, name: key, isReady: !match && member.ready === readyMark(room),
            };
            if (member.role === 'watch') spectators.push(player);
            else if (match ? match.seats[key] === true : players.length < room.maxPlayers) players.push(player);
        }
        rooms.push({
            ...room, id, members, players, spectators, name: room.hostId + ' 的房間',
            status: !match ? 'waiting' : match.ended === match.gameId ? 'ended' : 'playing',
            activeGameId: match ? id + '/' + match.gameId : undefined,
        });
    }
    return rooms;
}

export function findRoom(rooms: Room[], userId: string) {
    return rooms.find(r => r.players.some(p => p.id === userId))
        ?? rooms.find(r => r.spectators.some(p => p.id === userId))
        ?? null;
}

export function overflow(room: Room, id: string) {
    return room.members[id]?.role === 'player' && !room.players.some(p => p.id === id);
}

export function removalNotice(before: Room, after: Room | undefined, id: string) {
    if (!after) return '房間已經關閉';
    return (after.kicked?.[id] ?? 0) > before.members[id].at ? '你已被房主請出房間' : '你離線太久，已被移出房間';
}

export const collections = ['rooms', 'members', 'games', 'chat', 'secrets', 'knocks', 'voice', 'results'];
export function removeRoom(id: string, individual?: string[]): Record<string, null> {
    const patch = Object.fromEntries(collections.map(key => [key + '/' + id, null]));
    if (individual) {
        delete patch['members/' + id];
        for (const key of individual) patch['members/' + id + '/' + key] = null;
    }
    return patch;
}

export function leavePatch(room: Room, id: string): Record<string, string | null> {
    const others = sortedMembers(room.members).filter(([key]) => key !== id);
    const change: Record<string, string | null> = { ['members/' + room.id + '/' + id]: null };
    if (room.hostId === id && room.members[id]?.role === 'player') {
        const next = room.players.find(p => p.id !== id && p.isOnline)
            ?? room.players.find(p => p.id !== id);
        if (!next) return removeRoom(room.id);
        change['rooms/' + room.id + '/hostId'] = next.id;
    } else if (!others.length) return removeRoom(room.id, [id]);
    return change;
}

type Seat = Pick<UserProfile, 'id' | 'name'>;

/** 再開一場時保留原座次，以電腦補齊離開者的位置。 */
export function rematchSeats(room: Room, old: Seat[]): Seat[] {
    const waiting = room.players.filter(p => !old.some(s => s.id === p.id));
    const usedNames = new Set(old.map(p => p.name));
    let botNo = 0;
    return old.map((p, i) => {
        if (room.players.some(h => h.id === p.id)) return { id: p.id, name: p.name };
        const human = waiting.shift();
        if (human) return { id: human.id, name: human.name };
        if (p.id.startsWith('bot_')) return { id: p.id, name: p.name };
        do botNo++; while (usedNames.has(`電腦玩家 ${botNo}`));
        return { id: `bot_${Date.now()}_${i}`, name: `電腦玩家 ${botNo}` };
    });
}
