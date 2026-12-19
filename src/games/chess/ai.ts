/*
 * 西洋棋電腦：迭代加深的 negamax alpha-beta（主要變例搜尋 PVS）。
 * 置換表（Zobrist）、走法排序（置換表著法 → 好的吃子 → 升后 → 殺手著法 → 歷史分數 → 壞的吃子）、
 * 靜態搜尋（MVV-LVA、SEE、delta 裁剪）、將軍延伸、空著裁剪、晚著減深、無益裁剪。
 * 搜尋裡的重複局面、五十步、死局都算和棋（和伺服器的規則一致）；被將死是「−將死分＋層數」，所以會選最快的殺法。
 * 在瀏覽器裡由 Web Worker 執行（ai.worker.ts），不會卡住畫面；Node 測試可以直接呼叫。
 */
import {
    BISHOP, KING, KING_STEPS, KNIGHT, KNIGHT_STEPS, MAX_MOVES, PAWN, PAWN_ATTACKERS, QUEEN, RAYS, ROOK, clonePosition, decodeMove,
    insufficientMaterial, isAttacked, makeMove, makeNullMove, pseudoMoves, unmakeMove, unmakeNullMove, type Move, type Position
} from './board';
import { evaluate } from './evaluate';

export const MATE = 30000;
/** 分數超過這個就是將死（MATE − 距離） */
export const MATE_BOUND = MATE - 1000;
const INF = 31000;
const MAX_PLY = 96;

/** 交換評估用的子力 */
const SEE_VALUE = [0, 100, 320, 330, 500, 950, 20000];
/** 和棋分數依子力多寡的微調（兵 2、輕子 6、城堡 10、皇后 18，上限 ±16） */
const TILT_VALUE = [0, 2, 6, 6, 10, 18, 0];
/** 無益裁剪的餘裕（依剩餘深度） */
const FUTILITY = [0, 150, 300];

/** 晚著減深的層數表 */
const LMR = new Int8Array(64 * 64);
for (let d = 1; d < 64; d++) for (let m = 1; m < 64; m++) LMR[d * 64 + m] = Math.floor(0.75 + (Math.log(d) * Math.log(m)) / 2.25);

// ---------- 置換表（第一次搜尋時才配置，約 14 MB） ----------

const TT_BITS = 20;
const TT_MASK = (1 << TT_BITS) - 1;
const EXACT = 1;
const LOWER = 2;
const UPPER = 3;

interface Table {
    lo: Int32Array;
    hi: Int32Array;
    move: Uint16Array;
    score: Int16Array;
    depth: Int8Array;
    flag: Uint8Array;
    age: Uint8Array;
}
let table: Table | null = null;
let generation = 0;

function getTable(): Table {
    if (!table) {
        const size = 1 << TT_BITS;
        table = {
            lo: new Int32Array(size),
            hi: new Int32Array(size),
            move: new Uint16Array(size),
            score: new Int16Array(size),
            depth: new Int8Array(size),
            flag: new Uint8Array(size),
            age: new Uint8Array(size),
        };
    }
    return table;
}

/** 清空置換表（測試要可重現時用） */
export function clearTable(): void {
    if (!table) return;
    table.flag.fill(0);
    table.age.fill(0);
}

// ---------- 交換評估（SEE） ----------

/** color 方攻擊 sq 的棋子中最便宜的一顆所在的格子（吃掉的棋子已經從盤面拿掉，所以會看到後面的 X 光） */
function cheapestAttacker(b: Int8Array, sq: number, color: number): number {
    const pawn = (color << 3) | PAWN;
    const pawns = PAWN_ATTACKERS[color * 64 + sq];
    for (let i = 0; i < pawns.length; i++) if (b[pawns[i]] === pawn) return pawns[i];
    const knight = (color << 3) | KNIGHT;
    const knights = KNIGHT_STEPS[sq];
    for (let i = 0; i < knights.length; i++) if (b[knights[i]] === knight) return knights[i];
    let rookSq = -1;
    let queenSq = -1;
    for (let d = 0; d < 8; d++) {
        const ray = RAYS[sq * 8 + d];
        for (let i = 0; i < ray.length; i++) {
            const c = b[ray[i]];
            if (!c) continue;
            if (c >> 3 === color) {
                const t = c & 7;
                if (t === BISHOP && d >= 4) return ray[i];
                if (t === ROOK && d < 4) rookSq = ray[i];
                else if (t === QUEEN) queenSq = ray[i];
            }
            break;
        }
    }
    if (rookSq >= 0) return rookSq;
    if (queenSq >= 0) return queenSq;
    const king = (color << 3) | KING;
    const kings = KING_STEPS[sq];
    for (let i = 0; i < kings.length; i++) if (b[kings[i]] === king) return kings[i];
    return -1;
}

