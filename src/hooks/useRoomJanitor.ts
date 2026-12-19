import { useEffect, useRef } from 'react';
import { ref, remove, runTransaction } from 'firebase/database';
import { db } from '../firebase/config';
import type { Room } from '../types';
import { normalizeRoom } from '../firebase/roomLifecycle';
import { sweepRoom, type UserMap } from '../firebase/roomPresence';

const SWEEP_MS = 10_000;
/** 剛連上（或斷線重連）時，別人的線上狀態可能還是舊的：先等一下再整理 */
const SETTLE_MS = 10_000;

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
        let cancelled = false;
        const startedAt = Date.now();
        const sweep = () => {
            if (Date.now() - startedAt < SETTLE_MS) return;
            const { rooms: list, users: u, serverOffset: offset } = latest.current;
            const now = Date.now() + offset;
            for (const room of list) {
                if (sweepRoom(room, u, now) === undefined) continue;
                const gameId = room.activeGameId;
                runTransaction(ref(db, `rooms/${room.id}`), (raw: unknown) => {
                    if (cancelled || !raw) return;
                    const fresh = normalizeRoom(raw as Room);
                    if (fresh.activeGameId !== gameId) return;
                    return sweepRoom(fresh, latest.current.users, Date.now() + latest.current.serverOffset);
                }, { applyLocally: false }).then(result => {
                    if (result.committed && !result.snapshot.exists() && gameId) return remove(ref(db, `games/${gameId}`));
                }).catch(err => console.error('整理房間失敗', err));
            }
        };
        const timer = setInterval(sweep, SWEEP_MS + Math.floor(Math.random() * 3000));
        return () => { cancelled = true; clearInterval(timer); };
    }, [enabled]);
}
