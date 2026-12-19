/*
 * 電腦看得到的公開資訊：只從棋譜重建（翻開過的棋子、吃掉的棋子、局面），不讀暗子的身分（deal）。
 */
import type { AiView } from './ai';
import { quietBoards, quietCount, seatColor, QUIET_LIMIT, type DcState } from './game';

/** 盤面上的暗子本來就是 '?'，所以盤面、棋譜、被吃掉的棋子都是公開的 */
export function publicView(s: DcState, side: number): AiView {
    const n = s.history.length;
    const color = seatColor(s, side);
    // 這段期間的局面（倒數第 k 個局面輪到的是 (n-k)%2 那個座位）
    const seen = quietBoards(s.pos.board, s.history)
        .map((board, k) => ({ board, side: seatColor(s, (n - k) % 2) }))
        .filter(p => p.side >= 0);
    let captured = '';
    for (const m of s.history) if (m.x) captured += m.x;
    return { board: s.pos.board, color, captured, quiet: quietCount(s.history), quietLimit: QUIET_LIMIT, seen };
}