const seeGain = new Int32Array(40);
const seeSquares = new Int32Array(40);
const seeCodes = new Int8Array(40);

/** 從 from 吃 to 之後，雙方輪流用最便宜的棋子互吃（各自可以停手），對吃子方的淨得分 */
export function see(b: Int8Array, from: number, to: number): number {
    let d = 0;
    let removed = 0;
    let piece = b[from];
    let fromSq = from;
    let color = piece >> 3;
    seeGain[0] = SEE_VALUE[b[to] & 7];
    for (;;) {
        seeSquares[removed] = fromSq;
        seeCodes[removed++] = piece;
        b[fromSq] = 0;
        color ^= 1;
        const next = cheapestAttacker(b, to, color);
        if (next < 0) break;
        // 國王只能吃沒有保護的棋子
        if ((b[next] & 7) === KING && cheapestAttacker(b, to, color ^ 1) >= 0) break;
        d++;
        // 輪到的一方吃掉站在 to 上的棋子、而且交換到此為止時的淨得分
        seeGain[d] = SEE_VALUE[piece & 7] - seeGain[d - 1];
        piece = b[next];
        fromSq = next;
        if (d >= 38) break;
    }
    // 從最後往回推：每一方都可以選擇停手或繼續吃
    for (; d > 0; d--) seeGain[d - 1] = -Math.max(-seeGain[d - 1], seeGain[d]);
    for (let i = removed - 1; i >= 0; i--) b[seeSquares[i]] = seeCodes[i];
    return seeGain[0];
}

// ---------- 搜尋 ----------

export interface SearchOptions {
    /** 最多想幾毫秒 */
    timeMs: number;
    /** 最多搜幾層（預設不限） */
    maxDepth?: number;
    /** 最多搜幾個節點（測試要可重現時用） */
    nodeLimit?: number;
    /** 根節點每一步固定加上 0～noise 的亂數（棋力較低的等級會選到不是最好的棋；將死分數不加） */
    noise?: number;
    /** 和棋對電腦這一方的扣分（局面差不多時不要太早和棋） */
    contempt?: number;
    random?: () => number;
    /** 這盤棋之前的局面雜湊（自上次動兵或吃子以來，不含現在這個局面），判斷重複局面用 */
    history?: { lo: number; hi: number }[];
    /** 只有一步可走時也要搜出分數（評估局勢用） */
    alwaysSearch?: boolean;
}

export interface SearchResult {
    move: Move | null;
    /** 輪走方視角的分數（不含亂數加分）；±MATE 附近是將死 */
    score: number;
    /** 完成的深度 */
    depth: number;
    nodes: number;
    ms: number;
}

class Searcher {
    p: Position;
    tt: Table;
    nodes = 0;
    stop = false;
    deadline: number;
    nodeLimit: number;
    contempt: number;
    moves = new Int32Array(MAX_PLY * MAX_MOVES);
    order = new Int32Array(MAX_PLY * MAX_MOVES);
    killers = new Int32Array(MAX_PLY * 2);
    history = new Int32Array(64 * 64);
    /** 每一層的局面雜湊；前面是這盤棋之前的局面，base 是根節點 */
    pathLo: Int32Array;
    pathHi: Int32Array;
    base: number;

    constructor(p: Position, deadline: number, nodeLimit: number, contempt: number, before: { lo: number; hi: number }[]) {
        this.p = p;
        this.tt = getTable();
        this.deadline = deadline;
        this.nodeLimit = nodeLimit;
        this.contempt = contempt;
        const keep = before.slice(-220);
        this.pathLo = new Int32Array(keep.length + MAX_PLY + 2);
        this.pathHi = new Int32Array(keep.length + MAX_PLY + 2);
        keep.forEach((h, i) => {
            this.pathLo[i] = h.lo;
            this.pathHi[i] = h.hi;
        });
        this.base = keep.length;
        this.pathLo[this.base] = p.hashLo;
        this.pathHi[this.base] = p.hashHi;
    }

