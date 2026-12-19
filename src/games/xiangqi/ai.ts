/*
 * 象棋電腦：迭代加深的 alpha-beta 搜尋（置換表、靜態搜尋、殺手步、歷史表、空著裁剪）。
 * 估值 = 子力 + 位置分；長將（一方連續將軍造成重複局面）在搜尋裡直接當成輸棋，避免電腦犯規。
 * 在瀏覽器裡由 Web Worker 執行（ai.worker.ts），不會卡住畫面；Node 測試可以直接呼叫。
 */
import {
    ADVISOR, BISHOP, CANNON, KING, KNIGHT, PAWN, RED, ROOK, colorOf, doMove, fileOf, findKing, inCheck, isAttacked, parseFen, pseudoMoves,
    rankOf, typeOf, undoMove, type Move
} from './board';

const MATE = 30000;
/** 規則判勝負（長將）的分數：比將死小，比任何子力大 */
const RULE_WIN = 20000;
const INF = 32000;

/** 子力（兵過河後的加分放在位置分裡） */
const VALUE = [0, 0, 200, 200, 420, 900, 460, 100];
/** 吃子排序用（將帥最大） */
const ORDER_VALUE = [0, 9000, 200, 200, 420, 900, 460, 100];

// ---------- 位置分（紅方視角，sq 用紅方的座標；黑方鏡像） ----------

const CENTER = [0, 2, 5, 9, 12, 9, 5, 2, 0];
function buildPst(fn: (f: number, r: number) => number): Int16Array {
    const t = new Int16Array(90);
    for (let r = 0; r < 10; r++) for (let f = 0; f < 9; f++) t[r * 9 + f] = fn(f, r);
    return t;
}
const PST: Int16Array[] = [];
PST[KING] = buildPst((f, r) => (r === 9 ? 6 : r === 8 ? -4 : -14) + (f === 4 ? 4 : -6));
PST[ADVISOR] = buildPst((f, r) => (f === 4 && r === 8 ? 10 : r === 9 ? 4 : 0));
PST[BISHOP] = buildPst((f, r) => (f === 4 && r === 7 ? 10 : (f === 2 || f === 6) && r === 9 ? 6 : f === 0 || f === 8 ? -4 : 2));
PST[KNIGHT] = buildPst((f, r) => {
    const adv = [2, 18, 26, 26, 22, 16, 10, 4, 0, -10][r];
    const edge = f === 0 || f === 8 ? -14 : f === 1 || f === 7 ? -2 : 4;
    // 臥槽、掛角：逼近對方九宮的好位置
    const attack = ((f === 2 || f === 6) && r === 1) || ((f === 3 || f === 5) && r === 2) ? 16 : 0;
    return adv + edge + CENTER[f] / 2 + attack;
});
PST[ROOK] = buildPst((f, r) => {
    const adv = [10, 14, 16, 14, 12, 10, 8, 4, 2, -4][r];
    const file = f === 3 || f === 5 ? 8 : f === 4 ? 4 : f === 0 || f === 8 ? -4 : 0;
    return adv + file;
});
PST[CANNON] = buildPst((f, r) => {
    let v = 0;
    if (f === 4) v += r === 7 ? 22 : 10; // 中炮
    if (r === 0) v += 8; // 沉底炮
    if (r === 2 || r === 3) v += 4;
    if (f === 0 || f === 8) v -= 6;
    return v;
});
PST[PAWN] = buildPst((f, r) => {
    if (r >= 6) return 0;
    if (r === 5) return 6;
    const base = [12, 56, 62, 50, 34][r];
    const center = f === 4 ? 16 : f === 3 || f === 5 ? 12 : f === 2 || f === 6 ? 6 : 0;
    return base + (r === 0 ? 0 : center);
});

const mirror = (sq: number) => (9 - rankOf(sq)) * 9 + fileOf(sq);
/** 某顆棋子在某格的分數（紅方視角，正數對紅方有利） */
function pieceScore(code: number, sq: number): number {
    const type = typeOf(code);
    if (colorOf(code) === RED) return VALUE[type] + PST[type][sq];
    return -(VALUE[type] + PST[type][mirror(sq)]);
}

// ---------- 雜湊（Zobrist） ----------

let seed = 0x9e3779b9;
const rand32 = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
};
const Z_LO = new Uint32Array(16 * 90);
const Z_HI = new Uint32Array(16 * 90);
for (let i = 0; i < 16 * 90; i++) {
    Z_LO[i] = rand32();
    Z_HI[i] = rand32();
}
const SIDE_LO = rand32();
const SIDE_HI = rand32();

