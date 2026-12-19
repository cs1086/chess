import { ref, runTransaction } from 'firebase/database';
import type { Room } from '../types';
import { db } from './config';

/** 斷線期間送出的舊局結果不可覆寫已重新開局、回等待室或已關閉的房間。 */
export async function setMatchStatus(roomId: string, gameId: string, status: 'playing' | 'ended') {
    await runTransaction(ref(db, `rooms/${roomId}`), (room: Room | null) => {
        if (!room) return room;
        if (room.activeGameId !== gameId || room.status === 'waiting' || room.status === status) return;
        return { ...room, status };
    });
}
