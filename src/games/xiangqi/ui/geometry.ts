/** 棋盤的尺寸（SVG 座標）：9 路 × 10 列，格距 62 */
export const BOARD_W = 600;
export const BOARD_H = 700;
export const CELL = 62;
export const X0 = 52;
export const Y0 = 72;
export const PIECE = 56;

/** 格子 → 畫面座標（flipped：黑方在下） */
export function squareXY(sq: number, flipped: boolean): [number, number] {
    let file = sq % 9;
    let rank = (sq / 9) | 0;
    if (flipped) {
        file = 8 - file;
        rank = 9 - rank;
    }
    return [X0 + file * CELL, Y0 + rank * CELL];
}

/** 畫面座標 → 最近的格子；離交叉點太遠回傳 null */
export function squareFromPoint(x: number, y: number, flipped: boolean): number | null {
    const vf = Math.round((x - X0) / CELL);
    const vr = Math.round((y - Y0) / CELL);
    if (vf < 0 || vf > 8 || vr < 0 || vr > 9) return null;
    const dx = x - (X0 + vf * CELL);
    const dy = y - (Y0 + vr * CELL);
    if (dx * dx + dy * dy > 31 * 31) return null;
    const file = flipped ? 8 - vf : vf;
    const rank = flipped ? 9 - vr : vr;
    return rank * 9 + file;
}