export function hashOf(board: Int8Array, side: number): [number, number] {
    let lo = 0;
    let hi = 0;
    for (let sq = 0; sq < 90; sq++) {
        const c = board[sq];
        if (c) {
            lo ^= Z_LO[c * 90 + sq];
            hi ^= Z_HI[c * 90 + sq];
        }
    }
    if (side) {
        lo ^= SIDE_LO;
        hi ^= SIDE_HI;
    }
    return [lo >>> 0, hi >>> 0];
}

// ---------- 置換表 ----------

const TT_BITS = 19;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;
const ttLo = new Uint32Array(TT_SIZE);
const ttHi = new Uint32Array(TT_SIZE);
const ttDepth = new Int8Array(TT_SIZE);
const ttScore = new Int16Array(TT_SIZE);
const ttFlag = new Uint8Array(TT_SIZE); // 0 空、1 精確、2 下限、3 上限
const ttMove = new Uint16Array(TT_SIZE);
const EXACT = 1;
const LOWER = 2;
const UPPER = 3;

const encode = (m: Move) => m.from * 90 + m.to + 1;

// ---------- 搜尋 ----------

export interface SearchOptions {
    /** 最多想幾毫秒 */
    timeMs: number;
    maxDepth: number;
    /** 根節點每一步加上 0～noise 的亂數（棋力較低的等級會選到不是最好的棋） */
    noise: number;
    /** 這盤之前的局面雜湊（判斷重複局面用），最後一個是現在的局面 */
    history?: { lo: number; check: boolean }[];
    random?: () => number;
    /** 和棋對自己的扣分（局面差不多時避免太早和棋） */
    contempt?: number;
    /** 根節點只考慮這些步（排除會犯長將、長捉的步） */
    only?: Move[];
}

export interface SearchResult {
    move: Move | null;
    score: number;
    depth: number;
    nodes: number;
}

class Searcher {
    board: Int8Array;
    side: number;
    lo: number;
    hi: number;
    score: number; // 紅方視角的估值
    nodes = 0;
    stop = false;
    deadline: number;
    killers: Uint16Array;
    historyTable = new Int32Array(90 * 90);
    /** 搜尋路徑上每一層的局面雜湊、是否被將（前面接著這盤棋的歷史） */
    pathLo: number[] = [];
    pathCheck: boolean[] = [];
    base = 0;
    /** 空著之前的局面不能拿來比重複（空著不是真的一步） */
    barrier = 0;
    /** 和棋對根節點那一方的扣分 */
    contempt = 0;

    constructor(board: Int8Array, side: number, deadline: number, history: { lo: number; check: boolean }[]) {
        this.board = board;
        this.side = side;
        [this.lo, this.hi] = hashOf(board, side);
        this.score = 0;
        for (let sq = 0; sq < 90; sq++) if (board[sq]) this.score += pieceScore(board[sq], sq);
        this.deadline = deadline;
        this.killers = new Uint16Array(128 * 2);
        // 歷史局面（不含現在這一個）放在路徑前面
        for (const h of history.slice(0, -1)) {
            this.pathLo.push(h.lo);
            this.pathCheck.push(h.check);
        }
        this.base = this.pathLo.length;
        this.pathLo.push(this.lo);
        this.pathCheck.push(inCheck(board, side));
    }

    evaluate(): number {
        return this.side === RED ? this.score : -this.score;
    }

    make(m: Move): number {
        const b = this.board;
        const code = b[m.from];
        const captured = b[m.to];
        this.lo ^= Z_LO[code * 90 + m.from] ^ Z_LO[code * 90 + m.to] ^ SIDE_LO;
        this.hi ^= Z_HI[code * 90 + m.from] ^ Z_HI[code * 90 + m.to] ^ SIDE_HI;
        this.score += pieceScore(code, m.to) - pieceScore(code, m.from);
        if (captured) {
            this.lo ^= Z_LO[captured * 90 + m.to];
            this.hi ^= Z_HI[captured * 90 + m.to];
            this.score -= pieceScore(captured, m.to);
        }
        doMove(b, m);
        this.side ^= 1;
        this.lo >>>= 0;
        this.hi >>>= 0;
        return captured;
    }

