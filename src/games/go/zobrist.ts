/*
 * 圍棋盤面的 Zobrist 雜湊：每個（點, 顏色）一個 53 位元的亂數，分成高 21 位元、低 32 位元存放，
 * 兩半各自 XOR 再合成一個數字（不會超過 Number 能精確表示的範圍）。
 * 亂數表用固定種子產生，所以規則（全局同形）和電腦算出的雜湊一樣，對局歷史可以直接給電腦用。
 */

export interface ZobristTable {
    /** 索引 = 點 * 2 + 顏色 - 1 */
    hi: Uint32Array;
    lo: Uint32Array;
}

const tables = new Map<number, ZobristTable>();

/** 固定種子的 32 位元亂數（mulberry32） */
export function seededRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function zobrist(n: number): ZobristTable {
    let t = tables.get(n);
    if (!t) {
        const next = seededRandom(0x60d1a5 + n * 7919);
        const hi = new Uint32Array(2 * n * n);
        const lo = new Uint32Array(2 * n * n);
        for (let i = 0; i < hi.length; i++) {
            hi[i] = Math.floor(next() * 0x200000);
            lo[i] = Math.floor(next() * 4294967296);
        }
        t = { hi, lo };
        tables.set(n, t);
    }
    return t;
}

const TWO32 = 4294967296;

/** 兩半合成一個雜湊值 */
export const joinHash = (hi: number, lo: number) => (hi >>> 0) * TWO32 + (lo >>> 0);
export const hashHi = (h: number) => Math.floor(h / TWO32);
export const hashLo = (h: number) => h >>> 0;

/** 整個盤面的雜湊（'.'、'b'、'w' 的字串） */
export function hashOfBoard(board: string, n: number): number {
    const z = zobrist(n);
    let hi = 0;
    let lo = 0;
    for (let p = 0; p < n * n; p++) {
        const ch = board[p];
        if (ch !== 'b' && ch !== 'w') continue;
        const k = p * 2 + (ch === 'b' ? 0 : 1);
        hi ^= z.hi[k];
        lo ^= z.lo[k];
    }
    return joinHash(hi, lo);
}

/** 32 位元的字串雜湊（FNV-1a），給標記的同意鍵與估計的亂數種子用 */
export function fnv1a(text: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}
