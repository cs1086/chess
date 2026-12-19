/*
 * Benson 演算法：找出「無條件活棋」的棋串（對方連下多少手都吃不掉，自己完全不用再補）。
 * 數子階段的系統建議永遠不會把這些棋標成死子，一般點擊也不能把它們標死（規格 §8.4、§4.2(2)）。
 *
 * 對每一方 C：「區域」是不含 C 子的點（空點、對方的子）上下左右連通的塊；
 * 區域的每個空點都是棋串 X 的氣時，區域對 X 是「要害」。反覆刪掉要害區域少於兩個的棋串、
 * 以及碰到已刪棋串的區域，剩下的棋串就是無條件活棋。
 */
import { BLACK, EMPTY, WHITE, neighbors, toCells, type BoardLike, type Stone } from './rules';

/** 每個點是不是無條件活棋的子（1 是） */
export function unconditionalLife(board: BoardLike, n: number): Uint8Array {
    const cells = toCells(board, n);
    const out = new Uint8Array(n * n);
    for (const c of [BLACK, WHITE] as Stone[]) markColor(cells, n, c, out);
    return out;
}

function markColor(cells: Uint8Array, n: number, c: Stone, out: Uint8Array) {
    const N = n * n;
    // 棋串
    const chainOf = new Int32Array(N).fill(-1);
    const chains: number[][] = [];
    for (let p = 0; p < N; p++) {
        if (cells[p] !== c || chainOf[p] >= 0) continue;
        const id = chains.length;
        const stones = [p];
        chainOf[p] = id;
        for (let i = 0; i < stones.length; i++) {
            for (const q of neighbors(n, stones[i])) {
                if (cells[q] === c && chainOf[q] < 0) {
                    chainOf[q] = id;
                    stones.push(q);
                }
            }
        }
        chains.push(stones);
    }
    if (!chains.length) return;
    // 區域與要害
    const regionOf = new Int32Array(N).fill(-1);
    const borders: Set<number>[] = [];
    const vitalTo: Set<number>[] = [];
    for (let p = 0; p < N; p++) {
        if (cells[p] === c || regionOf[p] >= 0) continue;
        const id = borders.length;
        const pts = [p];
        regionOf[p] = id;
        const border = new Set<number>();
        for (let i = 0; i < pts.length; i++) {
            for (const q of neighbors(n, pts[i])) {
                if (cells[q] === c) border.add(chainOf[q]);
                else if (regionOf[q] < 0) {
                    regionOf[q] = id;
                    pts.push(q);
                }
            }
        }
        const empties = pts.filter(q => cells[q] === EMPTY);
        const vital = new Set<number>();
        if (empties.length) {
            for (const x of border) {
                if (empties.every(e => neighbors(n, e).some(q => chainOf[q] === x))) vital.add(x);
            }
        }
        borders.push(border);
        vitalTo.push(vital);
    }
    const alive = new Set(chains.keys());
    const healthy = new Set(borders.keys());
    for (let changed = true; changed; ) {
        changed = false;
        for (const x of alive) {
            let k = 0;
            for (const r of healthy) if (vitalTo[r].has(x) && ++k >= 2) break;
            if (k < 2) {
                alive.delete(x);
                changed = true;
            }
        }
        for (const r of healthy) {
            for (const x of borders[r]) {
                if (!alive.has(x)) {
                    healthy.delete(r);
                    changed = true;
                    break;
                }
            }
        }
    }
    for (const x of alive) for (const s of chains[x]) out[s] = 1;
}
