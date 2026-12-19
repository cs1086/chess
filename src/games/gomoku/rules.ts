/*
 * 五子棋的盤面規則（純函式）：連五判定、連珠黑方禁手（長連、四四、三三，含假三的遞迴判定）、
 * 座標、開局範圍與對稱判定。伺服器判定、禁手提示、電腦都用這一套。
 *
 * 座標：p = row * n + col；col 0 = A（左），row 0 = 第 1 列（下）。15 路的天元是 H8。
 */

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export type Stone = typeof BLACK | typeof WHITE;

export type Rule = 'free' | 'standard' | 'renju';
export type Forbidden = 'overline' | 'double_four' | 'double_three';

export const FORBIDDEN_NAME: Record<Forbidden, string> = { overline: '長連', double_four: '四四', double_three: '三三' };
export const COLOR_NAME: Record<Stone, string> = { 1: '黑方', 2: '白方' };

/** 橫、直、兩個斜向 */
export const DIRS: [number, number][] = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
];

export const other = (c: Stone): Stone => (c === BLACK ? WHITE : BLACK);

/** 這個顏色是不是「恰好五子才算」：無禁標準雙方都是；連珠只有黑方 */
export function exactFive(rule: Rule, color: Stone): boolean {
    return rule === 'standard' || (rule === 'renju' && color === BLACK);
}

export const LETTERS = 'ABCDEFGHIJKLMNOPQRS';

export function pointName(n: number, p: number): string {
    return `${LETTERS[p % n]}${Math.floor(p / n) + 1}`;
}

export function parsePoint(n: number, text: string): number {
    const m = /^([A-S])(\d{1,2})$/.exec(text.trim().toUpperCase());
    if (!m) return -1;
    const col = LETTERS.indexOf(m[1]);
    const row = Number(m[2]) - 1;
    if (col < 0 || col >= n || row < 0 || row >= n) return -1;
    return row * n + col;
}

export const centerOf = (n: number) => ((n - 1) / 2) * n + (n - 1) / 2;

/** 從 p 往 (dx, dy) 方向走 k 步的點；出界回傳 -1 */
export function stepFrom(n: number, p: number, dx: number, dy: number, k: number): number {
    const x = (p % n) + dx * k;
    const y = Math.floor(p / n) + dy * k;
    if (x < 0 || y < 0 || x >= n || y >= n) return -1;
    return y * n + x;
}

export interface Run {
    len: number;
    /** 往負方向延伸了幾格、往正方向延伸了幾格（不含 p） */
    back: number;
    fwd: number;
}

/** 經過 p 的同色連續棋子（p 本身當作 color） */
export function runAt(cells: ArrayLike<number>, n: number, p: number, d: [number, number], color: number): Run {
    let back = 0;
    let fwd = 0;
    for (let k = 1; ; k++) {
        const q = stepFrom(n, p, -d[0], -d[1], k);
        if (q < 0 || cells[q] !== color) break;
        back++;
    }
    for (let k = 1; ; k++) {
        const q = stepFrom(n, p, d[0], d[1], k);
        if (q < 0 || cells[q] !== color) break;
        fwd++;
    }
    return { len: back + fwd + 1, back, fwd };
}

const isWinLen = (len: number, exact: boolean) => (exact ? len === 5 : len >= 5);

/**
 * 在 p 下 color 會不會連成勝利的五子；會的話回傳連線上的所有點（可能不只一條線）。
 * p 必須是空點。
 */
export function winningLines(cells: ArrayLike<number>, n: number, p: number, color: Stone, rule: Rule): number[] | null {
    const exact = exactFive(rule, color);
    const out: number[] = [];
    for (const d of DIRS) {
        const r = runAt(cells, n, p, d, color);
        if (!isWinLen(r.len, exact)) continue;
        for (let k = -r.back; k <= r.fwd; k++) out.push(stepFrom(n, p, d[0], d[1], k));
    }
    return out.length ? [...new Set(out)] : null;
}

