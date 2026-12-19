/*
 * 圍棋的盤面基本工具（純函式，Node 測試也能用）：座標、星位、讓子點、貼目、棋串與氣。
 * 落子、提子、禁著點、全局同形在 position.ts；數子在 scoring.ts；死子估計在 estimate.ts。
 *
 * 座標（規格 §1.3）：內部用 (x, y)，0 起算，x 由左到右、y 由上到下；點的編號 p = y * n + x。
 * 顯示用「欄字母＋列數字」，例如 Q16：欄 A–T 跳過 I，列由下往上從 1 起算（與 OGS、GTP 相同）。
 * SGF 用兩個小寫字母：先欄後列、列由上往下，不跳過 i；虛手是空值。
 * 盤面存成字串：'.' 空、'b' 黑、'w' 白，長度 n * n。
 */

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export type Stone = typeof BLACK | typeof WHITE;

/** 虛手（停一手）在著手列表裡的記法 */
export const PASS = -1;

/** 可以選的棋盤大小（規格 §1.1） */
export const BOARD_SIZES = [9, 13, 19] as const;
export type GoSize = (typeof BOARD_SIZES)[number];
export const isBoardSize = (n: unknown): n is GoSize => n === 9 || n === 13 || n === 19;

export const COLOR_NAME: Record<Stone, string> = { 1: '黑方', 2: '白方' };
export const COLOR_SHORT: Record<Stone, string> = { 1: '黑', 2: '白' };
export const other = (c: Stone): Stone => (c === BLACK ? WHITE : BLACK);

/** 顯示用的欄字母（跳過 I） */
export const COLUMNS = 'ABCDEFGHJKLMNOPQRST';

export const pointAt = (n: number, x: number, y: number) => y * n + x;
export const xOf = (n: number, p: number) => p % n;
export const yOf = (n: number, p: number) => Math.floor(p / n);

/** 顯示座標，例如 Q16；虛手回傳「虛手」 */
export function pointName(n: number, p: number): string {
    if (p === PASS) return '虛手';
    return `${COLUMNS[p % n]}${n - Math.floor(p / n)}`;
}

/** 解析顯示座標（不分大小寫，例如 q16）；不合法回傳 null */
export function parsePoint(n: number, text: string): number | null {
    const m = /^([A-HJ-T])(\d{1,2})$/.exec(text.trim().toUpperCase());
    if (!m) return null;
    const x = COLUMNS.indexOf(m[1]);
    const row = Number(m[2]);
    if (x < 0 || x >= n || row < 1 || row > n) return null;
    return (n - row) * n + x;
}

/** SGF 座標（兩個小寫字母）；虛手是空字串 */
export function sgfPoint(n: number, p: number): string {
    if (p === PASS) return '';
    return String.fromCharCode(97 + (p % n)) + String.fromCharCode(97 + Math.floor(p / n));
}

/** 解析 SGF 座標；空字串（19 路以下也接受 tt）是虛手；不合法回傳 null */
export function parseSgfPoint(n: number, s: string): number | null {
    if (s === '' || (s === 'tt' && n <= 19)) return PASS;
    if (!/^[a-z]{2}$/.test(s)) return null;
    const x = s.charCodeAt(0) - 97;
    const y = s.charCodeAt(1) - 97;
    if (x >= n || y >= n) return null;
    return y * n + x;
}

// ---------------------------------------------------------------------------
// 星位、讓子點、貼目
// ---------------------------------------------------------------------------

/** 讓子點的三條線（0 起算）：19 路第 4、10、16 線；13 路第 4、7、10 線；9 路第 3、5、7 線 */
function starLines(n: number): [number, number, number] {
    const edge = n >= 13 ? 3 : 2;
    return [edge, (n - 1) / 2, n - 1 - edge];
}

/** 3×3 讓子點 stars[列][欄]：列 0 在畫面上方、欄 0 在左方（規格 §2.4） */
export function handicapGrid(n: number): number[][] {
    const lines = starLines(n);
    return lines.map(y => lines.map(x => y * n + x));
}

/** 天元 */
export const centerPoint = (n: number) => ((n - 1) / 2) * n + (n - 1) / 2;

/** 盤上標出的星位（規格 §1.2）：19 路 9 點；13、9 路是四角加天元 5 點 */
export function starPoints(n: number): number[] {
    const g = handicapGrid(n);
    if (n === 19) return g.flat();
    return [g[0][0], g[0][2], g[1][1], g[2][0], g[2][2]];
}

/** 讓 N 子時放子的位置 [列, 欄]（規格 §2.4：2 子右上左下、3 子加右下、4 子四角…9 子全部） */
const HANDICAP_LAYOUT: Record<number, [number, number][]> = {
    2: [[0, 2], [2, 0]],
    3: [[0, 2], [2, 0], [2, 2]],
    4: [[0, 2], [2, 0], [2, 2], [0, 0]],
    5: [[0, 2], [2, 0], [2, 2], [0, 0], [1, 1]],
    6: [[0, 2], [2, 0], [2, 2], [0, 0], [1, 0], [1, 2]],
    7: [[0, 2], [2, 0], [2, 2], [0, 0], [1, 0], [1, 2], [1, 1]],
    8: [[0, 2], [2, 0], [2, 2], [0, 0], [1, 0], [1, 2], [0, 1], [2, 1]],
    9: [[0, 2], [2, 0], [2, 2], [0, 0], [1, 0], [1, 2], [0, 1], [2, 1], [1, 1]],
};

/** 讓子數整理成 0（分先）、1（讓先）、2–9（讓 N 子）；不認得的值當作分先 */
export function normalizeHandicap(h: unknown): number {
    return typeof h === 'number' && Number.isInteger(h) && h >= 0 && h <= 9 ? h : 0;
}

