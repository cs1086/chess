/** 暗棋棋盤的尺寸：直放 4 行 × 8 列，棋子放在格子裡 */
export const CELL = 76;
export const PAD = 26;
export const BOARD_W = 4 * CELL + PAD * 2;
export const BOARD_H = 8 * CELL + PAD * 2;
export const PIECE = 64;

/** 格子中心的座標（棋盤左上角為原點） */
export function squareXY(sq: number): [number, number] {
    const row = (sq / 4) | 0;
    const col = sq % 4;
    return [PAD + col * CELL + CELL / 2, PAD + row * CELL + CELL / 2];
}

/** 座標 → 格子；在棋盤外回傳 null */
export function squareFromPoint(x: number, y: number): number | null {
    const col = Math.floor((x - PAD) / CELL);
    const row = Math.floor((y - PAD) / CELL);
    if (col < 0 || col > 3 || row < 0 || row > 7) return null;
    return row * 4 + col;
}
