/*
 * 暗棋電腦的搜尋。只用公開資訊：盤面上翻開的棋子、被吃掉的棋子、還沒翻開的各種棋子還剩幾顆；
 * 從來不看暗子底下是什麼（呼叫端根本沒有把暗子的身分傳進來）。
 *
 * 走子用 alpha-beta（迭代加深、置換表、殺手著法、只看吃子的靜止搜尋）。
 * 翻子是機率事件：在根節點把每一格、每一種可能翻出的棋子都搜一遍，依剩下的數量加權平均；
 * 搜尋樹裡面則把「翻一顆棋」當成盤面不變、換對方走（等於讓一手），因為雙方隨時都能翻棋。
 */

/** 格子內容：0 空格、1～7 紅方（兵 1 炮 2 傌 3 俥 4 相 5 仕 6 帥 7）、9～15 黑方（加 8）、16 暗子 */
export const CODE_HIDDEN = 16;
const P = 1;
const C = 2;
const K = 7;

const LETTER_RANK: Record<string, number> = { P: 1, C: 2, N: 3, R: 4, M: 5, G: 6, K: 7 };
const RANK_LETTER = ['', 'P', 'C', 'N', 'R', 'M', 'G', 'K'];

export function codeOf(ch: string): number {
    if (ch === '.') return 0;
    if (ch === '?') return CODE_HIDDEN;
    const r = LETTER_RANK[ch.toUpperCase()] ?? 0;
    return ch >= 'a' && ch <= 'z' ? r + 8 : r;
}
export const letterOf = (code: number) => (code >= 9 ? RANK_LETTER[code - 8].toLowerCase() : RANK_LETTER[code]);

const colorOfCode = (code: number) => code >> 3; // 1～7 → 0，9～15 → 1
const rankOfCode = (code: number) => code & 7;

const ROWS = 8;
const COLS = 4;
const N = 32;
const NEAR: number[][] = [];
const RAY: number[][][] = [];
const DIST: number[][] = [];
for (let sq = 0; sq < N; sq++) {
    const r = (sq / COLS) | 0;
    const c = sq % COLS;
    const near: number[] = [];
    const rays: number[][] = [];
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ray: number[] = [];
        for (let rr = r + dr, cc = c + dc; rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS; rr += dr, cc += dc) ray.push(rr * COLS + cc);
        if (ray.length) {
            near.push(ray[0]);
            rays.push(ray);
        }
    }
    NEAR.push(near);
    RAY.push(rays);
    DIST.push(Array.from({ length: N }, (_, o) => Math.abs(r - ((o / COLS) | 0)) + Math.abs(c - (o % COLS))));
}

/** 走一步能不能吃：CAN[a][b]（a、b 是翻開的棋子） */
const CAN: boolean[][] = [];
for (let a = 0; a <= 16; a++) {
    CAN.push([]);
    for (let b = 0; b <= 16; b++) {
        let ok = false;
        const ra = rankOfCode(a);
        const rb = rankOfCode(b);
        if (a >= 1 && a <= 15 && b >= 1 && b <= 15 && ra && rb && colorOfCode(a) !== colorOfCode(b)) {
            if (ra === C) ok = false;
            else if (ra === K && rb === P) ok = false;
            else if (ra === P && rb === K) ok = true;
            else ok = ra >= rb;
        }
        CAN[a].push(ok);
    }
}

// ---------- 雜湊 ----------

let seed = 0x9e3779b9;
const rnd32 = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
};
const Z_LO = Array.from({ length: N * 17 }, rnd32);
const Z_HI = Array.from({ length: N * 17 }, rnd32);
const SIDE_LO = rnd32();
const SIDE_HI = rnd32();

/** 盤面字串＋輪到哪一色 → 雜湊（判重複局面用） */
export function hashBoard(board: string, side: number): [number, number] {
    let lo = side ? SIDE_LO : 0;
    let hi = side ? SIDE_HI : 0;
    for (let sq = 0; sq < N; sq++) {
        const code = codeOf(board[sq]);
        if (code) {
            lo ^= Z_LO[sq * 17 + code];
            hi ^= Z_HI[sq * 17 + code];
        }
    }
    return [lo >>> 0, hi >>> 0];
}

// ---------- 評估 ----------

export const WIN = 100_000;
const INF = 1_000_000;

