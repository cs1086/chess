import type { BoardModule } from '../common/module';
import { staticScore } from './ai';
import { thinkDarkChess } from './aiClient';
import { canStillWin, createDarkChess, normalizeDarkChess, playDarkChess, quietCount, type DcState } from './game';
import { publicView } from './view';

export const darkChessModule: BoardModule<DcState> = {
    kind: 'darkchess',
    create: (seats, options, now, series) => createDarkChess(seats, options, now, series),
    normalize: normalizeDarkChess,
    // 翻開的棋子不能再蓋回去：暗棋不能悔棋
    undo: () => null,
    allowUndo: false,
    canStillWin,
    recordsStats: true,
    async botMove(s, side) {
        const action = await thinkDarkChess(publicView(s, side), s.botLevel);
        if (!action) return null;
        return (st, now) => playDarkChess(st, side, action.from, action.to, now);
    },
    botAcceptsDraw(s, side) {
        const view = publicView(s, side);
        if (view.color < 0) return false;
        const mine = staticScore(view);
        // 局勢落後就接受；很久沒有翻子吃子、局面差不多也接受
        return mine <= -150 || (quietCount(s.history) >= 30 && Math.abs(mine) < 80);
    },
};