// ---------------------------------------------------------------------------
// 連珠禁手（只限黑方）。依 RIF 9.2、9.3：五連優先；長連；四四（衝四也算、同一直線也算）；
// 三三（活三要能補成「活四」，且補的那一點本身不能是禁手，遞迴判定）。
// ---------------------------------------------------------------------------

/** 黑子已經在 p 上：這個方向有幾個「四」（再下一子就成恰好五子，且五子包含 p） */
function fourCount(cells: Uint8Array, n: number, p: number, d: [number, number]): number {
    const points: number[] = [];
    for (let k = -4; k <= 4; k++) {
        if (k === 0) continue;
        const q = stepFrom(n, p, d[0], d[1], k);
        if (q < 0 || cells[q] !== EMPTY) continue;
        cells[q] = BLACK;
        const r = runAt(cells, n, p, d, BLACK);
        cells[q] = EMPTY;
        if (r.len === 5) points.push(q);
    }
    if (points.length === 2) {
        // 連續四子的兩端都能成五 = 活四，只算一個四
        const r = runAt(cells, n, p, d, BLACK);
        if (r.len === 4) {
            const a = stepFrom(n, p, -d[0], -d[1], r.back + 1);
            const b = stepFrom(n, p, d[0], d[1], r.fwd + 1);
            if ((points[0] === a && points[1] === b) || (points[0] === b && points[1] === a)) return 1;
        }
    }
    return points.length;
}

/** 黑子已經在 p（和 q）上：這個方向是不是包含 p、q 的活四（連續四子，兩端補上都恰好成五） */
function straightFour(cells: Uint8Array, n: number, p: number, q: number, d: [number, number]): boolean {
    const r = runAt(cells, n, p, d, BLACK);
    if (r.len !== 4) return false;
    // q 必須在這四子裡
    let inRun = false;
    for (let k = -r.back; k <= r.fwd; k++) if (stepFrom(n, p, d[0], d[1], k) === q) inRun = true;
    if (!inRun) return false;
    for (const end of [stepFrom(n, p, -d[0], -d[1], r.back + 1), stepFrom(n, p, d[0], d[1], r.fwd + 1)]) {
        if (end < 0 || cells[end] !== EMPTY) return false;
        cells[end] = BLACK;
        const five = runAt(cells, n, p, d, BLACK).len === 5;
        cells[end] = EMPTY;
        if (!five) return false;
    }
    return true;
}

/** 黑子已經在 p 上：這個方向是不是真的活三（存在一個不是禁手、也不成五的點 q，補上後成活四） */
function isThree(cells: Uint8Array, n: number, p: number, d: [number, number], memo: Map<string, Forbidden | null>): boolean {
    for (let k = -3; k <= 3; k++) {
        if (k === 0) continue;
        const q = stepFrom(n, p, d[0], d[1], k);
        if (q < 0 || cells[q] !== EMPTY) continue;
        cells[q] = BLACK;
        const ok = straightFour(cells, n, p, q, d);
        cells[q] = EMPTY;
        if (!ok) continue;
        // q 本身會成五：依定義不算三
        if (winningLines(cells, n, q, BLACK, 'renju')) continue;
        if (forbiddenRec(cells, n, q, memo) !== null) continue;
        return true;
    }
    return false;
}