/** 依雙方還活著的棋子算出每種棋子現在值多少 */
function pieceValues(alive: Int8Array, total: number): number[] {
    const v = new Array<number>(16).fill(0);
    for (const color of [0, 1]) {
        const base = color * 8;
        const opp = (1 - color) * 8;
        // 帥：怕對方的兵；兵：對方的帥還在才多值一些
        v[base + K] = Math.max(260, 560 - 50 * alive[opp + P]);
        v[base + 6] = 300;
        v[base + 5] = 170;
        v[base + 4] = 100;
        v[base + 3] = 60;
        // 炮：棋子越少越難找炮架
        v[base + C] = total >= 14 ? 240 : 240 * (0.5 + 0.5 * Math.max(0, total - 3) / 11);
        v[base + P] = 32 + (alive[opp + K] > 0 ? 34 : 0);
    }
    return v;
}

export interface SearchState {
    board: Int8Array;
    /** 每種棋子還活著幾顆（翻開的＋還蓋著的） */
    alive: Int8Array;
    /** 還蓋著的各種棋子幾顆、總共幾顆 */
    hidden: Int8Array;
    hiddenTotal: number;
    side: number;
    lo: number;
    hi: number;
}

/** 從輪到的一方來看的分數 */
export function evaluate(st: SearchState): number {
    const { board, alive } = st;
    let total = 0;
    for (let c = 1; c <= 15; c++) total += alive[c];
    const v = pieceValues(alive, total);
    let score = 0;
    for (let c = 1; c <= 15; c++) if (alive[c]) score += (colorOfCode(c) === 0 ? 1 : -1) * alive[c] * v[c];
    // 追得到的棋子靠近一點、會被吃的棋子離遠一點（炮的威脅看直線，這裡不算）
    for (let a = 0; a < N; a++) {
        const ca = board[a];
        if (ca === 0 || ca === CODE_HIDDEN || colorOfCode(ca) !== 0 || rankOfCode(ca) === C) continue;
        for (let b = 0; b < N; b++) {
            const cb = board[b];
            if (cb === 0 || cb === CODE_HIDDEN || colorOfCode(cb) !== 1 || rankOfCode(cb) === C) continue;
            const ab = CAN[ca][cb];
            const ba = CAN[cb][ca];
            if (ab === ba) continue;
            const d = DIST[a][b];
            score += ab ? (0.07 * v[cb]) / d : -(0.07 * v[ca]) / d;
        }
    }
    return st.side === 0 ? score : -score;
}

// ---------- 走法 ----------

/** 走法編碼 from*32+to；讓一手（翻棋）是 -1 */
const PASS = -1;

function genMoves(st: SearchState, capturesOnly: boolean, out: number[]): void {
    const { board, side } = st;
    for (let from = 0; from < N; from++) {
        const p = board[from];
        if (p === 0 || p === CODE_HIDDEN || colorOfCode(p) !== side) continue;
        for (const to of NEAR[from]) {
            const t = board[to];
            if (t === 0) {
                if (!capturesOnly) out.push(from * 32 + to);
            } else if (CAN[p][t]) out.push(from * 32 + to);
        }
        if (rankOfCode(p) === C) {
            for (const ray of RAY[from]) {
                let screen = false;
                for (const sq of ray) {
                    const t = board[sq];
                    if (t === 0) continue;
                    if (!screen) {
                        screen = true;
                        continue;
                    }
                    if (t !== CODE_HIDDEN && colorOfCode(t) !== side) out.push(from * 32 + sq);
                    break;
                }
            }
        }
    }
}

function make(st: SearchState, move: number): number {
    const from = move >> 5;
    const to = move & 31;
    const p = st.board[from];
    const t = st.board[to];
    if (t) {
        st.alive[t]--;
        st.lo ^= Z_LO[to * 17 + t];
        st.hi ^= Z_HI[to * 17 + t];
    }
    st.lo ^= Z_LO[from * 17 + p] ^ Z_LO[to * 17 + p] ^ SIDE_LO;
    st.hi ^= Z_HI[from * 17 + p] ^ Z_HI[to * 17 + p] ^ SIDE_HI;
    st.board[to] = p;
    st.board[from] = 0;
    st.side ^= 1;
    return t;
}

