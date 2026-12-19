import type { BoardModule } from '../common/module';
import type { Seat } from '../common/types';
import { undoPlies } from '../common/envelope';
import { evaluateBoard } from './ai';
import { thinkGomokuAsync } from './aiClient';
import { BLACK, DIRS, WHITE, stepFrom, type Stone } from './rules';
import { canPass, canUndoGomoku, colorOfSeat, createGomoku, normalizeGomoku, passGomoku, playGomoku, undoGomoku, type GmPos, type GmState } from './game';

/** 這個顏色還有沒有地方能連成五子（某一條五格的線上沒有對方的子） */
export function fiveStillPossible(pos: Pick<GmPos, 'n' | 'board'>, color: Stone): boolean {
    const { n, board } = pos;
    const theirs = color === BLACK ? 'w' : 'b';
    for (let p = 0; p < n * n; p++) {
        for (const [dx, dy] of DIRS) {
            if (stepFrom(n, p, dx, dy, 4) < 0) continue;
            let open = true;
            for (let k = 0; k < 5 && open; k++) if (board[stepFrom(n, p, dx, dy, k)] === theirs) open = false;
            if (open) return true;
        }
    }
    return false;
}

const stonesOf = (board: string) => {
    let k = 0;
    for (let i = 0; i < board.length; i++) if (board[i] !== '.') k++;
    return k;
};

export const gomokuModule: BoardModule<GmState> = {
    kind: 'gomoku',
    create: createGomoku,
    normalize: normalizeGomoku,
    undo: undoGomoku,
    allowUndo: true,
    recordsStats: true,
    // 提和之後不能收回（對方回應或落子才算結束）
    drawFinal: true,
    // 開局階段（交換、五手兩打）不能悔棋，也不能退到開局之前
    canUndo: (s, by) => canUndoGomoku(s, undoPlies(s, by)),
    async botMove(s, side) {
        if (s.status !== 'playing' || s.turn !== side || s.pos.phase !== 'play') return null;
        const point = await thinkGomokuAsync({ n: s.pos.n, rule: s.pos.rule, board: s.pos.board, next: s.pos.next, level: s.botLevel });
        if (point === null) return null;
        if (point < 0) return canPass(s) ? (st, now) => passGomoku(st, side, now) : null;
        return (st, now) => playGomoku(st, side, point, now);
    },
    botAcceptsDraw(s, side) {
        // 棋盤下到八成以上，而且雙方都連不成五、或局勢接近均勢，電腦才同意
        const { pos } = s;
        const color = colorOfSeat(pos, side);
        if (!color || stonesOf(pos.board) < pos.n * pos.n * 0.8) return false;
        if (!fiveStillPossible(pos, BLACK) && !fiveStillPossible(pos, WHITE)) return true;
        const v = evaluateBoard({ n: pos.n, rule: pos.rule, board: pos.board, next: pos.next });
        const mine = pos.next === color ? v : -v;
        return Math.abs(mine) < 1500;
    },
    nextSeats(s): Seat[] {
        const seats = s.seats.map(p => ({ id: p.id, name: p.name }));
        // 有開局規則：顏色由開局程序決定，只輪替開局方
        if (s.pos.opening !== 'none' || seats.length < 2) return [seats[1], seats[0]];
        // 沒有開局規則：上一盤的輸家執黑先下；和棋就黑白互換
        const winner = s.end?.winner;
        if (winner === 0 || winner === 1) return [seats[1 - winner], seats[winner]];
        const black = s.pos.black === 1 ? 1 : 0;
        return [seats[1 - black], seats[black]];
    },
};
