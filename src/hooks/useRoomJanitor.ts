import { useEffect, useRef } from 'react';
import { ref, remove, runTransaction } from 'firebase/database';
import { db } from '../firebase/config';
import type { Room, UserProfile } from '../types';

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

const SWEEP_MS = 10_000;
/** 剛連上（或斷線重連）時，別人的線上狀態可能還是舊的：先等一下再整理 */
const SETTLE_MS = 10_000;

export const isBotId = (id: string) => id.startsWith('bot_');

export type UserMap = Record<string, Pick<UserProfile, 'isOnline' | 'lastOnline'> | undefined>;

/** 這個人已經離線多久（毫秒）；在線上是 0，查不到帳號資料當成很久 */
export function awayFor(users: UserMap, id: string, now: number): number {
    const u = users[id];
    if (!u) return Infinity;
    if (u.isOnline === true) return 0;
    return Math.max(0, now - (Number(u.lastOnline) || 0));
}

/** 房間裡的真人玩家全部離線多久了（有人在線就是 0） */
export function playersAwayFor(room: Room, users: UserMap, now: number): number {
    const humans = room.players.filter(p => !isBotId(p.id));
    if (humans.length === 0) return Infinity;
    return Math.min(...humans.map(p => awayFor(users, p.id, now)));
}

/**
 * 整理一個房間：回傳 undefined 表示不用改、null 表示刪掉房間、其他是改好的房間。
 * 純函式，transaction 裡用資料庫最新的房間再算一次。
 */
export function sweepRoom(room: Room, users: UserMap, now: number): Room | null | undefined {
    const away = (id: string) => awayFor(users, id, now);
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
    if (!players.some(p => p.id === hostId) || away(hostId) >= HOST_AWAY_MS) {
        const next = players.find(p => !isBotId(p.id) && away(p.id) === 0);
        if (next && next.id !== hostId) {
            hostId = next.id;
            changed = true;
        }
    }

    return changed ? { ...room, players, spectators, hostId } : undefined;
}

const toList = (v: unknown) =>
    (Array.isArray(v) ? v.filter(Boolean) : v && typeof v === 'object' ? Object.values(v) : []) as UserProfile[];

/**
 * 沒有伺服器，所以由每個在線上的瀏覽器定時整理房間：
 * 房主離線太久就換房主、離線太久的觀戰者和等待中的玩家移出房間、沒有人的房間刪掉。
 * 一律用 transaction 依資料庫最新的房間重新判斷，好幾個瀏覽器同時整理也只會生效一次。
 */
export function useRoomJanitor({ rooms, users, enabled, serverOffset }: {
    rooms: Room[];
    users: UserMap;
    enabled: boolean;
    serverOffset: number;
}) {
    const latest = useRef({ rooms, users, serverOffset });
    useEffect(() => {
        latest.current = { rooms, users, serverOffset };
    });

    useEffect(() => {
        if (!enabled) return;
        const startedAt = Date.now();
        const sweep = () => {
            if (Date.now() - startedAt < SETTLE_MS) return;
            const { rooms: list, users: u, serverOffset: offset } = latest.current;
            const now = Date.now() + offset;
            for (const room of list) {
                if (sweepRoom(room, u, now) === undefined) continue;
                const gameId = room.activeGameId;
                runTransaction(ref(db, `rooms/${room.id}`), (raw: unknown) => {
                    if (!raw) return raw;
                    const current = raw as Room;
                    const fresh = { ...current, players: toList(current.players), spectators: toList(current.spectators) };
                    const next = sweepRoom(fresh, latest.current.users, Date.now() + latest.current.serverOffset);
                    return next === undefined ? undefined : next;
                }).then(result => {
                    if (result.committed && !result.snapshot.exists() && gameId) remove(ref(db, `games/${gameId}`));
                }).catch(err => console.error('整理房間失敗', err));
            }
        };
        const timer = setInterval(sweep, SWEEP_MS + Math.floor(Math.random() * 3000));
        return () => clearInterval(timer);
    }, [enabled]);
}
