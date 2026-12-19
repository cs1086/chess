/** 圍棋棋盤的尺寸（畫面座標）：正方形 600×600，四周留座標的位置；第 1 列（y = 0）在上面 */
export const BOARD = 600;

export interface Grid {
    n: number;
    /** 外框到第一條線的距離 */
    margin: number;
    /** 格距 */
    cell: number;
    /** 棋子直徑 */
    stone: number;
}

export function gridOf(n: number): Grid {
    // 邊距要留給座標：座標放在最外圈棋子的外面，不會被棋子蓋住
    const margin = n === 19 ? 40 : n === 13 ? 54 : 72;
    const cell = (BOARD - 2 * margin) / (n - 1);
    return { n, margin, cell, stone: Math.floor(cell * 0.96) };
}

/** 交叉點 → 畫面座標 */
export function pointXY(g: Grid, p: number): [number, number] {
    return [g.margin + (p % g.n) * g.cell, g.margin + Math.floor(p / g.n) * g.cell];
}

/** 畫面座標 → 最近的交叉點；離棋盤太遠回傳 null */
export function pointAt(g: Grid, x: number, y: number): number | null {
    const col = Math.round((x - g.margin) / g.cell);
    const row = Math.round((y - g.margin) / g.cell);
    if (col < 0 || col >= g.n || row < 0 || row >= g.n) return null;
    return row * g.n + col;
}
