import { colOf, rotate, rowOf } from '../board';

/** 棋盤大小（放在 600×720 的棋盤區中間） */
export const BOARD_W = 600;
export const BOARD_H = 704;
/** 欄距、排距、兩個半場中間的前線 */
export const DX = 112;
export const DY = 50;
export const FRONT = 100;
export const PAD_X = (BOARD_W - 4 * DX) / 2;
export const PAD_Y = (BOARD_H - 10 * DY - FRONT) / 2;
/** 棋子大小 */
export const PIECE_W = 84;
export const PIECE_H = 38;

/**
 * 點 p 在畫面上的中心。下方那一方自己的半場在下面：紅方在下時 r1 在最下面，
 * 黑方在下時整個轉 180°（點 p 畫在 59 − p 的位置）。
 */
export function pointXY(p: number, flipped: boolean): [number, number] {
    const q = flipped ? rotate(p) : p;
    const c = colOf(q);
    const r = rowOf(q);
    const x = PAD_X + (c - 1) * DX;
    const y = r >= 7 ? PAD_Y + (12 - r) * DY : PAD_Y + 5 * DY + FRONT + (6 - r) * DY;
    return [x, y];
}

/** 畫面上的一點最靠近哪個停靠點（點在棋子範圍內才算）；都不在就是 null */
export function pointFromXY(x: number, y: number, flipped: boolean): number | null {
    let best: number | null = null;
    let bestD = Infinity;
    for (let p = 0; p < 60; p++) {
        const [px, py] = pointXY(p, flipped);
        const dx = Math.abs(x - px);
        const dy = Math.abs(y - py);
        if (dx > DX / 2 || dy > Math.max(DY / 2, PIECE_H / 2 + 6)) continue;
        const d = dx / DX + dy / DY;
        if (d < bestD) {
            bestD = d;
            best = p;
        }
    }
    return best;
}
