import type { Room, UserProfile } from '../types';
import { hostChange } from './roomLifecycle';

/** 房主離線超過這麼久，房主交給房間裡還在線上的玩家（電腦玩家由房主的瀏覽器代打，不能停） */
export const HOST_AWAY_MS = 20_000;
/** 觀戰者、還沒開局的玩家離線超過這麼久，移出房間 */
export const MEMBER_AWAY_MS = 60_000;
/** 遊戲中的房間，真人玩家全部離線超過這麼久，大廳就不再顯示 */
export const LOBBY_HIDE_MS = 60_000;
/** 遊戲中的房間，真人玩家全部離線超過這麼久，房間和牌局一起刪掉 */
export const ROOM_ABANDONED_MS = 10 * 60_000;
/** 大老二玩家離線超過這麼久，由電腦代打（回來就自動交還） */
export const BIG_TWO_AWAY_MS = 20_000;

export const isBotId = (id: string) => id.startsWith('bot_');

export type UserMap = Record<string, Pick<UserProfile, 'isOnline' | 'lastOnline'> | undefined>;

/** 這個人已經離線多久（毫秒）；在線上是 0，查不到帳號資料當成很久 */
export function awayFor(users: UserMap, id: string, now: number): number {
    const u = users[id];
    if (!u) return Infinity;
    if (u.isOnline === true) return 0;
    return Math.max(0, now - (Number(u.lastOnline) || 0));
}

function memberAwayFor(room: Room, users: UserMap, id: string, now: number) {
    const age = Math.max(0, now - (Number(room.createdAt) || 0));
    return Math.min(awayFor(users, id, now), age);
}

/** 房間裡的真人玩家全部離線多久了（有人在線就是 0） */
export function playersAwayFor(room: Room, users: UserMap, now: number): number {
    const humans = room.players.filter(p => !isBotId(p.id));
    if (humans.length === 0) return Infinity;
    // 人名單與帳號來自不同訂閱，短暫缺少帳號時不能讓新房間立刻逾時。
    return Math.min(...humans.map(p => memberAwayFor(room, users, p.id, now)));
}

/**
 * 整理一個房間：回傳 undefined 表示不用改、null 表示刪掉房間、其他是改好的房間。
 * 純函式，transaction 裡用資料庫最新的房間再算一次。
 */
export function sweepRoom(room: Room, users: UserMap, now: number): Room | null | undefined {
    const away = (id: string) => memberAwayFor(room, users, id, now);
    let changed = false;

    const spectators = room.spectators.filter(s => away(s.id) < MEMBER_AWAY_MS);
    if (spectators.length !== room.spectators.length) changed = true;

    let players = room.players;
    if (room.status === 'waiting') {
        players = room.players.filter(p => isBotId(p.id) || away(p.id) < MEMBER_AWAY_MS);
        if (players.length !== room.players.length) changed = true;
        if (!players.some(p => !isBotId(p.id))) return null; // 等開局的房間沒有人了
    } else if (playersAwayFor(room, users, now) >= ROOM_ABANDONED_MS) {
        return null; // 開局了但玩家早就全部離開：沒有人能讓牌局繼續
    }

    let hostId = room.hostId;
    const hasHost = players.some(p => p.id === hostId);
    if (!hasHost || away(hostId) >= HOST_AWAY_MS) {
        const next = players.find(p => !isBotId(p.id) && away(p.id) === 0)
            ?? (!hasHost ? players.find(p => !isBotId(p.id)) : undefined);
        if (next && next.id !== hostId) {
            hostId = next.id;
            changed = true;
        }
    }

    return changed ? { ...room, players, spectators, ...hostChange(room, hostId) } : undefined;
}