    checkTime(): void {
        if (this.nodes >= this.nodeLimit || Date.now() >= this.deadline) this.stop = true;
    }

    /**
     * 和棋的分數：對根節點那一方略為不利（contempt）。子力較多的一方再加一點點，
     * 這樣「反正都是和棋」時（例如快到五十步），電腦不會白白把子送掉。
     */
    drawScore(ply: number): number {
        const b = this.p.board;
        let diff = 0;
        for (let sq = 0; sq < 64; sq++) {
            const c = b[sq];
            if (c) diff += c >> 3 === this.p.side ? TILT_VALUE[c & 7] : -TILT_VALUE[c & 7];
        }
        const tilt = diff > 16 ? 16 : diff < -16 ? -16 : diff;
        return (ply & 1 ? this.contempt : -this.contempt) + tilt;
    }

    /** 這一層的局面是和棋：重複局面、五十步（被將死除外）、死局 */
    isDraw(ply: number, inCheck: boolean): boolean {
        const p = this.p;
        if (p.halfmove >= 100 && (!inCheck || this.anyLegal(ply))) return true;
        const n = this.base + ply;
        const limit = Math.max(0, n - p.halfmove);
        let before = 0;
        for (let i = n - 4; i >= limit; i -= 2) {
            if (this.pathLo[i] === p.hashLo && this.pathHi[i] === p.hashHi) {
                // 搜尋路徑裡重複一次就當和棋；和根節點之前的局面重複，要真的第三次出現才算
                if (i > this.base || ++before >= 2) return true;
            }
        }
        return p.halfmove === 0 && insufficientMaterial(p.board);
    }

    anyLegal(ply: number): boolean {
        const p = this.p;
        const us = p.side;
        const start = ply * MAX_MOVES;
        const end = pseudoMoves(p, this.moves, start);
        for (let i = start; i < end; i++) {
            const mv = this.moves[i];
            const u = makeMove(p, mv);
            const ok = !isAttacked(p.board, p.kings[us], us ^ 1);
            unmakeMove(p, mv, u);
            if (ok) return true;
        }
        return false;
    }

    hasPieces(color: number): boolean {
        const b = this.p.board;
        for (let sq = 0; sq < 64; sq++) {
            const c = b[sq];
            if (c && c >> 3 === color && (c & 7) !== PAWN && (c & 7) !== KING) return true;
        }
        return false;
    }

    scoreMoves(start: number, end: number, ttMove: number, ply: number): void {
        const b = this.p.board;
        const k1 = this.killers[ply * 2];
        const k2 = this.killers[ply * 2 + 1];
        for (let i = start; i < end; i++) {
            const mv = this.moves[i];
            let s: number;
            if (mv === ttMove) s = 3_000_000;
            else {
                const from = mv & 63;
                const to = (mv >> 6) & 63;
                const promo = mv >> 12;
                const piece = b[from] & 7;
                let victim = b[to] & 7;
                if (!victim && piece === PAWN && (from & 7) !== (to & 7)) victim = PAWN; // 吃過路兵
                if (promo) s = promo === QUEEN ? 2_000_000 + SEE_VALUE[victim] : -2_000_000 + promo;
                else if (victim) {
                    const good = SEE_VALUE[victim] >= SEE_VALUE[piece] || see(b, from, to) >= 0;
                    s = (good ? 1_000_000 : -1_000_000) + SEE_VALUE[victim] * 8 - piece;
                } else if (mv === k1) s = 900_000;
                else if (mv === k2) s = 800_000;
                else s = this.history[(from << 6) | to];
            }
            this.order[i] = s;
        }
    }

