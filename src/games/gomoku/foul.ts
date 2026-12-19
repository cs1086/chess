/*
 * 結算時標出黑方禁手的棋形：哪些黑子構成長連、四四、三三（只給畫面用）。
 * 勝負判定在 rules.ts，這裡只是把「經過禁手點的那幾條線」找出來。
 */
import { BLACK, DIRS, EMPTY, forbiddenAt, runAt, stepFrom, winningLines, type Forbidden } from './rules';

/** 黑子已經在 p 上：這個方向會成五的補點（恰好五子、五子包含 p） */
function fivePointsThrough(cells: Uint8Array, n: number, p: number, d: [number, number]): number[] {
    const out: number[] = [];
    for (let k = -4; k <= 4; k++) {
        if (k === 0) continue;
        const q = stepFrom(n, p, d[0], d[1], k);
        if (q < 0 || cells[q] !== EMPTY) continue;
        cells[q] = BLACK;
        if (runAt(cells, n, p, d, BLACK).len === 5) out.push(q);
        cells[q] = EMPTY;
    }
    return out;
}

/** 經過 p 的連續黑子（含 p） */
function runPoints(cells: Uint8Array, n: number, p: number, d: [number, number]): number[] {
    const r = runAt(cells, n, p, d, BLACK);
    const out: number[] = [];
    for (let k = -r.back; k <= r.fwd; k++) out.push(stepFrom(n, p, d[0], d[1], k));
    return out;
}

/** 這個方向是不是活三：有一個不是禁手、不成五的補點 q，補上後成為包含 p 的活四 */
function threeThrough(cells: Uint8Array, n: number, p: number, d: [number, number]): number[] | null {
    for (let k = -3; k <= 3; k++) {
        if (k === 0) continue;
        const q = stepFrom(n, p, d[0], d[1], k);
        if (q < 0 || cells[q] !== EMPTY) continue;
        if (winningLines(cells, n, q, BLACK, 'renju')) continue;
        cells[q] = BLACK;
        const run = runAt(cells, n, p, d, BLACK);
        let straight = run.len === 4 && runPoints(cells, n, p, d).includes(q);
        if (straight) {
            for (const end of [stepFrom(n, p, -d[0], -d[1], run.back + 1), stepFrom(n, p, d[0], d[1], run.fwd + 1)]) {
                if (end < 0 || cells[end] !== EMPTY) { straight = false; break; }
                cells[end] = BLACK;
                const five = runAt(cells, n, p, d, BLACK).len === 5;
                cells[end] = EMPTY;
                if (!five) { straight = false; break; }
            }
        }
        const stones = straight ? runPoints(cells, n, p, d).filter(x => x !== q) : null;
        cells[q] = EMPTY;
        if (!stones) continue;
        // q 本身不能是禁手（假三）
        if (forbiddenAt(cells, n, q) === null) return stones;
    }
    return null;
}

/**
 * 黑方在 p 下了禁手：回傳構成禁手的黑子（含 p）。board 有沒有放上 p 都可以，不會被改動。
 */
export function foulStones(board: ArrayLike<number>, n: number, p: number, type: Forbidden): number[] {
    const cells = Uint8Array.from(board);
    cells[p] = BLACK;
    const out = new Set<number>([p]);
    for (const d of DIRS) {
        if (type === 'overline') {
            const pts = runPoints(cells, n, p, d);
            if (pts.length >= 6) pts.forEach(x => out.add(x));
        } else if (type === 'double_four') {
            for (const q of fivePointsThrough(cells, n, p, d)) {
                cells[q] = BLACK;
                runPoints(cells, n, p, d).forEach(x => x !== q && out.add(x));
                cells[q] = EMPTY;
            }
        } else {
            if (fivePointsThrough(cells, n, p, d).length) continue;
            threeThrough(cells, n, p, d)?.forEach(x => out.add(x));
        }
    }
    return [...out];
}
