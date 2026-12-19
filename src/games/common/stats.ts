/*
 * 玩家戰績（排行榜用）：真人對真人的一盤分出勝負時記一次；和電腦下的不算（不能靠贏電腦刷戰績），和棋不記。
 * 只有讓這一盤結束的那個 transaction 會呼叫，所以每一盤只會記一次。
 */
import { increment, ref, update } from 'firebase/database';
import { db } from '../../firebase/config';
import type { AnyBoardState } from './types';
import { isBotId } from './types';

export async function recordBoardResult(s: AnyBoardState): Promise<void> {
    const end = s.end;
    if (!end || end.winner === null || s.seats.length !== 2 || s.seats.some(p => isBotId(p.id))) return;
    const winner = s.seats[end.winner];
    const loser = s.seats[1 - end.winner];
    if (!winner?.id || !loser?.id) return;
    const lose: Record<string, unknown> = { losses: increment(1) };
    // 認輸（含下到一半離開）記投降；斷線太久被判負記逃跑
    if (end.reason === 'resign') lose.surrenders = increment(1);
    if (end.reason === 'abandon') lose.runaways = increment(1);
    await Promise.all([update(ref(db, `users/${winner.id}`), { wins: increment(1) }), update(ref(db, `users/${loser.id}`), lose)]);
}
