import type { BoardModule } from '../common/module';
import { RED } from './board';
import { staticScore } from './ai';
import { thinkXiangqi } from './aiClient';
import { createXiangqi, normalizeXiangqi, playXiangqi, undoXiangqi, type XqState } from './game';

export const xiangqiModule: BoardModule<XqState> = {
    kind: 'xiangqi',
    create: createXiangqi,
    normalize: normalizeXiangqi,
    undo: undoXiangqi,
    allowUndo: true,
    recordsStats: true,
    // 中華民國象棋規則：提和要在自己的用時提出，提出後不能收回
    drawOnOwnTurn: true,
    drawFinal: true,
    async botMove(s, side) {
        const move = await thinkXiangqi(s.pos.start, s.history.map(m => [m.f, m.t] as [number, number]), s.botLevel);
        if (!move) return null;
        return (st, now) => playXiangqi(st, side, move.from, move.to, now);
    },
    botAcceptsDraw(s, side) {
        const score = staticScore(s.pos.fen);
        const mine = side === RED ? score : -score;
        // 局勢落後就接受；下了很久、局面平穩也接受
        return mine <= -150 || (s.ply >= 150 && Math.abs(mine) < 60);
    },
};
