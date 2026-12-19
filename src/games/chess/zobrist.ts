/*
 * Zobrist 雜湊用的亂數表：兩個 32 位元整數合成 64 位元，給電腦的置換表與重複局面偵測用。
 * 用固定的種子產生，每次載入都一樣（Web Worker 與主執行緒算出來的雜湊相同）。
 */

let seed = 0x6d2b79f5;
function rand32(): number {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed | 0;
}

/** 棋子 × 格子：索引是 棋子代碼 × 64 + 格子 */
export const Z_PIECE_LO = new Int32Array(16 * 64);
export const Z_PIECE_HI = new Int32Array(16 * 64);
for (let i = 0; i < 16 * 64; i++) {
    Z_PIECE_LO[i] = rand32();
    Z_PIECE_HI[i] = rand32();
}

/** 入堡權四個旗標的 16 種組合（直接查表，不用逐一 XOR） */
export const Z_CASTLE_LO = new Int32Array(16);
export const Z_CASTLE_HI = new Int32Array(16);
const castleLo = [rand32(), rand32(), rand32(), rand32()];
const castleHi = [rand32(), rand32(), rand32(), rand32()];
for (let mask = 0; mask < 16; mask++) {
    for (let bit = 0; bit < 4; bit++) {
        if (mask & (1 << bit)) {
            Z_CASTLE_LO[mask] ^= castleLo[bit];
            Z_CASTLE_HI[mask] ^= castleHi[bit];
        }
    }
}

/** 過路兵格所在的直線（只有真的能合法吃過路兵時才算進雜湊） */
export const Z_EP_LO = new Int32Array(8);
export const Z_EP_HI = new Int32Array(8);
for (let f = 0; f < 8; f++) {
    Z_EP_LO[f] = rand32();
    Z_EP_HI[f] = rand32();
}

/** 輪到黑方 */
export const Z_SIDE_LO = rand32();
export const Z_SIDE_HI = rand32();