    unmake(m: Move, captured: number) {
        const b = this.board;
        undoMove(b, m, captured);
        const code = b[m.from];
        this.side ^= 1;
        this.lo ^= Z_LO[code * 90 + m.from] ^ Z_LO[code * 90 + m.to] ^ SIDE_LO;
        this.hi ^= Z_HI[code * 90 + m.from] ^ Z_HI[code * 90 + m.to] ^ SIDE_HI;
        this.score -= pieceScore(code, m.to) - pieceScore(code, m.from);
        if (captured) {
            this.lo ^= Z_LO[captured * 90 + m.to];
            this.hi ^= Z_HI[captured * 90 + m.to];
            this.score += pieceScore(captured, m.to);
        }
        this.lo >>>= 0;
        this.hi >>>= 0;
    }

    /** 重複局面：長將的一方輸，其他情況算和（0） */
    repetition(ply: number): number | null {
        const n = this.pathLo.length - 1;
        const h = this.pathLo[n];
        for (let d = 4; d <= 80 && n - d >= this.barrier; d += 2) {
            if (this.pathLo[n - d] !== h) continue;
            // 現在輪到的一方：對手造成的局面是 n, n-2, ...；自己造成的是 n-1, n-3, ...
            let oppAllCheck = true;
            let meAllCheck = true;
            for (let k = 0; k < d; k++) {
                const chk = this.pathCheck[n - k];
                if (k % 2 === 0) oppAllCheck &&= chk;
                else meAllCheck &&= chk;
            }
            if (oppAllCheck && !meAllCheck) return RULE_WIN - ply;
            if (meAllCheck && !oppAllCheck) return -(RULE_WIN - ply);
            // 和棋：對根節點那一方稍微不利（輪到根節點那一方時是負的）
            return ply % 2 === 0 ? -this.contempt : this.contempt;
        }
        return null;
    }

    timeUp(): boolean {
        if ((++this.nodes & 2047) === 0 && Date.now() > this.deadline) this.stop = true;
        return this.stop;
    }

    orderMoves(moves: Move[], ttBest: number, ply: number): Move[] {
        const b = this.board;
        const k1 = this.killers[ply * 2];
        const k2 = this.killers[ply * 2 + 1];
        const keyed = moves.map(m => {
            const code = encode(m);
            let key: number;
            if (code === ttBest) key = 1e9;
            else if (b[m.to]) key = 1e8 + ORDER_VALUE[typeOf(b[m.to])] * 16 - ORDER_VALUE[typeOf(b[m.from])] / 16;
            else if (code === k1) key = 9e7;
            else if (code === k2) key = 8e7;
            else key = this.historyTable[m.from * 90 + m.to];
            return { m, key };
        });
        keyed.sort((a, c) => c.key - a.key);
        return keyed.map(x => x.m);
    }

    quiesce(alpha: number, beta: number, ply: number): number {
        if (this.timeUp()) return 0;
        const me = this.side;
        const checked = this.pathCheck[this.pathLo.length - 1];
        if (!checked) {
            const stand = this.evaluate();
            if (stand >= beta) return stand;
            if (stand > alpha) alpha = stand;
        }
        if (ply > 60) return this.evaluate();
        const moves = checked ? pseudoMoves(this.board, me) : pseudoMoves(this.board, me, [], true);
        const ordered = this.orderMoves(moves, 0, Math.min(ply, 127));
        let best = checked ? -MATE + ply : alpha;
        let legal = 0;
        for (const m of ordered) {
            const captured = this.make(m);
            if (inCheck(this.board, me)) {
                this.unmake(m, captured);
                continue;
            }
            legal++;
            this.pathLo.push(this.lo);
            this.pathCheck.push(inCheck(this.board, this.side));
            const score = -this.quiesce(-beta, -alpha, ply + 1);
            this.pathLo.pop();
            this.pathCheck.pop();
            this.unmake(m, captured);
            if (this.stop) return 0;
            if (score > best) best = score;
            if (score > alpha) alpha = score;
            if (alpha >= beta) break;
        }
        if (checked && legal === 0) return -MATE + ply;
        return checked ? best : alpha;
    }

