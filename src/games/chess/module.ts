import type { BoardModule } from '../common/module';
import { WHITE } from './board';
import { evaluateWhite } from './evaluate';
import { thinkChess } from './aiClient';
import { canStillWinChess, chessPosition, createChess, normalizeChess, playChess, undoChess, type ChessState } from './game';

export const chessModule: BoardModule<ChessState> = {
    kind: 'chess',
    create: createChess,
    normalize: normalizeChess,
    undo: undoChess,
    // 超時、認輸、斷線：對方不可能將死就判和（FIDE 5.1.2、6.9）
    canStillWin: canStillWinChess,
    lossNeedsWinner: true,
    allowUndo: true,
    recordsStats: true,
    // 提和不能撤回（FIDE 9.1.2.1）；自己或對方的回合都可以提
    drawFinal: true,
    async botMove(s, side) {
        const clock = s.clock.mainMs > 0 ? { leftMs: s.left[side] ?? 0, incMs: s.clock.incMs } : undefined;
        const move = await thinkChess(s.pos.start, s.history, s.botLevel, clock);
        if (!move) return null;
        return (st, now) => playChess(st, side, move, now);
    },
    botAcceptsDraw(s, side) {
        // 規格 §8.6：自己落後 1.5 個兵以上就接受；第 30 回合以後局面平穩（±0.2）也接受
        const p = chessPosition(s);
        const white = evaluateWhite(p);
        const mine = side === WHITE ? white : -white;
        return mine <= -150 || (p.fullmove >= 30 && Math.abs(mine) <= 20);
    },
};
