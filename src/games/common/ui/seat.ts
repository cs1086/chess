import type { Room } from '../../../types';
import type { AnyBoardState } from '../types';
import { sideOf, type ClockView } from '../envelope';

/** 我是誰：坐在哪一方、是不是觀戰、是不是輪到我 */
export function seatInfo(state: AnyBoardState, room: Room, userId: string) {
    const seatedInRoom = room.players.some(p => p.id === userId);
    const mySide = seatedInRoom ? sideOf(state, userId) : -1;
    const playing = state.status === 'playing';
    return { mySide, spectating: mySide < 0, playing, myTurn: playing && mySide >= 0 && state.turn === mySide };
}

/** 輪到自己時，剩下幾秒要開始滴答（每步時間、讀秒、或沒有讀秒的局時） */
export function urgentMs(c: ClockView | null): number {
    if (!c || !c.running) return Infinity;
    if (c.delay !== null && c.delay > 0) return c.delay;
    if (c.inByo) return c.byo ?? 0;
    if (c.step !== null) return c.step;
    return c.byo === null ? c.main : Infinity;
}
