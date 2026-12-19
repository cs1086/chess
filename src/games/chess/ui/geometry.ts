/** 西洋棋棋盤的尺寸（畫面座標）：正方形 600×600，外框留座標的位置 */
export const CELL = 68;
export const PAD = 28;
export const BOARD = PAD * 2 + CELL * 8;
export const PIECE = 62;

/** 格子 → 中心點（白方在下；flipped 時黑方在下）。格子編號：a1 = 0、h1 = 7、a8 = 56 */
export function squareXY(sq: number, flipped: boolean): [number, number] {
    const file = sq & 7;
    const rank = sq >> 3;
    const col = flipped ? 7 - file : file;
    const row = flipped ? rank : 7 - rank;
    return [PAD + col * CELL + CELL / 2, PAD + row * CELL + CELL / 2];
}

/** 畫面座標 → 格子；在棋盤外回傳 null */
export function squareFromPoint(x: number, y: number, flipped: boolean): number | null {
    const col = Math.floor((x - PAD) / CELL);
    const row = Math.floor((y - PAD) / CELL);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const file = flipped ? 7 - col : col;
    const rank = flipped ? row : 7 - row;
    return rank * 8 + file;
}