    /** 把 [i, end) 裡排序分數最高的走法換到 i */
    pickNext(i: number, end: number): number {
        let best = i;
        for (let j = i + 1; j < end; j++) if (this.order[j] > this.order[best]) best = j;
        if (best !== i) {
            const m = this.moves[i];
            this.moves[i] = this.moves[best];
            this.moves[best] = m;
            const o = this.order[i];
            this.order[i] = this.order[best];
            this.order[best] = o;
        }
        return this.moves[i];
    }

    search(depth: number, alpha: number, beta: number, ply: number, pv: boolean, inCheck: boolean, nullOk: boolean): number {
        if ((++this.nodes & 1023) === 0) this.checkTime();
        if (this.stop) return 0;
        const p = this.p;
        this.pathLo[this.base + ply] = p.hashLo;
        this.pathHi[this.base + ply] = p.hashHi;
        if (this.isDraw(ply, inCheck)) return this.drawScore(ply);
        // 將死距離裁剪
        if (alpha < -MATE + ply) alpha = -MATE + ply;
        if (beta > MATE - ply - 1) beta = MATE - ply - 1;
        if (alpha >= beta) return alpha;
        if (inCheck && ply < MAX_PLY / 2) depth++;
        if (depth <= 0 || ply >= MAX_PLY - 2) return this.quiesce(alpha, beta, ply, inCheck);

        const tt = this.tt;
        const ti = p.hashLo & TT_MASK;
        let ttMove = 0;
        if (tt.flag[ti] && tt.lo[ti] === p.hashLo && tt.hi[ti] === p.hashHi) {
            ttMove = tt.move[ti];
            if (!pv && tt.depth[ti] >= depth) {
                let s = tt.score[ti];
                if (s > MATE_BOUND) s -= ply;
                else if (s < -MATE_BOUND) s += ply;
                const f = tt.flag[ti];
                if (f === EXACT || (f === LOWER && s >= beta) || (f === UPPER && s <= alpha)) return s;
            }
        }

        const us = p.side;
        let staticEval = -INF;
        if (!inCheck) {
            staticEval = evaluate(p);
            if (!pv && Math.abs(beta) < MATE_BOUND) {
                // 反向無益裁剪：局面好太多，對方怎麼走都追不回來
                if (depth <= 3 && staticEval - 120 * depth >= beta) return staticEval;
                // 空著裁剪：讓對方連走兩步仍然不怕（只剩國王與兵時不用，避免 zugzwang）
                if (nullOk && depth >= 3 && staticEval >= beta && this.hasPieces(us)) {
                    const r = depth >= 7 ? 4 : 3;
                    const u = makeNullMove(p);
                    const score = -this.search(depth - 1 - r, -beta, -beta + 1, ply + 1, false, false, false);
                    unmakeNullMove(p, u);
                    if (this.stop) return 0;
                    if (score >= beta) return score >= MATE_BOUND ? beta : score;
                }
            }
        }

        const start = ply * MAX_MOVES;
        const end = pseudoMoves(p, this.moves, start);
        this.scoreMoves(start, end, ttMove, ply);
        const k1 = this.killers[ply * 2];
        const k2 = this.killers[ply * 2 + 1];
        const alphaStart = alpha;
        let best = -INF;
        let bestMove = 0;
        let legal = 0;
        for (let i = start; i < end; i++) {
            const mv = this.pickNext(i, end);
            const from = mv & 63;
            const to = (mv >> 6) & 63;
            const capture = p.board[to] !== 0 || ((p.board[from] & 7) === PAWN && (from & 7) !== (to & 7));
            const quiet = !capture && !(mv >> 12);
            const u = makeMove(p, mv);
            if (isAttacked(p.board, p.kings[us], us ^ 1)) {
                unmakeMove(p, mv, u);
                continue;
            }
            legal++;
            const givesCheck = isAttacked(p.board, p.kings[us ^ 1], us);
            // 無益裁剪：快到葉子時，安靜又不將軍的走法加上餘裕也追不上 alpha
            if (!pv && !inCheck && quiet && !givesCheck && legal > 1 && depth <= 2 && staticEval + FUTILITY[depth] <= alpha) {
                unmakeMove(p, mv, u);
                continue;
            }
            let score: number;
            if (legal === 1) score = -this.search(depth - 1, -beta, -alpha, ply + 1, pv, givesCheck, true);
            else {
                let r = 0;
                if (depth >= 3 && quiet && !givesCheck && !inCheck && legal > 3 && mv !== k1 && mv !== k2) {
                    r = LMR[Math.min(depth, 63) * 64 + Math.min(legal, 63)];
                    if (pv && r > 0) r--;
                    if (r > depth - 2) r = depth - 2;
                }
                score = -this.search(depth - 1 - r, -alpha - 1, -alpha, ply + 1, false, givesCheck, true);
                if (score > alpha && r > 0) score = -this.search(depth - 1, -alpha - 1, -alpha, ply + 1, false, givesCheck, true);
                if (score > alpha && score < beta && pv) score = -this.search(depth - 1, -beta, -alpha, ply + 1, true, givesCheck, true);
            }
            unmakeMove(p, mv, u);
            if (this.stop) return 0;
            if (score > best) {
                best = score;
                bestMove = mv;
                if (score > alpha) {
                    alpha = score;
                    if (score >= beta) {
                        if (quiet) this.rememberQuiet(mv, depth, ply);
                        break;
                    }
                }
            }
        }
        if (legal === 0) return inCheck ? -MATE + ply : this.drawScore(ply);

        // 存進置換表：深度優先，舊的搜尋留下來的直接蓋掉
        if (!tt.flag[ti] || tt.age[ti] !== generation || depth >= tt.depth[ti] || (tt.lo[ti] === p.hashLo && tt.hi[ti] === p.hashHi)) {
            let stored = best;
            if (stored > MATE_BOUND) stored += ply;
            else if (stored < -MATE_BOUND) stored -= ply;
            tt.lo[ti] = p.hashLo;
            tt.hi[ti] = p.hashHi;
            tt.move[ti] = bestMove;
            tt.score[ti] = stored;
            tt.depth[ti] = depth;
            tt.flag[ti] = best >= beta ? LOWER : best > alphaStart ? EXACT : UPPER;
            tt.age[ti] = generation;
        }
        return best;
    }

