/*
 * 隨機對局（playout）：電腦的蒙地卡羅搜尋、數子階段的死活估計都用這個。
 *
 * 每一手依序試：
 *   1. 上一手附近的提子與逃子（提掉叫吃中的子、救自己被叫吃的棋）；附近沒有時，盤上其他被放著不管的叫吃
 *   2. 上一手周圍 8 點的 3×3 好形
 *   3. 隨機選一個合法點
 * 都不填自己的真眼，也不下多子的自叫吃（會破壞雙活，規格 §8.4）。雙方都沒有棋可下就結束。
 */
import { FastBoard, F_PASS } from './engine';
import { EMPTY } from './rules';
import { PAT3 } from './patterns';

const P_CAPTURE = 0.9;
const P_PATTERN = 0.95;
/** 單子自叫吃（不是撲進去叫吃對方的）接受的機率 */
const P_SINGLE_SELF_ATARI = 0.5;

const buf = new Int16Array(1024);

/** 這手棋可以下：合法、不是自己的真眼、不是多子自叫吃 */
function acceptable(b: FastBoard, idx: number, c: number): boolean {
    return b.isLegal(idx, c) && !b.fillsOwnEye(idx, c) && b.selfAtari(idx, c) < 2;
}

/** 棋串 h 旁邊叫吃中的對方棋串：把能提掉它們的點放進 buf */
function capturesAround(b: FastBoard, h: number, o: number, k: number): number {
    const color = b.color;
    const head = b.head;
    const dirs = b.dirs;
    let s = h;
    do {
        for (let d = 0; d < 4 && k < buf.length; d++) {
            const q = s + dirs[d];
            if (color[q] === o && b.inAtari(head[q])) buf[k++] = b.atariLib(head[q]);
        }
        s = b.nxt[s];
    } while (s !== h);
    return k;
}

/** 上一手附近的提子、逃子 */
function tacticalCandidates(b: FastBoard, c: number): number {
    const last = b.last;
    if (last === F_PASS) return 0;
    const color = b.color;
    const head = b.head;
    const dirs = b.dirs;
    const o = 3 - c;
    let k = 0;
    if (color[last] === o && b.inAtari(head[last])) buf[k++] = b.atariLib(head[last]);
    for (let d = 0; d < 4; d++) {
        const q = last + dirs[d];
        const cq = color[q];
        if (cq === o) {
            if (b.inAtari(head[q])) buf[k++] = b.atariLib(head[q]);
        } else if (cq === c) {
            const h = head[q];
            if (!b.inAtari(h)) continue;
            k = capturesAround(b, h, o, k);
            const lib = b.atariLib(h);
            if (b.libsAfter(lib, c, 2) >= 2 && k < buf.length) buf[k++] = lib;
        }
    }
    return k;
}

/** 盤上其他叫吃中的棋串（不在上一手附近、被放著不管的）：提掉對方的、救自己的（長出去有兩口氣以上） */
function standingAtari(b: FastBoard, c: number): number {
    if (b.nAtari === 0 || b.compactAtaris() === 0) return 0;
    const o = 3 - c;
    let k = 0;
    for (let i = 0; i < b.nAtari && k < buf.length; i++) {
        const h = b.ataris[i];
        const lib = b.atariLib(h);
        if (b.color[h] === o || b.libsAfter(lib, c, 2) >= 2) buf[k++] = lib;
    }
    return k;
}

/** 從 buf 的前 k 個候選裡隨機挑一個能下的；都不行回傳 0 */
function pickFrom(b: FastBoard, c: number, k: number, rnd: () => number): number {
    while (k > 0) {
        const i = (rnd() * k) | 0;
        const idx = buf[i];
        if (b.color[idx] === EMPTY && acceptable(b, idx, c)) return idx;
        buf[i] = buf[--k];
    }
    return 0;
}

/** 隨機選點：不能下的點換到清單後面，保證每個能下的點機會相同 */
export function randomMove(b: FastBoard, c: number, rnd: () => number): number {
    let k = b.nEmpty;
    const empties = b.empties;
    while (k > 0) {
        const i = (rnd() * k) | 0;
        const idx = empties[i];
        if (b.isLegal(idx, c) && !b.fillsOwnEye(idx, c)) {
            const sa = b.selfAtari(idx, c);
            // 單子自叫吃：撲進去把對方叫吃（破眼、殺棋）一定接受，其他一半機率
            if (sa === 0 || (sa === 1 && (b.putsInAtari(idx, c) || rnd() < P_SINGLE_SELF_ATARI))) return idx;
        }
        b.swapEmpty(i, --k);
    }
    return F_PASS;
}

/** 隨機對局的一手 */
export function playoutMove(b: FastBoard, rnd: () => number): number {
    const c = b.toMove;
    const last = b.last;
    if (last !== F_PASS) {
        if (rnd() < P_CAPTURE) {
            const k = tacticalCandidates(b, c);
            if (k > 0) {
                const m = pickFrom(b, c, k, rnd);
                if (m) return m;
            }
            const g = standingAtari(b, c);
            if (g > 0) {
                const m = pickFrom(b, c, g, rnd);
                if (m) return m;
            }
        }
        if (rnd() < P_PATTERN) {
            let k = 0;
            for (let d = 0; d < 8; d++) {
                const idx = last + (d < 4 ? b.dirs[d] : b.diags[d - 4]);
                if (b.color[idx] === EMPTY && PAT3[b.pat3(idx)]) buf[k++] = idx;
            }
            if (k > 0) {
                const m = pickFrom(b, c, k, rnd);
                if (m) return m;
            }
        }
    }
    return randomMove(b, c, rnd);
}

/**
 * 從 b 的局面一直下到雙方連續虛手（或 maxMoves 手）。amaf 有給就記錄每點第一個下的顏色。
 * 回傳下了幾手。
 */
export function runPlayout(b: FastBoard, rnd: () => number, amaf: Int8Array | null, maxMoves: number): number {
    let passes = 0;
    let moves = 0;
    while (moves < maxMoves && passes < 2) {
        const c = b.toMove;
        const m = playoutMove(b, rnd);
        moves++;
        if (m === F_PASS) {
            b.pass();
            passes++;
            continue;
        }
        passes = 0;
        if (amaf && amaf[m] === 0) amaf[m] = c;
        b.play(m, c);
    }
    return moves;
}
