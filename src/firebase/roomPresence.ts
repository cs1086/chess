import type { Room, UserProfile } from '../types';
import { removeRoom, sortedMembers } from './roomLifecycle';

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

// 扣除時鐘誤差。即使同時發現缺席，也依入座順序錯開接手時間。
const MARGIN = 1500;
export const TAKEOVER_STEP = 4000;

export function sweepRoom(room: Room, users: UserMap, now: number, me: string, missingSince = now) {
    const members = sortedMembers(room.members);
    // 房間與名單分開訂閱。剛建立的房間可能還沒有收到第一份名單。
    if (!members.length && now - room.createdAt < MEMBER_AWAY_MS + MARGIN) return;
    const expired = members.filter(([id, member]) => {
        const limit = room.activeGameId && member.role === 'player' ? ROOM_ABANDONED_MS : MEMBER_AWAY_MS;
        return memberAwayFor(room, users, id, now) >= limit + MARGIN;
    }).map(([id]) => id);
    // 整理只在連線時執行。自己的離線資料還沒更新時，不能誤用本人離房或房主關房的權限。
    if (expired.includes(me)) return;
    if (expired.length === members.length) return removeRoom(room.id, expired);

    const changes: Record<string, string | null> = {};
    for (const id of expired) changes['members/' + room.id + '/' + id] = null;
    const rank = room.players.filter(p => users[p.id]?.isOnline && p.id !== room.hostId)
        .findIndex(p => p.id === me);
    const hasHost = room.members[room.hostId]?.role === 'player';
    const elapsed = hasHost ? memberAwayFor(room, users, room.hostId, now) - HOST_AWAY_MS - MARGIN : now - missingSince;
    if (rank >= 0 && elapsed >= rank * TAKEOVER_STEP) {
        changes['rooms/' + room.id + '/hostId'] = me;
    }
    return Object.keys(changes).length ? changes : undefined;
}