function unmake(st: SearchState, move: number, captured: number): void {
    const from = move >> 5;
    const to = move & 31;
    const p = st.board[to];
    st.side ^= 1;
    st.board[from] = p;
    st.board[to] = captured;
    st.lo ^= Z_LO[from * 17 + p] ^ Z_LO[to * 17 + p] ^ SIDE_LO;
    st.hi ^= Z_HI[from * 17 + p] ^ Z_HI[to * 17 + p] ^ SIDE_HI;
    if (captured) {
        st.alive[captured]++;
        st.lo ^= Z_LO[to * 17 + captured];
        st.hi ^= Z_HI[to * 17 + captured];
    }
}

function passTurn(st: SearchState) {
    st.side ^= 1;
    st.lo ^= SIDE_LO;
    st.hi ^= SIDE_HI;
}

const sideAlive = (st: SearchState, side: number) => {
    let n = 0;
    for (let r = 1; r <= 7; r++) n += st.alive[side * 8 + r];
    return n;
};

// ---------- 搜尋 ----------

interface TTEntry {
    hi: number;
    depth: number;
    flag: 0 | 1 | 2; // 0 精確、1 下限、2 上限
    score: number;
    move: number;
}

export interface SearchContext {
    st: SearchState;
    tt: Map<number, TTEntry>;
    deadline: number;
    nodes: number;
    stopped: boolean;
    /** 對局中這段沒有翻子吃子的期間出現過的局面（雜湊 lo → hi） */
    seen: Map<number, number>;
    /** 對局已經連續幾步沒有翻子吃子 */
    quiet: number;
    quietLimit: number;
    killers: number[][];
    /** 搜尋路徑上的局面（判重複） */
    path: { lo: number; hi: number; irreversible: boolean }[];
    now: () => number;
}

function repeated(ctx: SearchContext): boolean {
    const { st, path } = ctx;
    // 路徑上（同一段沒有吃子、讓一手的期間）出現過
    for (let i = path.length - 1; i >= 0; i--) {
        const p = path[i];
        if (p.irreversible) return false;
        if (p.lo === st.lo && p.hi === st.hi) return true;
    }
    // 對局裡出現過（路徑上一直沒有吃子、讓一手才算）
    return ctx.seen.get(st.lo) === st.hi;
}

function quiesce(ctx: SearchContext, alpha: number, beta: number, ply: number): number {
    const { st } = ctx;
    ctx.nodes++;
    if (sideAlive(st, st.side) === 0) return -WIN + ply;
    const stand = evaluate(st);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const moves: number[] = [];
    genMoves(st, true, moves);
    // 先吃大的、用小的吃
    moves.sort((a, b) => mvvLva(st, b) - mvvLva(st, a));
    for (const m of moves) {
        const cap = make(st, m);
        const score = -quiesce(ctx, -beta, -alpha, ply + 1);
        unmake(st, m, cap);
        if (score >= beta) return score;
        if (score > alpha) alpha = score;
    }
    return alpha;
}

const mvvLva = (st: SearchState, m: number) => {
    const t = st.board[m & 31];
    if (!t) return 0;
    return rankOfCode(t) * 16 - rankOfCode(st.board[m >> 5]) + (rankOfCode(t) === K ? 40 : 0);
};

