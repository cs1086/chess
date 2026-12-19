/*
 * 五子棋電腦。
 * - 棋型表：每個點、每個方向取前後各 5 格（空、己方、擋住三種狀態，共 3^10 種），事先算好
 *   在這點落子後的棋型（五、活四、衝四、活三、眠三、活二、眠二）。落子時只更新受影響的點。
 * - 決策順序：成五 → 擋對方成五 → 自己的連續衝四（VCF）→ 擋對方的 VCF → 連續攻擊（VCT）→ α-β 搜尋。
 * - 連珠：黑方永遠不下禁手點；白方會利用黑方的禁手點（逼禁）。
 * 勝負判定用的是 rules.ts，這裡的棋型只拿來評估與找威脅。
 */
import { BLACK, WHITE, exactFive, forbiddenAt, type Forbidden, type Rule, type Stone } from './rules';

// ---------------------------------------------------------------------------
// 棋型表
// ---------------------------------------------------------------------------

export const PT_NONE = 0;
export const PT_ONE = 1;
export const PT_TWO = 2;
export const PT_OPEN2 = 3;
export const PT_THREE = 4;
export const PT_OPEN3 = 5;
export const PT_FOUR = 6;
export const PT_OPEN4 = 7;
export const PT_FIVE = 8;
/** 長連但不算贏（恰好五子的規則） */
export const PT_OVER = 9;

const P3 = [1, 3, 9, 27, 81, 243, 729, 2187, 6561, 19683, 59049];
const TABLE_SIZE = 59049;
const tables: (Uint8Array | null)[] = [null, null];

/** 窗口位置（0..10，5 是中心）→ 編碼的位數 */
const digitOfIdx = (idx: number) => (idx < 5 ? idx : idx - 1);

function runThroughCenter(w: Int8Array): number {
    let len = 1;
    for (let i = 4; i >= 0 && w[i] === 1; i--) len++;
    for (let i = 6; i <= 10 && w[i] === 1; i++) len++;
    return len;
}

function buildTable(exact: boolean): Uint8Array {
    const t = new Uint8Array(TABLE_SIZE);
    // 己方子多的先算：算少的時候要查「再多下一子」的結果
    const buckets: number[][] = Array.from({ length: 11 }, () => []);
    for (let code = 0; code < TABLE_SIZE; code++) {
        let c = code;
        let own = 0;
        for (let k = 0; k < 10; k++) {
            if (c % 3 === 1) own++;
            c = (c - (c % 3)) / 3;
        }
        buckets[own].push(code);
    }
    const w = new Int8Array(11);
    const isWin = (len: number) => (exact ? len === 5 : len >= 5);
    for (let own = 10; own >= 0; own--) {
        for (const code of buckets[own]) {
            let c = code;
            for (let k = 0; k < 10; k++) {
                w[k < 5 ? k : k + 1] = c % 3;
                c = (c - (c % 3)) / 3;
            }
            w[5] = 1;
            const run = runThroughCenter(w);
            if (isWin(run)) {
                t[code] = PT_FIVE;
                continue;
            }
            if (exact && run >= 6) {
                t[code] = PT_OVER;
                continue;
            }
            let wins = 0;
            for (let i = 0; i <= 10; i++) {
                if (i === 5 || w[i] !== 0) continue;
                w[i] = 1;
                if (isWin(runThroughCenter(w))) wins++;
                w[i] = 0;
            }
            if (wins >= 2) {
                t[code] = PT_OPEN4;
                continue;
            }
            if (wins === 1) {
                t[code] = PT_FOUR;
                continue;
            }
            let best = PT_NONE;
            for (let i = 0; i <= 10; i++) {
                if (i === 5 || w[i] !== 0) continue;
                const child = t[code + P3[digitOfIdx(i)]];
                const v = child === PT_OPEN4 ? PT_OPEN3 : child === PT_FOUR ? PT_THREE : child === PT_OPEN3 ? PT_OPEN2 : child === PT_THREE ? PT_TWO : child === PT_OPEN2 || child === PT_TWO ? PT_ONE : PT_NONE;
                if (v > best) best = v;
            }
            t[code] = best;
        }
    }
    return t;
}

