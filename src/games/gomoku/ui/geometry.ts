/** 五子棋棋盤的尺寸（畫面座標）：正方形 600×600，四周留座標的位置 */
export const BOARD = 600;
export const MARGIN = 42;

export interface Grid {
    n: number;
    /** 格距 */
    cell: number;
    /** 棋子直徑 */
    stone: number;
}

export function gridOf(n: number): Grid {
    const cell = (BOARD - 2 * MARGIN) / (n - 1);
    return { n, cell, stone: Math.round(cell * 0.94) };
}

/** 交叉點 → 畫面座標（第 1 列在下面） */
export function pointXY(g: Grid, p: number): [number, number] {
    const col = p % g.n;
    const row = Math.floor(p / g.n);
    return [MARGIN + col * g.cell, BOARD - MARGIN - row * g.cell];
}

/** 畫面座標 → 最近的交叉點；離棋盤太遠回傳 null */
export function pointAt(g: Grid, x: number, y: number): number | null {
    const col = Math.round((x - MARGIN) / g.cell);
    const fromTop = Math.round((y - MARGIN) / g.cell);
    if (col < 0 || col >= g.n || fromTop < 0 || fromTop >= g.n) return null;
    return (g.n - 1 - fromTop) * g.n + col;
}

/** 星位（15 路 5 點、19 路 9 點） */
export function starPoints(n: number): number[] {
    const lines = n === 19 ? [3, 9, 15] : [3, 11];
    const out: number[] = [];
    for (const r of lines) for (const c of lines) out.push(r * n + c);
    if (n !== 19) out.push(((n - 1) / 2) * n + (n - 1) / 2);
    return out;
}