function negamax(ctx: SearchContext, depth: number, alpha: number, beta: number, ply: number, quiet: number): number {
    const { st } = ctx;
    if ((++ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) ctx.stopped = true;
    if (ctx.stopped) return 0;
    if (sideAlive(st, st.side) === 0) return -WIN + ply;
    if (ply > 0 && repeated(ctx)) return 0;
    if (ctx.quiet + quiet >= ctx.quietLimit) return 0;
    if (depth <= 0) return quiesce(ctx, alpha, beta, ply);

    const alpha0 = alpha;
    const entry = ctx.tt.get(st.lo);
    let ttMove = -2;
    if (entry && entry.hi === st.hi) {
        ttMove = entry.move;
        if (entry.depth >= depth && ply > 0) {
            if (entry.flag === 0) return entry.score;
            if (entry.flag === 1 && entry.score >= beta) return entry.score;
            if (entry.flag === 2 && entry.score <= alpha) return entry.score;
        }
    }

    const moves: number[] = [];
    genMoves(st, false, moves);
    const canPass = st.hiddenTotal > 0;
    if (!moves.length && !canPass) return -WIN + ply; // 無棋可走判負
    const killers = ctx.killers[ply] ?? (ctx.killers[ply] = [-2, -2]);
    const order = (m: number) => (m === ttMove ? 1e6 : st.board[m & 31] ? 1e5 + mvvLva(st, m) : m === killers[0] ? 9e4 : m === killers[1] ? 8e4 : 0);
    moves.sort((a, b) => order(b) - order(a));
    if (canPass) moves.push(PASS);
    if (ttMove === PASS && canPass) {
        moves.pop();
        moves.unshift(PASS);
    }

    let best = -INF;
    let bestMove = moves[0];
    for (const m of moves) {
        let score: number;
        ctx.path.push({ lo: st.lo, hi: st.hi, irreversible: false });
        if (m === PASS) {
            ctx.path[ctx.path.length - 1].irreversible = true;
            passTurn(st);
            score = -negamax(ctx, depth - 1, -beta, -alpha, ply + 1, 0);
            passTurn(st);
        } else {
            const cap = make(st, m);
            if (cap) ctx.path[ctx.path.length - 1].irreversible = true;
            score = -negamax(ctx, depth - 1, -beta, -alpha, ply + 1, cap ? 0 : quiet + 1);
            unmake(st, m, cap);
        }
        ctx.path.pop();
        if (ctx.stopped) return 0;
        if (score > best) {
            best = score;
            bestMove = m;
        }
        if (score > alpha) alpha = score;
        if (alpha >= beta) {
            if (m !== PASS && !st.board[m & 31]) {
                killers[1] = killers[0];
                killers[0] = m;
            }
            break;
        }
    }
    if (ctx.tt.size > 400_000) ctx.tt.clear();
    ctx.tt.set(st.lo, { hi: st.hi, depth, flag: best <= alpha0 ? 2 : best >= beta ? 1 : 0, score: best, move: bestMove });
    return best;
}

// ---------- 根節點 ----------

export interface AiView {
    /** 盤面（暗子是 '?'） */
    board: string;
    /** 電腦執哪一色（0 紅 1 黑） */
    color: number;
    /** 被吃掉的棋子（雙方，公開資訊） */
    captured: string;
    /** 對局已經連續幾步沒有翻子吃子 */
    quiet: number;
    quietLimit: number;
    /** 這段沒有翻子吃子的期間出現過的局面（盤面字串＋輪到誰），判重複用 */
    seen: { board: string; side: number }[];
}

export interface AiLevel {
    /** 走子搜尋的時間上限、最深幾層 */
    timeMs: number;
    maxDepth: number;
    /** 翻子之後再往下搜幾層 */
    flipDepth: number;
    /** 分數加上的隨機起伏 */
    noise: number;
    /** 有多少機率在前幾名裡隨便挑一個（入門程度會犯錯） */
    sloppy: number;
}

export const DC_LEVELS: Record<number, AiLevel> = {
    1: { timeMs: 150, maxDepth: 1, flipDepth: 0, noise: 70, sloppy: 0.25 },
    2: { timeMs: 450, maxDepth: 4, flipDepth: 1, noise: 18, sloppy: 0 },
    3: { timeMs: 1300, maxDepth: 14, flipDepth: 2, noise: 3, sloppy: 0 },
};

export interface Candidate {
    from: number;
    to: number;
    score: number;
}

export function buildState(view: AiView): SearchState {
    const board = new Int8Array(N);
    const alive = new Int8Array(17);
    const hidden = new Int8Array(17);
    // 整副棋：每色帥 1、仕相俥傌炮各 2、兵 5
    const full = [0, 5, 2, 2, 2, 2, 2, 1];
    for (let r = 1; r <= 7; r++) {
        hidden[r] = full[r];
        hidden[r + 8] = full[r];
    }
    let hiddenTotal = 0;
    for (let sq = 0; sq < N; sq++) {
        const code = codeOf(view.board[sq]);
        board[sq] = code;
        if (code === CODE_HIDDEN) hiddenTotal++;
        else if (code) hidden[code]--;
    }
    for (const ch of view.captured) {
        const code = codeOf(ch);
        if (code > 0 && code < CODE_HIDDEN) hidden[code]--;
    }
    for (let c = 1; c <= 15; c++) {
        if (hidden[c] < 0) hidden[c] = 0;
        let onBoard = 0;
        for (let sq = 0; sq < N; sq++) if (board[sq] === c) onBoard++;
        alive[c] = onBoard + hidden[c];
    }
    const [lo, hi] = hashBoard(view.board, view.color);
    return { board, alive, hidden, hiddenTotal, side: view.color, lo, hi };
}

/**
 * 算出每一個候選的分數（從電腦這一方來看）：翻子是期望值、走子是搜尋分數。
 * 回傳依分數由高到低排好的清單。
 */
export function scoreCandidates(view: AiView, level: AiLevel, now: () => number = Date.now): Candidate[] {
    const st = buildState(view);
    const seen = new Map<number, number>();
    for (const p of view.seen) {
        const [lo, hi] = hashBoard(p.board, p.side);
        seen.set(lo, hi);
    }
    const start = now();
    const ctx: SearchContext = {
        st,
        tt: new Map(),
        deadline: start + level.timeMs * 4, // 翻子的期望值一定算完（另外有上限保護）
        nodes: 0,
        stopped: false,
        seen,
        quiet: view.quiet,
        quietLimit: view.quietLimit,
        killers: [],
        path: [],
        now,
    };
    const out: Candidate[] = [];

    // 翻子：每一格、每一種可能翻出來的棋子都搜一遍，依機率加權
    if (st.hiddenTotal > 0) {
        for (let sq = 0; sq < N; sq++) {
            if (st.board[sq] !== CODE_HIDDEN) continue;
            let expected = 0;
            for (let code = 1; code <= 15; code++) {
                const n = st.hidden[code];
                if (!n) continue;
                const prob = n / st.hiddenTotal;
                st.board[sq] = code;
                st.hidden[code]--;
                st.hiddenTotal--;
                st.lo ^= Z_LO[sq * 17 + code] ^ Z_LO[sq * 17 + CODE_HIDDEN];
                st.hi ^= Z_HI[sq * 17 + code] ^ Z_HI[sq * 17 + CODE_HIDDEN];
                passTurn(st);
                ctx.path = [{ lo: 0, hi: 0, irreversible: true }];
                const saveSeen = ctx.seen;
                ctx.seen = new Map();
                const v = -negamax(ctx, level.flipDepth, -INF, INF, 1, 0);
                ctx.seen = saveSeen;
                passTurn(st);
                st.lo ^= Z_LO[sq * 17 + code] ^ Z_LO[sq * 17 + CODE_HIDDEN];
                st.hi ^= Z_HI[sq * 17 + code] ^ Z_HI[sq * 17 + CODE_HIDDEN];
                st.hiddenTotal++;
                st.hidden[code]++;
                st.board[sq] = CODE_HIDDEN;
                expected += prob * v;
                if (ctx.stopped) break;
            }
            if (ctx.stopped) {
                // 超過時間上限（不該發生）：剩下的格子用靜態分數
                ctx.stopped = false;
                ctx.deadline = now() + level.timeMs;
            }
            out.push({ from: sq, to: sq, score: expected });
        }
    }

    // 走子：迭代加深
    const moves: number[] = [];
    genMoves(st, false, moves);
    if (moves.length) {
        ctx.deadline = Math.max(now(), start) + level.timeMs;
        let scores = new Map<number, number>();
        for (let depth = 1; depth <= level.maxDepth; depth++) {
            const next = new Map<number, number>();
            // 上一層最好的先搜
            const ordered = [...moves].sort((a, b) => (scores.get(b) ?? -INF) - (scores.get(a) ?? -INF));
            for (const m of ordered) {
                ctx.path = [{ lo: st.lo, hi: st.hi, irreversible: false }];
                const cap = make(st, m);
                if (cap) ctx.path[0].irreversible = true;
                const v = -negamax(ctx, depth - 1, -INF, INF, 1, cap ? 0 : 1);
                unmake(st, m, cap);
                if (ctx.stopped) break;
                next.set(m, v);
            }
            if (ctx.stopped && depth > 1) break;
            scores = next;
            if (ctx.stopped) break;
            // 已經找到必勝或必敗就不用再深
            const top = Math.max(...scores.values());
            if (Math.abs(top) > WIN - 1000) break;
        }
        for (const m of moves) out.push({ from: m >> 5, to: m & 31, score: scores.get(m) ?? -INF });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
}

/** 靜態評估（電腦這一方來看），電腦決定要不要接受和棋用 */
export function staticScore(view: AiView): number {
    return evaluate(buildState(view));
}