function tableFor(exact: boolean): Uint8Array {
    const k = exact ? 1 : 0;
    return (tables[k] ??= buildTable(exact));
}

// ---------------------------------------------------------------------------
// 點的分數
// ---------------------------------------------------------------------------

const V_FIVE = 10_000_000;
const V_WINNING = 100_000; // 活四、雙四、四三：下一手必勝
const V_DOUBLE3 = 20_000;
const PATTERN_VALUE = [0, 1, 10, 80, 100, 900, 1000, 0, 0, 0];

export const WIN = 1_000_000_000;

class Timeout extends Error {}

export interface ThinkInput {
    n: number;
    rule: Rule;
    /** n*n 的盤面：'.'、'b'、'w'；索引 = row * n + col，row 0 是第 1 列 */
    board: string;
    next: Stone;
    level: number;
}

export interface LevelConfig {
    timeMs: number;
    maxDepth: number;
    vcfDepth: number;
    vctDepth: number;
    /** 每一層最多看幾個候選點 */
    width: number;
    noise: number;
}

export const GM_LEVELS: Record<number, LevelConfig> = {
    1: { timeMs: 0, maxDepth: 0, vcfDepth: 0, vctDepth: 0, width: 5, noise: 0 },
    2: { timeMs: 700, maxDepth: 4, vcfDepth: 8, vctDepth: 0, width: 10, noise: 40 },
    3: { timeMs: 1800, maxDepth: 12, vcfDepth: 14, vctDepth: 4, width: 12, noise: 0 },
};

const PAD = 5;

export class GomokuEngine {
    readonly n: number;
    readonly rule: Rule;
    readonly S: number;
    readonly size: number;
    /** 有邊框的盤面：0 空、1 黑、2 白、3 邊界 */
    readonly cells: Uint8Array;
    /** 沒有邊框的盤面（給禁手判定用） */
    readonly plain: Uint8Array;
    readonly offs: number[];
    /** code[(ci * 4 + d) * size + i] */
    readonly code: Int32Array;
    readonly pat: Uint8Array;
    readonly score: Int32Array;
    readonly near: Uint8Array;
    /** 所有棋盤內的格子 */
    readonly boardCells: Int32Array;
    readonly tbl: [Uint8Array, Uint8Array];
    readonly zob: Uint32Array;
    hash = 0;
    stones = 0;
    nodes = 0;
    deadline = Infinity;
    private forbidMemo = new Map<string, Forbidden | null>();
    private forbidCache = new Map<number, boolean>();
    private dirty: number[] = [];

