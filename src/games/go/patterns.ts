/*
 * 隨機對局用的 3×3 棋形（MoGo 式的扳、切斷、邊上的擋與立等常見好形）。
 * 中心是候選點（空點），四周 8 點用 FastBoard.pat3() 的編碼（空 0、黑 1、白 2、外 3）。
 * 棋形對黑白對稱，也套用 8 種旋轉、鏡射，事先展開成 65536 格的查表。
 *
 * 記號：X、O 兩種顏色（黑白互換也成立）；. 空；? 任意；x 不是 X；o 不是 O；# 棋盤外。
 */

const SOURCE: string[][] = [
    ['XOX', '...', '???'], // 扳：包住的扳
    ['XO.', '...', '?.?'], // 扳：不被切斷的扳
    ['XO?', 'X..', 'x.?'], // 扳：拐
    ['.O.', 'X..', '...'], // 碰、斜向的靠
    ['XO?', 'O.o', '?o?'], // 切斷：沒有保護的斷點
    ['XO?', 'O.X', '???'], // 切斷：被刺的斷點
    ['?X?', 'O.O', 'ooo'], // 切斷：衝出
    ['OX?', 'o.O', '???'], // 切斷：飛的斷點
    ['X.?', 'O.?', '###'], // 邊：追
    ['OX?', 'X.O', '###'], // 邊：擋住斷點
    ['?X?', 'x.O', '###'], // 邊：擋住連絡
    ['?XO', 'x.x', '###'], // 邊：立
    ['?OX', 'X.O', '###'], // 邊：斷
];

/** 3×3 的九格（列優先）；中心是第 4 格 */
type Grid = string[];

const rotate = (g: Grid): Grid => [g[6], g[3], g[0], g[7], g[4], g[1], g[8], g[5], g[2]];
const mirror = (g: Grid): Grid => [g[2], g[1], g[0], g[5], g[4], g[3], g[8], g[7], g[6]];
const SWAP: Record<string, string> = { X: 'O', O: 'X', x: 'o', o: 'x' };
const swapColors = (g: Grid): Grid => g.map(ch => SWAP[ch] ?? ch);

const VALUES: Record<string, number[]> = {
    X: [1],
    O: [2],
    '.': [0],
    '#': [3],
    '?': [0, 1, 2, 3],
    x: [0, 2, 3],
    o: [0, 1, 3],
};

/** 8 個鄰點在編碼裡的位置：左上、上、右上、左、右、左下、下、右下 */
const CELL_OF_BIT = [0, 1, 2, 3, 5, 6, 7, 8];

function expand(g: Grid, table: Uint8Array) {
    const go = (i: number, code: number) => {
        if (i === 8) {
            table[code] = 1;
            return;
        }
        for (const v of VALUES[g[CELL_OF_BIT[i]]]) go(i + 1, code | (v << (2 * i)));
    };
    go(0, 0);
}

function build(): Uint8Array {
    const table = new Uint8Array(65536);
    for (const rows of SOURCE) {
        let g: Grid = rows.join('').split('');
        for (let r = 0; r < 4; r++) {
            for (const v of [g, mirror(g)]) {
                expand(v, table);
                expand(swapColors(v), table);
            }
            g = rotate(g);
        }
    }
    return table;
}

/** PAT3[鄰域編碼] = 1 表示是好形 */
export const PAT3: Uint8Array = build();
