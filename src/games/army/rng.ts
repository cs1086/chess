/*
 * 可重現的亂數（電腦的佈陣與行棋都用每局的種子，重新整理頁面或重連後的決定才會一樣）。
 */

/** mulberry32：回傳 [0, 1) 的亂數產生器 */
export function seededRandom(seed: number): () => number {
    let a = seed | 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 把幾個數字混成一個種子（例如每局的種子加上步數） */
export function mixSeed(...parts: number[]): number {
    let h = 0x811c9dc5;
    for (const x of parts) {
        h ^= x | 0;
        h = Math.imul(h, 0x01000193);
        h ^= h >>> 13;
    }
    return h >>> 0;
}

export function shuffle<T>(a: T[], random: () => number): T[] {
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/** 依權重抽一個索引；權重全是 0 時回傳 -1 */
export function pickWeighted(weights: ArrayLike<number>, random: () => number): number {
    let total = 0;
    for (let i = 0; i < weights.length; i++) total += Math.max(0, weights[i]);
    if (total <= 0) return -1;
    let roll = random() * total;
    let last = -1;
    for (let i = 0; i < weights.length; i++) {
        const w = Math.max(0, weights[i]);
        if (w <= 0) continue;
        last = i;
        roll -= w;
        if (roll < 0) return i;
    }
    return last;
}