    constructor(n: number, rule: Rule) {
        this.n = n;
        this.rule = rule;
        this.S = n + 2 * PAD;
        this.size = this.S * this.S;
        this.cells = new Uint8Array(this.size).fill(3);
        this.plain = new Uint8Array(n * n);
        this.offs = [1, this.S, this.S + 1, this.S - 1];
        this.code = new Int32Array(8 * this.size);
        this.pat = new Uint8Array(8 * this.size);
        this.score = new Int32Array(2 * this.size);
        this.near = new Uint8Array(this.size);
        this.tbl = [tableFor(exactFive(rule, BLACK)), tableFor(exactFive(rule, WHITE))];
        const list: number[] = [];
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) list.push(this.idx(y * n + x));
        this.boardCells = Int32Array.from(list);
        for (const i of list) this.cells[i] = 0;
        // 邊界算「擋住」
        for (const i of list) {
            for (let d = 0; d < 4; d++) {
                let codeB = 0;
                for (let o = -5; o <= 5; o++) {
                    if (o === 0) continue;
                    if (this.cells[i + o * this.offs[d]] === 3) codeB += 2 * P3[digitOfIdx(o + 5)];
                }
                for (let ci = 0; ci < 2; ci++) {
                    const k = (ci * 4 + d) * this.size + i;
                    this.code[k] = codeB;
                    this.pat[k] = this.tbl[ci][codeB];
                }
            }
            this.score[i] = this.pointScore(0, i);
            this.score[this.size + i] = this.pointScore(1, i);
        }
        this.zob = new Uint32Array(2 * this.size);
        let seed = 0x9e3779b9;
        for (let k = 0; k < this.zob.length; k++) {
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            this.zob[k] = seed >>> 0;
        }
    }

    idx(p: number): number {
        return (Math.floor(p / this.n) + PAD) * this.S + (p % this.n) + PAD;
    }

    plainOf(i: number): number {
        return (Math.floor(i / this.S) - PAD) * this.n + (i % this.S) - PAD;
    }

    static fromBoard(n: number, rule: Rule, board: string): GomokuEngine {
        const e = new GomokuEngine(n, rule);
        for (let p = 0; p < n * n; p++) {
            if (board[p] === 'b') e.place(e.idx(p), BLACK);
            else if (board[p] === 'w') e.place(e.idx(p), WHITE);
        }
        return e;
    }

    pattern(ci: number, d: number, i: number): number {
        return this.pat[(ci * 4 + d) * this.size + i];
    }

    pointScore(ci: number, i: number): number {
        let fives = 0;
        let open4 = 0;
        let fours = 0;
        let open3 = 0;
        let over = 0;
        let sum = 0;
        for (let d = 0; d < 4; d++) {
            const p = this.pat[(ci * 4 + d) * this.size + i];
            if (p === PT_FIVE) fives++;
            else if (p === PT_OPEN4) open4++;
            else if (p === PT_FOUR) fours++;
            else if (p === PT_OPEN3) open3++;
            else if (p === PT_OVER) over++;
            sum += PATTERN_VALUE[p];
        }
        if (fives) return V_FIVE;
        const renjuBlack = this.rule === 'renju' && ci === 0;
        if (renjuBlack && (over || fours + open4 >= 2 || open3 >= 2)) return sum >> 1; // 可能是禁手：不加成
        if (open4 || fours >= 2 || (fours && open3)) return sum + V_WINNING;
        if (open3 >= 2) return sum + V_DOUBLE3;
        return sum;
    }

    place(i: number, c: Stone): void {
        this.update(i, c, 1);
    }

    remove(i: number): void {
        const c = this.cells[i] as Stone;
        this.update(i, c, -1);
    }

    private update(i: number, c: Stone, sign: 1 | -1): void {
        const ci = c - 1;
        const oi = 1 - ci;
        if (sign > 0) {
            this.cells[i] = c;
            this.plain[this.plainOf(i)] = c;
            this.stones++;
        } else {
            this.cells[i] = 0;
            this.plain[this.plainOf(i)] = 0;
            this.stones--;
        }
        this.hash = (this.hash ^ this.zob[ci * this.size + i]) >>> 0;
        const dirty = this.dirty;
        dirty.length = 0;
        for (let d = 0; d < 4; d++) {
            const off = this.offs[d];
            const ownBase = (ci * 4 + d) * this.size;
            const oppBase = (oi * 4 + d) * this.size;
            const tOwn = this.tbl[ci];
            const tOpp = this.tbl[oi];
            for (let o = -5; o <= 5; o++) {
                if (o === 0) continue;
                const q = i + o * off;
                if (this.cells[q] === 3) continue;
                const pw = P3[digitOfIdx(5 - o)] * sign;
                const ko = ownBase + q;
                const kp = oppBase + q;
                this.code[ko] += pw;
                this.code[kp] += 2 * pw;
                this.pat[ko] = tOwn[this.code[ko]];
                this.pat[kp] = tOpp[this.code[kp]];
                dirty.push(q);
            }
        }
        for (const q of dirty) {
            this.score[q] = this.pointScore(0, q);
            this.score[this.size + q] = this.pointScore(1, q);
        }
        const S = this.S;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.near[i + dy * S + dx] += sign;
        this.forbidCache.clear();
    }

    /** 暫時下一子、算完一定拿回來（時間到丟出例外時也一樣） */
    withMove<T>(i: number, c: Stone, f: () => T): T {
        this.place(i, c);
        try {
            return f();
        } finally {
            this.remove(i);
        }
    }

    /** 連珠黑方在 i 落子是不是禁手（先用棋型快速排除） */
    isForbidden(i: number): boolean {
        if (this.rule !== 'renju') return false;
        let fours = 0;
        let open3 = 0;
        for (let d = 0; d < 4; d++) {
            const p = this.pat[d * this.size + i];
            if (p === PT_FIVE) return false;
            if (p === PT_OVER || p === PT_OPEN4) {
                fours += 2;
                continue;
            }
            if (p === PT_FOUR) fours++;
            else if (p === PT_OPEN3) open3++;
        }
        if (fours < 2 && open3 < 2) return false;
        const hit = this.forbidCache.get(i);
        if (hit !== undefined) return hit;
        if (this.forbidMemo.size > 40_000) this.forbidMemo.clear();
        const f = forbiddenAt(this.plain, this.n, this.plainOf(i), this.forbidMemo) !== null;
        this.forbidCache.set(i, f);
        return f;
    }

    /** color 能不能合法地下在 i */
    legal(i: number, c: Stone): boolean {
        return this.cells[i] === 0 && !(c === BLACK && this.isForbidden(i));
    }

    isFive(ci: number, i: number): boolean {
        const base = ci * 4 * this.size + i;
        const s = this.size;
        return this.pat[base] === PT_FIVE || this.pat[base + s] === PT_FIVE || this.pat[base + 2 * s] === PT_FIVE || this.pat[base + 3 * s] === PT_FIVE;
    }

    /** 下在 i 會成四（衝四、活四）或更好 */
    makesFour(ci: number, i: number): boolean {
        const base = ci * 4 * this.size + i;
        const s = this.size;
        for (let d = 0; d < 4; d++) {
            const p = this.pat[base + d * s];
            if (p === PT_FOUR || p === PT_OPEN4 || p === PT_FIVE) return true;
        }
        return false;
    }

    /** 下在 i 會成活三以上（活三、衝四、活四） */
    makesThreat(ci: number, i: number): boolean {
        const base = ci * 4 * this.size + i;
        const s = this.size;
        for (let d = 0; d < 4; d++) {
            const p = this.pat[base + d * s];
            if (p === PT_OPEN3 || p === PT_FOUR || p === PT_OPEN4 || p === PT_FIVE) return true;
        }
        return false;
    }

    /** color 的成五點（最多回傳 limit 個） */
    fivePoints(c: Stone, limit = 3): number[] {
        const ci = c - 1;
        const out: number[] = [];
        const cells = this.boardCells;
        for (let k = 0; k < cells.length; k++) {
            const i = cells[k];
            if (this.cells[i] !== 0 || !this.near[i]) continue;
            if (this.isFive(ci, i)) {
                out.push(i);
                if (out.length >= limit) break;
            }
        }
        return out;
    }

    /** 有沒有「下一手就能做出必勝威脅（活四、雙四、四三）」的點 */
    hasWinningThreat(c: Stone): boolean {
        const ci = c - 1;
        const cells = this.boardCells;
        for (let k = 0; k < cells.length; k++) {
            const i = cells[k];
            if (this.cells[i] !== 0 || !this.near[i]) continue;
            const s = this.score[ci * this.size + i];
            if (s >= V_WINNING && s < V_FIVE && this.legal(i, c)) return true;
        }
        return false;
    }

    /** 局面評估（輪到 c） */
    evaluate(c: Stone): number {
        const ci = c - 1;
        const oi = 1 - ci;
        let mine = 0;
        let theirs = 0;
        let myBest = 0;
        let theirBest = 0;
        const cells = this.boardCells;
        for (let k = 0; k < cells.length; k++) {
            const i = cells[k];
            if (this.cells[i] !== 0 || !this.near[i]) continue;
            const a = this.score[ci * this.size + i];
            const b = this.score[oi * this.size + i];
            mine += a;
            theirs += b;
            if (a > myBest) myBest = a;
            if (b > theirBest) theirBest = b;
        }
        // 輪到自己：自己最好的一點最有價值；對方最好的點還能擋
        return mine - theirs + myBest - (theirBest >> 1);
    }

    private tick(): void {
        if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) throw new Timeout();
    }

    /**
     * 候選點：對方有必勝威脅（活三以上）時只看擋點和自己的衝四；否則依攻守分數取前 width 個。
     */
    candidates(c: Stone, width: number): number[] {
        const ci = c - 1;
        const oi = 1 - ci;
        const size = this.size;
        const threatened = this.hasWinningThreat((3 - c) as Stone);
        const list: number[] = [];
        const prio: number[] = [];
        const cells = this.boardCells;
        for (let k = 0; k < cells.length; k++) {
            const i = cells[k];
            if (this.cells[i] !== 0 || !this.near[i]) continue;
            const a = this.score[ci * size + i];
            const b = this.score[oi * size + i];
            if (threatened && !this.makesFour(ci, i) && !this.makesFour(oi, i) && b < V_WINNING) continue;
            if (!this.legal(i, c)) continue;
            list.push(i);
            prio.push(a + b * 0.9);
        }
        const order = list.map((_, k) => k).sort((x, y) => prio[y] - prio[x]);
        const out = order.map(k => list[k]);
        return threatened ? out : out.slice(0, width);
    }

    // ---------------- 連續衝四（VCF）、連續攻擊（VCT） ----------------

    private vcfMemo = new Map<number, boolean>();

    /** c 先下，能不能一路衝四取勝；成功時 first 是第一步 */
    vcf(c: Stone, depth: number, out?: { first: number }): boolean {
        this.tick();
        const ci = c - 1;
        const opp = (3 - c) as Stone;
        const mine = this.fivePoints(c, 1);
        if (mine.length) {
            if (out) out.first = mine[0];
            return true;
        }
        if (depth <= 0) return false;
        const theirs = this.fivePoints(opp, 2);
        let moves: number[];
        if (theirs.length >= 2) return false;
        if (theirs.length === 1) {
            const q = theirs[0];
            if (!this.makesFour(ci, q) || !this.legal(q, c)) return false;
            moves = [q];
        } else {
            moves = [];
            const cells = this.boardCells;
            for (let k = 0; k < cells.length; k++) {
                const i = cells[k];
                if (this.cells[i] !== 0 || !this.near[i]) continue;
                if (this.makesFour(ci, i) && this.legal(i, c)) moves.push(i);
            }
            moves.sort((x, y) => this.score[ci * this.size + y] - this.score[ci * this.size + x]);
        }
        const key = ((this.hash ^ (c * 0x5bd1e995)) >>> 0) * 32 + depth;
        if (!out) {
            const m = this.vcfMemo.get(key);
            if (m !== undefined) return m;
        }
        let win = false;
        for (const q of moves) {
            const ok = this.withMove(q, c, () => {
                const fives = this.fivePoints(c, 2);
                if (fives.length >= 2) return true;
                if (fives.length === 0) return false;
                const f = fives[0];
                if (!this.legal(f, opp)) return true; // 擋點是黑方禁手：擋不住
                return this.withMove(f, opp, () => this.vcf(c, depth - 1));
            });
            if (ok) {
                if (out) out.first = q;
                win = true;
                break;
            }
        }
        if (this.vcfMemo.size > 200_000) this.vcfMemo.clear();
        this.vcfMemo.set(key, win);
        return win;
    }

    /** c 先下，用活三、衝四連續攻擊能不能取勝（depth 是攻擊的步數） */
    vct(c: Stone, depth: number, vcfDepth: number, out?: { first: number }): boolean {
        this.tick();
        if (this.vcf(c, vcfDepth, out)) return true;
        if (depth <= 0) return false;
        const ci = c - 1;
        const opp = (3 - c) as Stone;
        if (this.fivePoints(opp, 1).length) return false;
        const moves: number[] = [];
        const cells = this.boardCells;
        for (let k = 0; k < cells.length; k++) {
            const i = cells[k];
            if (this.cells[i] !== 0 || !this.near[i]) continue;
            if (this.makesThreat(ci, i) && this.legal(i, c)) moves.push(i);
        }
        moves.sort((x, y) => this.score[ci * this.size + y] - this.score[ci * this.size + x]);
        for (const q of moves.slice(0, 14)) {
            const ok = this.withMove(q, c, () => this.vctDefend(c, depth - 1, vcfDepth));
            if (ok) {
                if (out) out.first = q;
                return true;
            }
        }
        return false;
    }

    /** 對方先下：不論怎麼防，c 都還能連續攻擊取勝嗎 */
    private vctDefend(c: Stone, depth: number, vcfDepth: number): boolean {
        this.tick();
        const ci = c - 1;
        const opp = (3 - c) as Stone;
        const oi = 1 - ci;
        if (this.fivePoints(opp, 1).length) return false;
        const fives = this.fivePoints(c, 2);
        let defenses: number[];
        if (fives.length >= 2) return true;
        if (fives.length === 1) {
            if (!this.legal(fives[0], opp)) return true;
            defenses = [fives[0]];
        } else {
            if (!this.hasWinningThreat(c)) return false; // 沒有威脅：對方可以自由下
            defenses = [];
            const cells = this.boardCells;
            for (let k = 0; k < cells.length; k++) {
                const i = cells[k];
                if (this.cells[i] !== 0 || !this.near[i]) continue;
                if ((this.makesFour(ci, i) || this.makesFour(oi, i) || this.score[ci * this.size + i] >= V_WINNING) && this.legal(i, opp)) defenses.push(i);
            }
            if (defenses.length > 16) return false; // 防守點太多，不當作必勝
        }
        for (const d of defenses) {
            if (!this.withMove(d, opp, () => this.vct(c, depth, vcfDepth))) return false;
        }
        return true;
    }

    // ---------------- α-β 搜尋 ----------------

    private tt = new Map<number, { depth: number; value: number; flag: 0 | 1 | 2; best: number }>();

    negamax(depth: number, alpha: number, beta: number, c: Stone, ply: number, width: number): number {
        this.tick();
        const opp = (3 - c) as Stone;
        if (this.fivePoints(c, 1).length) return WIN - ply;
        const theirs = this.fivePoints(opp, 2);
        if (theirs.length >= 2) return -(WIN - ply - 1);
        let moves: number[];
        if (theirs.length === 1) {
            if (!this.legal(theirs[0], c)) return -(WIN - ply - 1);
            moves = [theirs[0]];
        } else {
            if (depth <= 0) return this.evaluate(c);
            moves = this.candidates(c, width);
            if (!moves.length) return 0;
        }
        const key = ((this.hash ^ (c === BLACK ? 0 : 0x6c8e9cf5)) >>> 0);
        const hit = this.tt.get(key);
        if (hit && hit.depth >= depth) {
            if (hit.flag === 0) return hit.value;
            if (hit.flag === 1 && hit.value >= beta) return hit.value;
            if (hit.flag === 2 && hit.value <= alpha) return hit.value;
        }
        if (hit && moves.length > 1) {
            const k = moves.indexOf(hit.best);
            if (k > 0) {
                moves.splice(k, 1);
                moves.unshift(hit.best);
            }
        }
        const alpha0 = alpha;
        let best = -Infinity;
        let bestMove = moves[0];
        for (const m of moves) {
            const v = -this.withMove(m, c, () => this.negamax(depth - 1, -beta, -alpha, opp, ply + 1, Math.max(6, width - 2)));
            if (v > best) {
                best = v;
                bestMove = m;
            }
            if (v > alpha) alpha = v;
            if (alpha >= beta) break;
        }
        if (this.tt.size > 400_000) this.tt.clear();
        this.tt.set(key, { depth, value: best, flag: best <= alpha0 ? 2 : best >= beta ? 1 : 0, best: bestMove });
        return best;
    }
}