/** 讓 count 子的黑子位置（固定星位）；0（分先）與 1（讓先）沒有讓子 */
export function handicapPoints(n: number, count: number): number[] {
    const layout = HANDICAP_LAYOUT[count];
    if (!layout) return [];
    const g = handicapGrid(n);
    return layout.map(([r, c]) => g[r][c]);
}

/** 介面建議的讓子上限（規格 §2.3）；各盤的點位都定義到 9 子 */
export const MAX_HANDICAP: Record<GoSize, number> = { 9: 4, 13: 5, 19: 9 };

/** 讓子棋（2 子以上）由白方先下；分先、讓先由黑方先下 */
export const firstColor = (handicap: number): Stone => (handicap >= 2 ? WHITE : BLACK);

/** 標準貼目（數子法，3¾ 子 = 7.5 目） */
export const STANDARD_KOMI = 7.5;

/** 台灣比賽小棋盤慣例（規格 §2.5）：13 路黑 87 子勝 = 4.5 目、9 路黑 42 子勝 = 2.5 目；19 路同標準 */
export const TAIWAN_KOMI: Record<GoSize, number> = { 9: 2.5, 13: 4.5, 19: 7.5 };

/**
 * 總貼目 komiTotal（規格 §2.6，單位「目」，1 子 = 2 目）：
 * 分先用房間選的貼目；讓先 0.5（平手白勝）；讓 N 子 N + 0.5（黑還 N/2 子，平手白勝）。
 * 數子時「黑地 − 白地 − 總貼目」大於 0 黑勝。
 */
export function komiTotal(handicap: number, komi = STANDARD_KOMI): number {
    if (handicap >= 2) return handicap + 0.5;
    if (handicap === 1) return 0.5;
    return komi;
}

// ---------------------------------------------------------------------------
// 盤面字串
// ---------------------------------------------------------------------------

export type BoardLike = string | ArrayLike<number>;

export const emptyBoard = (n: number) => '.'.repeat(n * n);

export function boardFromString(text: string, n: number): Uint8Array {
    const cells = new Uint8Array(n * n);
    for (let i = 0; i < n * n; i++) cells[i] = text[i] === 'b' ? BLACK : text[i] === 'w' ? WHITE : EMPTY;
    return cells;
}

const CHAR_CODE = [46, 98, 119]; // '.', 'b', 'w'

export function boardToString(cells: ArrayLike<number>): string {
    const codes = new Array<number>(cells.length);
    for (let i = 0; i < cells.length; i++) codes[i] = CHAR_CODE[cells[i]] ?? 46;
    return String.fromCharCode(...codes);
}

/** 字串或陣列都轉成新的 Uint8Array（呼叫端可以隨意改動） */
export function toCells(board: BoardLike, n: number): Uint8Array {
    return typeof board === 'string' ? boardFromString(board, n) : Uint8Array.from(board);
}

/** 上下左右相鄰的點 */
export function neighbors(n: number, p: number): number[] {
    const x = p % n;
    const out: number[] = [];
    if (p >= n) out.push(p - n);
    if (x > 0) out.push(p - 1);
    if (x < n - 1) out.push(p + 1);
    if (p < n * n - n) out.push(p + n);
    return out;
}

// ---------------------------------------------------------------------------
// 棋串與氣
// ---------------------------------------------------------------------------

export interface Chain {
    color: Stone;
    /** 棋串的子（由小到大） */
    stones: number[];
    /** 氣（由小到大） */
    liberties: number[];
}

/** 從 p 找出整個棋串與它的氣；p 是空點回傳 null */
export function chainAt(board: BoardLike, n: number, p: number): Chain | null {
    const cells = typeof board === 'string' ? boardFromString(board, n) : board;
    const color = cells[p];
    if (color !== BLACK && color !== WHITE) return null;
    const seen = new Uint8Array(n * n);
    const stones: number[] = [p];
    const liberties: number[] = [];
    seen[p] = 1;
    for (let i = 0; i < stones.length; i++) {
        for (const q of neighbors(n, stones[i])) {
            if (seen[q]) continue;
            if (cells[q] === color) {
                seen[q] = 1;
                stones.push(q);
            } else if (cells[q] === EMPTY) {
                seen[q] = 1;
                liberties.push(q);
            }
        }
    }
    return { color, stones: stones.sort((a, b) => a - b), liberties: liberties.sort((a, b) => a - b) };
}

/** 盤上所有棋串（依最小的點排序） */
export function chainsOf(board: BoardLike, n: number): Chain[] {
    const cells = typeof board === 'string' ? boardFromString(board, n) : board;
    const done = new Uint8Array(n * n);
    const out: Chain[] = [];
    for (let p = 0; p < n * n; p++) {
        if (done[p] || (cells[p] !== BLACK && cells[p] !== WHITE)) continue;
        const chain = chainAt(cells, n, p) as Chain;
        for (const s of chain.stones) done[s] = 1;
        out.push(chain);
    }
    return out;
}

/** p 所在棋串的氣數；空點回傳 0 */
export function libertyCount(board: BoardLike, n: number, p: number): number {
    return chainAt(board, n, p)?.liberties.length ?? 0;
}

/** 被叫吃（只剩一口氣）的子；color 指定只看某一方 */
export function atariStones(board: BoardLike, n: number, color?: Stone): number[] {
    const out: number[] = [];
    for (const chain of chainsOf(board, n)) {
        if (chain.liberties.length === 1 && (!color || chain.color === color)) out.push(...chain.stones);
    }
    return out.sort((a, b) => a - b);
}