    search(depth: number, alpha: number, beta: number, ply: number, allowNull: boolean): number {
        if (this.timeUp()) return 0;
        if (ply > 0) {
            const rep = this.repetition(ply);
            if (rep !== null) return rep;
        }
        const me = this.side;
        const checked = this.pathCheck[this.pathLo.length - 1];
        if (checked && ply < 40) depth++;
        if (depth <= 0) return this.quiesce(alpha, beta, ply);
        // 將死距離裁剪
        alpha = Math.max(alpha, -MATE + ply);
        beta = Math.min(beta, MATE - ply - 1);
        if (alpha >= beta) return alpha;

        const idx = this.lo & TT_MASK;
        let ttBest = 0;
        if (ttFlag[idx] && ttLo[idx] === this.lo && ttHi[idx] === this.hi) {
            ttBest = ttMove[idx];
            if (ply > 0 && ttDepth[idx] >= depth) {
                let s = ttScore[idx];
                if (s > MATE - 200) s -= ply;
                else if (s < -MATE + 200) s += ply;
                const flag = ttFlag[idx];
                if (flag === EXACT || (flag === LOWER && s >= beta) || (flag === UPPER && s <= alpha)) return s;
            }
        }

        // 空著裁剪：讓對方連走兩步仍然不怕，這個分支多半不用細算
        if (allowNull && !checked && depth >= 3 && ply > 0 && beta < MATE - 200 && this.bigPieces(me) >= 2) {
            this.side ^= 1;
            this.lo = (this.lo ^ SIDE_LO) >>> 0;
            this.hi = (this.hi ^ SIDE_HI) >>> 0;
            this.pathLo.push(this.lo);
            this.pathCheck.push(false);
            const savedBarrier = this.barrier;
            this.barrier = this.pathLo.length - 1;
            const score = -this.search(depth - 3, -beta, -beta + 1, ply + 1, false);
            this.barrier = savedBarrier;
            this.pathLo.pop();
            this.pathCheck.pop();
            this.side ^= 1;
            this.lo = (this.lo ^ SIDE_LO) >>> 0;
            this.hi = (this.hi ^ SIDE_HI) >>> 0;
            if (this.stop) return 0;
            if (score >= beta) return beta;
        }

        const moves = this.orderMoves(pseudoMoves(this.board, me), ttBest, Math.min(ply, 127));
        const alphaStart = alpha;
        let best = -INF;
        let bestCode = 0;
        let legal = 0;
        for (const m of moves) {
            const captured = this.make(m);
            if (inCheck(this.board, me)) {
                this.unmake(m, captured);
                continue;
            }
            legal++;
            this.pathLo.push(this.lo);
            this.pathCheck.push(inCheck(this.board, this.side));
            let score: number;
            if (legal === 1) score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
            else {
                // 晚出現的安靜步先用淺一點的深度試，看起來不錯再正常搜
                const reduce = depth >= 3 && legal > 4 && !captured && !checked && !this.pathCheck[this.pathLo.length - 1] ? 1 : 0;
                score = -this.search(depth - 1 - reduce, -alpha - 1, -alpha, ply + 1, true);
                if (score > alpha && (reduce || score < beta)) score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
            }
            this.pathLo.pop();
            this.pathCheck.pop();
            this.unmake(m, captured);
            if (this.stop) return 0;
            if (score > best) {
                best = score;
                bestCode = encode(m);
            }
            if (score > alpha) alpha = score;
            if (alpha >= beta) {
                if (!captured) {
                    const k = Math.min(ply, 127) * 2;
                    if (this.killers[k] !== encode(m)) {
                        this.killers[k + 1] = this.killers[k];
                        this.killers[k] = encode(m);
                    }
                    this.historyTable[m.from * 90 + m.to] += depth * depth;
                }
                break;
            }
        }
        // 沒有棋可走：將死或困斃，象棋都算輸
        if (legal === 0) return -MATE + ply;

        let stored = best;
        if (stored > MATE - 200) stored += ply;
        else if (stored < -MATE + 200) stored -= ply;
        ttLo[idx] = this.lo;
        ttHi[idx] = this.hi;
        ttDepth[idx] = depth;
        ttScore[idx] = stored;
        ttFlag[idx] = best >= beta ? LOWER : best > alphaStart ? EXACT : UPPER;
        ttMove[idx] = bestCode;
        return best;
    }

    bigPieces(color: number): number {
        let n = 0;
        for (let sq = 0; sq < 90; sq++) {
            const c = this.board[sq];
            if (c && colorOf(c) === color) {
                const t = typeOf(c);
                if (t === ROOK || t === KNIGHT || t === CANNON) n++;
            }
        }
        return n;
    }
}

