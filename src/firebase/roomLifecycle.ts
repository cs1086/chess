import type { Room, UserProfile } from '../types';

const toUserList = (v: unknown): UserProfile[] =>
    (Array.isArray(v) ? v.filter(Boolean) : v && typeof v === 'object' ? Object.values(v) : []) as UserProfile[];

/** Firebase 會省略空陣列、把部分陣列存成物件。 */
export function normalizeRoom(room: Room): Room {
    return { ...room, players: toUserList(room.players), spectators: toUserList(room.spectators) };
}

/** 不把登入工作階段和上一盤的 ID 複製到房間裡。 */
export function roomMember(user: UserProfile): UserProfile {
    const member = { ...user, isReady: false };
    delete member.sessionId;
    delete member.activeGameId;
    return member;
}

export function findRoom(rooms: Room[], userId: string) {
    // 舊版可能同時留有觀戰和玩家記錄，優先接回自己有座位的對局。
    return rooms.find(r => r.players.some(p => p.id === userId))
        ?? rooms.find(r => r.spectators.some(p => p.id === userId))
        ?? null;
}

/** 房間標題若是預設的房主名稱，交棒時一併更新，保留自訂名稱。 */
export function hostChange(room: Room, hostId: string) {
    const previous = room.players.find(p => p.id === room.hostId);
    const next = room.players.find(p => p.id === hostId);
    if (previous && next && room.name === `${previous.name} 的房間`) {
        return { hostId, name: `${next.name} 的房間` };
    }
    return { hostId };
}

/** 一次交易決定要入座還是觀戰。若房主剛好開局，就不能把晚到的人加入玩家名單。 */
export function enterRoom(room: Room, user: UserProfile, password?: string, watchOnly = false): Room | string {
    const watching = room.spectators.some(p => p.id === user.id);
    if (room.players.some(p => p.id === user.id)) return room;
    if (room.password && room.password !== password && !watching) return '密碼錯誤';
    const watch = watchOnly || room.status !== 'waiting' || room.players.length >= room.maxPlayers;
    if (watch && !room.allowSpectators) {
        return room.status === 'waiting' && !watchOnly ? '房間已滿' : '這個房間不開放觀戰';
    }
    if (watch && watching) return '目前沒有空位';
    const kicked = { ...room.kicked };
    delete kicked[user.id];
    const member = roomMember(user);
    if (watch) return { ...room, kicked, spectators: [...room.spectators, member] };
    return {
        ...room, kicked,
        players: [...room.players, member],
        spectators: room.spectators.filter(s => s.id !== user.id),
    };
}

/** 限定離開自己看到的那一盤。觀戰者可跨局離開，永遠不能影響座位。 */
export function leaveMember(room: Room, seen: Room, userId: string): Room | null | undefined {
    const seated = room.players.some(p => p.id === userId);
    if (seated && (room.activeGameId !== seen.activeGameId || !seen.players.some(p => p.id === userId))) return;
    const players = room.players.filter(p => p.id !== userId);
    const spectators = room.spectators.filter(p => p.id !== userId);
    if (!players.length) return null;
    return { ...room, players, spectators, ...hostChange(room, room.hostId === userId ? players[0].id : room.hostId) };
}

export function sameSettings(room: Room, seen: Room) {
    if (room.fillWithBots !== seen.fillWithBots || room.minPlayers !== seen.minPlayers || room.maxPlayers !== seen.maxPlayers) return false;
    const keys = new Set([...Object.keys(room.options ?? {}), ...Object.keys(seen.options ?? {})]);
    for (const key of keys) if (room.options?.[key] !== seen.options?.[key]) return false;
    return true;
}

/** 固定人數切回彈性桌時，還原此遊戲的上下限。規則變更後所有成員須重新確認。 */
export function changeSettings(room: Room, options: Room['options'], fillWithBots: boolean, size: number | null,
    defaults: Pick<Room, 'minPlayers' | 'maxPlayers'>): Room | undefined {
    const next = {
        ...room, fillWithBots,
        minPlayers: size ?? defaults.minPlayers,
        maxPlayers: size ?? defaults.maxPlayers,
        ...(options ? { options } : {}),
    };
    if (room.players.length > next.maxPlayers) return;
    if (!sameSettings(next, room)) next.players = room.players.map(p => ({ ...p, isReady: false }));
    return next;
}

/** 完成開局前再確認一次玩家、準備狀態、房主及設定；觀戰或聊天不會中斷開局。 */
export function publishGame(room: Room, seen: Room, hostId: string, gameId: string): Room | undefined {
    if (room.hostId !== hostId || room.gameType !== seen.gameType || room.activeGameId !== seen.activeGameId) return;
    if ((room.status === 'waiting') !== (seen.status === 'waiting')) return;
    if (room.players.length !== seen.players.length || room.players.some((p, i) => p.id !== seen.players[i].id)) return;
    if (room.status === 'waiting' && room.players.some(p => p.id !== hostId && !p.isReady)) return;
    if (!sameSettings(room, seen)) return;
    return { ...room, status: 'playing', activeGameId: gameId };
}

export function returnToWaiting(room: Room, seen: Room, userId: string): Room | undefined {
    if (room.activeGameId !== seen.activeGameId || !room.players.some(p => p.id === userId)) return;
    const next: Room = { ...room, status: 'waiting', players: room.players.map(p => ({ ...p, isReady: false })) };
    delete next.activeGameId;
    return next;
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