    rememberQuiet(mv: number, depth: number, ply: number): void {
        const k = ply * 2;
        if (this.killers[k] !== mv) {
            this.killers[k + 1] = this.killers[k];
            this.killers[k] = mv;
        }
        const idx = ((mv & 63) << 6) | ((mv >> 6) & 63);
        this.history[idx] += depth * depth;
        if (this.history[idx] > 600_000) for (let i = 0; i < this.history.length; i++) this.history[i] >>= 1;
    }

    /** 靜態搜尋：只搜吃子與升后（被將軍時搜所有應將），用「不走」的評估當下限 */
    quiesce(alpha: number, beta: number, ply: number, inCheck: boolean): number {
        if ((++this.nodes & 1023) === 0) this.checkTime();
        if (this.stop) return 0;
        const p = this.p;
        if (ply >= MAX_PLY - 1) return inCheck ? 0 : evaluate(p);
        let best = -MATE + ply;
        let stand = -INF;
        if (!inCheck) {
            stand = evaluate(p);
            if (stand >= beta) return stand;
            if (stand > alpha) alpha = stand;
            best = stand;
        }
        const us = p.side;
        const b = p.board;
        const start = ply * MAX_MOVES;
        const end = pseudoMoves(p, this.moves, start, !inCheck);
        this.scoreMoves(start, end, 0, ply);
        let legal = 0;
        for (let i = start; i < end; i++) {
            const mv = this.pickNext(i, end);
            if (!inCheck) {
                const from = mv & 63;
                const to = (mv >> 6) & 63;
                const victim = b[to] & 7 || PAWN;
                if (!(mv >> 12)) {
                    // delta 裁剪：吃到這顆也追不上 alpha
                    if (stand + SEE_VALUE[victim] + 200 <= alpha) continue;
                    // 交換下來會虧的吃子不搜
                    if (SEE_VALUE[victim] < SEE_VALUE[b[from] & 7] && b[to] && see(b, from, to) < 0) continue;
                }
            }
            const u = makeMove(p, mv);
            if (isAttacked(p.board, p.kings[us], us ^ 1)) {
                unmakeMove(p, mv, u);
                continue;
            }
            legal++;
            const givesCheck = isAttacked(p.board, p.kings[us ^ 1], us);
            const score = -this.quiesce(-beta, -alpha, ply + 1, givesCheck);
            unmakeMove(p, mv, u);
            if (this.stop) return 0;
            if (score > best) {
                best = score;
                if (score > alpha) {
                    alpha = score;
                    if (alpha >= beta) break;
                }
            }
        }
        if (inCheck && legal === 0) return -MATE + ply;
        return best;
    }
}