/** 在局面 fen 想一步 */
export function searchBest(fen: string, options: SearchOptions): SearchResult {
    const pos = parseFen(fen);
    const started = Date.now();
    const s = new Searcher(new Int8Array(pos.board), pos.side, started + options.timeMs, options.history ?? []);
    s.contempt = options.contempt ?? 0;
    const random = options.random ?? Math.random;
    const only = options.only ? new Set(options.only.map(m => m.from * 90 + m.to)) : null;
    const me = pos.side;

    // 根節點：先列出所有合法步，各自配一個固定的亂數加分
    const root: { m: Move; bonus: number }[] = [];
    for (const m of pseudoMoves(s.board, me)) {
        const captured = doMove(s.board, m);
        const ok = !inCheck(s.board, me);
        undoMove(s.board, m, captured);
        if (ok && (!only || only.has(m.from * 90 + m.to))) root.push({ m, bonus: options.noise > 0 ? Math.floor(random() * options.noise) : 0 });
    }
    if (root.length === 0) return { move: null, score: -MATE, depth: 0, nodes: 0 };
    if (root.length === 1) return { move: root[0].m, score: 0, depth: 0, nodes: 0 };

    let bestMove = root[0].m;
    let bestScore = -INF;
    let completed = 0;
    for (let depth = 1; depth <= options.maxDepth; depth++) {
        let alpha = -INF;
        let iterBest: Move | null = null;
        let iterScore = -INF;
        // 上一輪最好的一步先搜
        const first = root.findIndex(r => r.m === bestMove);
        if (first > 0) root.unshift(...root.splice(first, 1));
        for (const { m, bonus } of root) {
            const captured = s.make(m);
            s.pathLo.push(s.lo);
            s.pathCheck.push(inCheck(s.board, s.side));
            let score: number;
            if (!iterBest) score = -s.search(depth - 1, -INF, INF, 1, true);
            else {
                // 只要知道「加上亂數後有沒有比目前最好的高」：先用零窗口試，比較高再算準確的分數
                const target = alpha - bonus;
                score = -s.search(depth - 1, -target - 1, -target, 1, true);
                if (!s.stop && score > target) score = -s.search(depth - 1, -INF, INF, 1, true);
            }
            s.pathLo.pop();
            s.pathCheck.pop();
            s.unmake(m, captured);
            if (s.stop) break;
            const total = score + (Math.abs(score) < RULE_WIN - 500 ? bonus : 0);
            if (total > iterScore) {
                iterScore = total;
                iterBest = m;
            }
            if (total > alpha) alpha = total;
        }
        if (iterBest && (!s.stop || iterScore > bestScore)) {
            bestMove = iterBest;
            bestScore = iterScore;
        }
        if (s.stop) break;
        completed = depth;
        // 已經找到殺棋就不用再想
        if (Math.abs(bestScore) > MATE - 100) break;
        // 時間用了一半以上，下一輪多半想不完
        if (Date.now() - started > options.timeMs * 0.55) break;
    }
    return { move: bestMove, score: bestScore, depth: completed, nodes: s.nodes };
}

/** 現在的局面雜湊與是否被將（給歷史紀錄用） */
export function positionInfo(fen: string): { lo: number; check: boolean } {
    const p = parseFen(fen);
    return { lo: hashOf(p.board, p.side)[0], check: inCheck(p.board, p.side) };
}

/** 局勢評估（紅方視角）：電腦決定要不要接受和棋 */
export function staticScore(fen: string): number {
    const p = parseFen(fen);
    let score = 0;
    for (let sq = 0; sq < 90; sq++) if (p.board[sq]) score += pieceScore(p.board[sq], sq);
    return score;
}

/** 某一方的將帥被幾顆對方棋子盯著（測試用） */
export function kingPressure(fen: string, color: number): boolean {
    const p = parseFen(fen);
    const k = findKing(p.board, color);
    return k >= 0 && isAttacked(p.board, k, 1 - color);
}

export const XQ_LEVELS: Record<number, Pick<SearchOptions, 'timeMs' | 'maxDepth' | 'noise' | 'contempt'>> = {
    1: { timeMs: 250, maxDepth: 1, noise: 160, contempt: 0 },
    2: { timeMs: 900, maxDepth: 6, noise: 24, contempt: 25 },
    3: { timeMs: 2400, maxDepth: 20, noise: 0, contempt: 25 },
};

export { ADVISOR, BISHOP, CANNON, KING, KNIGHT, PAWN, ROOK };
