import { useEffect, useRef } from 'react';
import { db } from '../firebase/config';
import { cleanRoom } from '../firebase/roomActions';
import type { LobbyData } from '../firebase/subscriptions';

export function useRoomJanitor(lobby: LobbyData | null, me: string, connected: boolean, offset: number) {
    const latest = useRef({ lobby, offset });
    useEffect(() => { latest.current = { lobby, offset }; }, [lobby, offset]);

    useEffect(() => {
        if (!connected) return;
        // 剛連線時先等線上狀態同步，之後每兩秒判斷一次，只有達到期限才寫入。
        const started = Date.now();
        const missing = new Map<string, number>();
        let running = false;
        let stopped = false;
        const timer = setInterval(async () => {
            const { lobby, offset } = latest.current;
            if (!lobby || running || Date.now() - started < 10000) return;
            running = true;
            try {
                const now = Date.now() + offset;
                const absent = new Set<string>();
                for (const room of lobby.rooms) {
                    if (stopped) break;
                    if (room.members[room.hostId]?.role !== 'player') {
                        absent.add(room.id);
                        if (!missing.has(room.id)) missing.set(room.id, now);
                    }
                    await cleanRoom(db, room, lobby.users, now, me, missing.get(room.id));
                }
                for (const id of missing.keys()) if (!absent.has(id)) missing.delete(id);
            } catch {
                // 連線恢復後再以最新資料判斷。
            } finally { running = false; }
        }, 2000);
        return () => { stopped = true; clearInterval(timer); };
    }, [connected, me]);
}