// ---------------------------------------------------------------------------
// 想一步
// ---------------------------------------------------------------------------

/** 回傳落子點（n*n 的索引）；沒有地方可下回傳 -1 */
export function chooseMove(input: ThinkInput, random: () => number = Math.random): number {
    const { n, rule, board, next: c, level } = input;
    const cfg = GM_LEVELS[level] ?? GM_LEVELS[2];
    const e = GomokuEngine.fromBoard(n, rule, board);
    const ci = c - 1;
    const opp = (3 - c) as Stone;
    const toPlain = (i: number) => e.plainOf(i);

    // 空盤：下天元；白方第一手：貼著黑子
    if (e.stones === 0) return ((n - 1) / 2) * n + (n - 1) / 2;
    if (e.stones === 1 && c === WHITE) {
        const b = board.indexOf('b');
        const near = (deltas: [number, number][]) =>
            deltas
                .map(([dx, dy]) => [(b % n) + dx, Math.floor(b / n) + dy])
                .filter(([x, y]) => x >= 0 && y >= 0 && x < n && y < n)
                .map(([x, y]) => y * n + x);
        const diag = near([[1, 1], [1, -1], [-1, 1], [-1, -1]]);
        const straight = near([[1, 0], [-1, 0], [0, 1], [0, -1]]);
        const pool = diag.length && random() < 0.7 ? diag : straight.length ? straight : diag;
        if (pool.length) return pool[Math.floor(random() * pool.length)];
    }

    // 1. 自己成五
    const mine = e.fivePoints(c, 1);
    if (mine.length) return toPlain(mine[0]);
    // 2. 擋對方成五（擋不住也擋一個）
    const theirs = e.fivePoints(opp, 2);
    if (theirs.length) {
        const legal = theirs.filter(i => e.legal(i, c));
        if (legal.length) return toPlain(legal[0]);
    }

    const legalAll = e.candidates(c, 999).filter(i => e.legal(i, c));
    if (!legalAll.length) {
        for (const i of e.boardCells) if (e.legal(i, c)) return toPlain(i);
        return -1;
    }

    if (level <= 1) {
        // 入門：攻守分數前幾名隨便挑；有三成機率沒注意到對方的活三
        const careless = random() < 0.3;
        const scored = legalAll.map(i => ({
            i,
            v: e.score[ci * e.size + i] + (careless ? 0 : e.score[(1 - ci) * e.size + i] * 0.9) + random() * 30,
        }));
        scored.sort((a, b) => b.v - a.v);
        const top = scored.slice(0, cfg.width);
        return toPlain(top[Math.floor(random() * top.length)].i);
    }

    e.deadline = Date.now() + cfg.timeMs;
    try {
        // 3. 自己的連續衝四
        const win = { first: -1 };
        if (e.vcf(c, cfg.vcfDepth, win) && win.first >= 0) return toPlain(win.first);
    } catch (err) {
        if (!(err instanceof Timeout)) throw err;
    }

    // 4. 對方有連續衝四：只考慮能破解的點
    let rootMoves = e.candidates(c, cfg.width + 4);
    try {
        e.deadline = Date.now() + cfg.timeMs;
        if (e.vcf(opp, cfg.vcfDepth)) {
            const safe = legalAll.slice(0, 30).filter(i => !e.withMove(i, c, () => e.vcf(opp, cfg.vcfDepth)));
            if (safe.length) rootMoves = safe;
        }
        // 5. 自己的連續攻擊（困難）
        if (cfg.vctDepth > 0) {
            const win = { first: -1 };
            e.deadline = Date.now() + cfg.timeMs * 0.4;
            if (e.vct(c, cfg.vctDepth, Math.min(cfg.vcfDepth, 10), win) && win.first >= 0 && e.legal(win.first, c)) return toPlain(win.first);
        }
    } catch (err) {
        if (!(err instanceof Timeout)) throw err;
    }

    // 6. α-β 搜尋（迭代加深）
    e.deadline = Date.now() + cfg.timeMs;
    let best = rootMoves[0] ?? legalAll[0];
    let order = rootMoves.slice(0, Math.max(cfg.width, 8));
    try {
        for (let depth = 2; depth <= cfg.maxDepth; depth += 2) {
            const scores: number[] = [];
            let alpha = -Infinity;
            let iterBest = order[0];
            for (const m of order) {
                let v = -e.withMove(m, c, () => e.negamax(depth - 1, -Infinity, -alpha, opp, 1, cfg.width));
                if (cfg.noise) v += Math.floor(random() * cfg.noise);
                scores.push(v);
                if (v > alpha) {
                    alpha = v;
                    iterBest = m;
                }
            }
            best = iterBest;
            if (alpha >= WIN - 100) break; // 找到必勝
            order = order.map((m, k) => ({ m, v: scores[k] })).sort((a, b) => b.v - a.v).map(x => x.m);
        }
    } catch (err) {
        if (!(err instanceof Timeout)) throw err;
    }
    return toPlain(best);
}

/** 局面評估（給電腦決定要不要接受和棋）：輪到 c 的一方看，正數有利 */
export function evaluateBoard(input: Omit<ThinkInput, 'level'>): number {
    const e = GomokuEngine.fromBoard(input.n, input.rule, input.board);
    return e.evaluate(input.next);
}