/** 在局面 position 想一步（迭代加深；時間到就用最後完成那一層的最佳著） */
export function searchBest(position: Position, options: SearchOptions): SearchResult {
    const started = Date.now();
    const p = clonePosition(position);
    generation = (generation + 1) & 255;
    const s = new Searcher(p, started + options.timeMs, options.nodeLimit ?? Infinity, options.contempt ?? 0, options.history ?? []);
    const random = options.random ?? Math.random;
    const noise = options.noise ?? 0;
    const maxDepth = Math.min(options.maxDepth ?? 64, MAX_PLY - 10);
    const us = p.side;
    const inCheck = isAttacked(p.board, p.kings[us], us ^ 1);

    // 根節點：列出所有合法走法，先用吃子排序，各自配一個固定的亂數加分
    const end = pseudoMoves(p, s.moves, 0);
    s.scoreMoves(0, end, 0, 0);
    const root: { mv: number; bonus: number; score: number; raw: number }[] = [];
    for (let i = 0; i < end; i++) {
        const mv = s.pickNext(i, end);
        const u = makeMove(p, mv);
        const ok = !isAttacked(p.board, p.kings[us], us ^ 1);
        unmakeMove(p, mv, u);
        // 低升變不加亂數：只有真的比升后好才會選（不然看起來很怪）
        const under = mv >> 12 && mv >> 12 !== QUEEN;
        if (ok) root.push({ mv, bonus: noise > 0 && !under ? Math.floor(random() * noise) : 0, score: -INF, raw: -INF });
    }
    const result = (move: Move | null, score: number, depth: number): SearchResult => ({ move, score, depth, nodes: s.nodes, ms: Date.now() - started });
    if (root.length === 0) return result(null, inCheck ? -MATE : 0, 0);
    if (root.length === 1 && !options.alwaysSearch) return result(decodeMove(root[0].mv), 0, 0);

    let best = root[0];
    let completed = 0;
    for (let depth = 1; depth <= maxDepth; depth++) {
        let alpha = -INF;
        let iterBest = -1;
        for (let i = 0; i < root.length; i++) {
            const rm = root[i];
            const u = makeMove(p, rm.mv);
            const check = isAttacked(p.board, p.kings[p.side], us);
            let score: number;
            if (i === 0) score = -s.search(depth - 1, -INF, INF, 1, true, check, true);
            else {
                // 只要知道「加上亂數後有沒有比目前最好的高」：先用零窗口試，比較高再算準確的分數
                const target = alpha - rm.bonus;
                score = -s.search(depth - 1, -target - 1, -target, 1, false, check, true);
                if (!s.stop && score > target) score = -s.search(depth - 1, -INF, -target, 1, true, check, true);
            }
            unmakeMove(p, rm.mv, u);
            if (s.stop) break;
            const total = Math.abs(score) < MATE_BOUND ? score + rm.bonus : score;
            rm.score = total;
            rm.raw = score;
            if (total > alpha) {
                alpha = total;
                iterBest = i;
            }
        }
        // 時間到時，這一層已經完整算完、而且比上一層最佳著更好的走法也可以用
        if (iterBest >= 0) best = root[iterBest];
        if (s.stop) break;
        completed = depth;
        const top = best;
        root.sort((a, b) => (a === top ? -1 : b === top ? 1 : b.score - a.score));
        // 已經找到殺棋（或被殺），而且搜尋深度已經涵蓋殺棋的步數（不會再有更快的殺法），就不用再想；
        // 時間用了一半以上，下一層多半想不完
        if (Math.abs(best.raw) >= MATE_BOUND && depth >= MATE - Math.abs(best.raw)) break;
        if (Date.now() - started > options.timeMs * 0.5) break;
    }
    return result(decodeMove(best.mv), best.raw === -INF ? 0 : best.raw, completed);
}