function forbiddenRec(cells: Uint8Array, n: number, p: number, memo: Map<string, Forbidden | null>): Forbidden | null {
    const key = `${p}:${cells.join('')}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    cells[p] = BLACK;
    let result: Forbidden | null = null;
    try {
        let five = false;
        let overline = false;
        for (const d of DIRS) {
            const len = runAt(cells, n, p, d, BLACK).len;
            if (len === 5) five = true;
            else if (len >= 6) overline = true;
        }
        if (five) result = null;
        else if (overline) result = 'overline';
        else {
            let fours = 0;
            const hasFour = DIRS.map(d => {
                const c = fourCount(cells, n, p, d);
                fours += c;
                return c > 0;
            });
            if (fours >= 2) result = 'double_four';
            else {
                let threes = 0;
                for (let i = 0; i < 4 && threes < 2; i++) if (!hasFour[i] && isThree(cells, n, p, DIRS[i], memo)) threes++;
                if (threes >= 2) result = 'double_three';
            }
        }
    } finally {
        cells[p] = EMPTY;
    }
    memo.set(key, result);
    return result;
}

/**
 * 黑方在空點 p 落子是不是禁手（連珠）。同一手成五就不是禁手。
 * cells 不會被改動。
 */
export function forbiddenAt(cells: ArrayLike<number>, n: number, p: number, memo = new Map<string, Forbidden | null>()): Forbidden | null {
    if (cells[p] !== EMPTY) return null;
    if (!couldBeForbidden(cells, n, p)) return null;
    const work = Uint8Array.from(cells as ArrayLike<number>);
    return forbiddenRec(work, n, p, memo);
}

/**
 * 很快的排除：p 在至少兩個方向附近都有黑子，或某個方向有很多黑子，才有可能是禁手。
 * （三三需要兩個方向各有兩顆黑子；四四至少要三顆；長連要五顆在同一線。）
 */
function couldBeForbidden(cells: ArrayLike<number>, n: number, p: number): boolean {
    let busyDirs = 0;
    for (const d of DIRS) {
        let blacks = 0;
        for (let k = -5; k <= 5; k++) {
            if (k === 0) continue;
            const q = stepFrom(n, p, d[0], d[1], k);
            if (q >= 0 && cells[q] === BLACK) blacks++;
        }
        if (blacks >= 4) return true; // 同一直線的四四、長連
        if (blacks >= 2) busyDirs++;
    }
    return busyDirs >= 2;
}

/** 所有空點中對黑方是禁手的點（禁手提示用） */
export function forbiddenPoints(cells: ArrayLike<number>, n: number): Map<number, Forbidden> {
    const out = new Map<number, Forbidden>();
    const memo = new Map<string, Forbidden | null>();
    for (let p = 0; p < n * n; p++) {
        if (cells[p] !== EMPTY) continue;
        const f = forbiddenAt(cells, n, p, memo);
        if (f) out.set(p, f);
    }
    return out;
}

// ---------------------------------------------------------------------------
// 開局（三手交換＋五手兩打）：範圍與對稱
// ---------------------------------------------------------------------------

/** 以天元為中心，p 在 (2r+1)×(2r+1) 範圍內 */
export function withinCenter(n: number, p: number, r: number): boolean {
    const c = (n - 1) / 2;
    return Math.abs((p % n) - c) <= r && Math.abs(Math.floor(p / n) - c) <= r;
}

/** 以天元為中心的 8 種旋轉、鏡射 */
export function symmetries(n: number): ((p: number) => number)[] {
    const c = (n - 1) / 2;
    const make = (f: (x: number, y: number) => [number, number]) => (p: number) => {
        const [x, y] = f((p % n) - c, Math.floor(p / n) - c);
        return (y + c) * n + (x + c);
    };
    return [
        make((x, y) => [x, y]),
        make((x, y) => [-y, x]),
        make((x, y) => [-x, -y]),
        make((x, y) => [y, -x]),
        make((x, y) => [-x, y]),
        make((x, y) => [x, -y]),
        make((x, y) => [y, x]),
        make((x, y) => [-y, -x]),
    ];
}

/** 兩個打點在目前盤面的對稱下等價（有一個讓盤面不變的對稱把 a 映到 b） */
export function equivalentPoints(cells: ArrayLike<number>, n: number, a: number, b: number): boolean {
    for (const t of symmetries(n)) {
        let same = true;
        for (let p = 0; p < n * n && same; p++) if (cells[p] !== EMPTY && cells[t(p)] !== cells[p]) same = false;
        if (same && t(a) === b) return true;
    }
    return false;
}

export function boardFromString(text: string, n: number): Uint8Array {
    const cells = new Uint8Array(n * n);
    for (let i = 0; i < n * n; i++) cells[i] = text[i] === 'b' ? BLACK : text[i] === 'w' ? WHITE : EMPTY;
    return cells;
}

export function boardToString(cells: ArrayLike<number>): string {
    let s = '';
    for (let i = 0; i < cells.length; i++) s += cells[i] === BLACK ? 'b' : cells[i] === WHITE ? 'w' : '.';
    return s;
}
