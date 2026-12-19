/*
 * 圍棋電腦的搜尋：蒙地卡羅樹搜尋（UCT＋RAVE）配輕量隨機對局（playout.ts）。
 *
 * 展開節點時用棋形知識給「先驗」（當作事先看過的勝負）：提子、逃子加分，多子自叫吃扣分，
 * 3×3 好形、上一手附近（棋串算一個節點的距離）加分，空曠處的一、二線扣分、三線加分。
 * 樹裡檢查全局同形（對局歷史＋這條路徑上的局面），隨機對局只管單劫。
 * 結果用數子法加總貼目判斷；獎勵 = 0.9 × 勝負 + 0.1 × 目差（壓縮到 0～1），
 * 大勢已定時仍會爭取目數，不會亂下。也統計每點的歸屬，給虛手判斷與死子估計用。
 */
import { FastBoard, F_PASS, OFF } from './engine';
import { PAT3 } from './patterns';
import { runPlayout } from './playout';
import { BLACK, EMPTY, WHITE } from './rules';

const PRIOR_EVEN = 10;
const PRIOR_SELFATARI = 10;
const PRIOR_CAPTURE_ONE = 15;
const PRIOR_CAPTURE_MANY = 30;
/** 急所：對方先下就逃出去（長出三口氣以上）的叫吃棋串，每顆子（最多 4）、每多切斷一塊己方棋加這麼多 */
const PRIOR_URGENT = 20;
const PRIOR_PAT3 = 10;
const PRIOR_CFG = [24, 22, 8];
const PRIOR_EMPTYAREA = 10;
const PRIOR_PASS = 10;
const RAVE_EQUIV = 3500;
const WIN_WEIGHT = 0.9;
/** 樹最多幾個節點（約 30 MB） */
const MAX_NODES = 1_500_000;

export interface SearchInput {
    /** 根局面（toMove 是電腦） */
    board: FastBoard;
    /** 根的候選著手（外框索引；已用規則檢查過全局同形，不含虛手） */
    rootMoves: number[];
    /** 本局出現過的所有盤面雜湊 */
    history: Set<number>;
    /** 根局面時已經連續虛手幾次 */
    rootPasses: number;
    /** 真正的總貼目（勝率用） */
    komi: number;
    /** 獎勵用的貼目（讓子棋的動態貼目） */
    rewardKomi: number;
    timeMs: number;
    maxPlayouts: number;
    expandVisits: number;
    rnd: () => number;
}

export interface ChildStat {
    /** 外框索引；F_PASS 是虛手 */
    move: number;
    visits: number;
    /** 這一手的平均獎勵（電腦的角度，0～1；不含先驗） */
    value: number;
    /** 這一手之後電腦贏的比例（用真正的貼目） */
    winrate: number;
}

export interface SearchResult {
    /** 根的每個著手，依模擬次數由多到少 */
    children: ChildStat[];
    playouts: number;
    /** 電腦的勝率估計（最佳著手的勝率；模擬太少時用全部模擬） */
    winrate: number;
    /** 每點平均歸屬（盤上的點；+1 黑、−1 白） */
    ownership: Float32Array;
    /** 平均目差（黑 − 白 − 貼目） */
    meanScore: number;
    ms: number;
}

class Tree {
    size = 0;
    cap: number;
    move: Int16Array;
    first: Int32Array;
    count: Int16Array;
    v: Float32Array;
    w: Float32Array;
    av: Float32Array;
    aw: Float32Array;
    real: Int32Array;
    banned: Uint8Array;

    constructor(cap: number) {
        this.cap = cap;
        this.move = new Int16Array(cap);
        this.first = new Int32Array(cap);
        this.count = new Int16Array(cap);
        this.v = new Float32Array(cap);
        this.w = new Float32Array(cap);
        this.av = new Float32Array(cap);
        this.aw = new Float32Array(cap);
        this.real = new Int32Array(cap);
        this.banned = new Uint8Array(cap);
    }

    private grow(need: number) {
        let cap = this.cap;
        while (cap < need) cap *= 2;
        const g = <T extends Int16Array | Int32Array | Float32Array | Uint8Array>(a: T, make: (k: number) => T): T => {
            const b = make(cap);
            b.set(a);
            return b;
        };
        this.move = g(this.move, k => new Int16Array(k));
        this.first = g(this.first, k => new Int32Array(k));
        this.count = g(this.count, k => new Int16Array(k));
        this.v = g(this.v, k => new Float32Array(k));
        this.w = g(this.w, k => new Float32Array(k));
        this.av = g(this.av, k => new Float32Array(k));
        this.aw = g(this.aw, k => new Float32Array(k));
        this.real = g(this.real, k => new Int32Array(k));
        this.banned = g(this.banned, k => new Uint8Array(k));
        this.cap = cap;
    }

    /** 配置 k 個相鄰的節點；超過上限回傳 -1 */
    alloc(k: number): number {
        if (this.size + k > MAX_NODES) return -1;
        if (this.size + k > this.cap) this.grow(this.size + k);
        const i = this.size;
        this.size += k;
        for (let j = i; j < i + k; j++) {
            this.first[j] = -1;
            this.count[j] = 0;
            this.av[j] = 0;
            this.aw[j] = 0;
            this.real[j] = 0;
            this.banned[j] = 0;
        }
        return i;
    }
}

/** 棋串當一個節點時，各空點離上一手的距離（1～3；其他 0） */
function cfgDistances(b: FastBoard, out: Int8Array, queue: Int16Array) {
    out.fill(0);
    const last = b.last;
    if (last === F_PASS || b.color[last] === EMPTY || b.color[last] === OFF) return;
    const mark = b.mark;
    const g = ++b.gen;
    let qh = 0;
    let qt = 0;
    let s = last;
    do {
        mark[s] = g;
        queue[qt++] = s;
        s = b.nxt[s];
    } while (s !== last);
    for (let d = 1; d <= 3; d++) {
        const end = qt;
        while (qh < end) {
            const p = queue[qh++];
            for (let k = 0; k < 4; k++) {
                const q = p + b.dirs[k];
                if (mark[q] === g) continue;
                const cq = b.color[q];
                if (cq === OFF) continue;
                if (cq === EMPTY) {
                    mark[q] = g;
                    out[q] = d;
                    queue[qt++] = q;
                } else {
                    const h = b.head[q];
                    let t = h;
                    do {
                        mark[t] = g;
                        queue[qt++] = t;
                        t = b.nxt[t];
                    } while (t !== h);
                }
            }
        }
    }
}

/** idx 周圍曼哈頓距離 3 以內沒有任何子 */
function emptyArea(b: FastBoard, idx: number): boolean {
    const S = b.S;
    const x = idx % S;
    const y = (idx - x) / S;
    for (let dy = -3; dy <= 3; dy++) {
        const yy = y + dy;
        if (yy < 1 || yy > b.n) continue;
        const r = 3 - Math.abs(dy);
        for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx;
            if (xx < 1 || xx > b.n) continue;
            const c = b.color[yy * S + xx];
            if (c === BLACK || c === WHITE) return false;
        }
    }
    return true;
}

/** 棋串 h 旁邊有幾塊 c 的棋串（最多數到 4） */
function ownChainsAround(b: FastBoard, h: number, c: number): number {
    const seen: number[] = [];
    let s = h;
    do {
        for (let k = 0; k < 4; k++) {
            const q = s + b.dirs[k];
            if (b.color[q] === c && !seen.includes(b.head[q])) {
                seen.push(b.head[q]);
                if (seen.length >= 4) return 4;
            }
        }
        s = b.nxt[s];
    } while (s !== h);
    return seen.length;
}

interface Scratch {
    bonus: Float32Array;
    cfg: Int8Array;
    queue: Int16Array;
}

/** 設定 [first, first + k) 這些子節點（最後一個是虛手）的先驗 */
function setPriors(t: Tree, first: number, k: number, b: FastBoard, sc: Scratch) {
    const c = b.toMove;
    const o = 3 - c;
    const { bonus, cfg } = sc;
    bonus.fill(0);
    // 叫吃中的棋串：提掉對方、救自己。放著不管會逃出去（長出三口氣以上）的更急，
    // 隔開好幾塊己方棋的（斷點上的子）提掉還能連起來，再加分。
    for (let idx = b.S; idx < b.N - b.S; idx++) {
        const cc = b.color[idx];
        if ((cc !== BLACK && cc !== WHITE) || b.head[idx] !== idx || !b.inAtari(idx)) continue;
        const lib = b.atariLib(idx);
        const size = b.stones[idx];
        let value = size >= 2 ? PRIOR_CAPTURE_MANY : PRIOR_CAPTURE_ONE;
        if (cc === o) {
            if (b.libsAfter(lib, o, 3) >= 3) value += PRIOR_URGENT * (Math.min(size, 4) + ownChainsAround(b, idx, c) - 1);
            bonus[lib] += value;
        } else {
            const after = b.libsAfter(lib, c, 3);
            if (after < 2) continue;
            if (after >= 3) value += PRIOR_URGENT * Math.min(size, 4);
            bonus[lib] += value;
        }
    }
    cfgDistances(b, cfg, sc.queue);
    const big = b.n >= 13;
    for (let i = first; i < first + k; i++) {
        const m = t.move[i];
        let v = PRIOR_EVEN;
        let w = PRIOR_EVEN / 2;
        const tac = bonus[m];
        if (tac > 0) {
            v += tac;
            w += tac;
        }
        const sa = b.selfAtari(m, c);
        if (sa >= 2) v += PRIOR_SELFATARI;
        else if (sa === 1 && tac === 0) v += PRIOR_SELFATARI / 2;
        if (PAT3[b.pat3(m)]) {
            v += PRIOR_PAT3;
            w += PRIOR_PAT3;
        }
        const d = cfg[m];
        if (d > 0) {
            v += PRIOR_CFG[d - 1];
            w += PRIOR_CFG[d - 1];
        }
        const line = b.geo.line[m];
        if ((line <= 3 || (big && line === 4)) && emptyArea(b, m)) {
            v += PRIOR_EMPTYAREA;
            if (line >= 3) w += PRIOR_EMPTYAREA;
        }
        t.v[i] = v;
        t.w[i] = w;
    }
    // 虛手：盤面還很空時幾乎不考慮
    const pass = first + k;
    t.v[pass] = PRIOR_PASS;
    t.w[pass] = b.nEmpty > (b.n * b.n) / 2 ? 0 : PRIOR_PASS * 0.4;
}

function expand(t: Tree, node: number, b: FastBoard, moves: ArrayLike<number> | null, sc: Scratch): boolean {
    const c = b.toMove;
    let list: number[] = [];
    if (moves) list = Array.from(moves);
    else {
        for (let i = 0; i < b.nEmpty; i++) {
            const idx = b.empties[i];
            if (b.isLegal(idx, c) && !b.fillsOwnEye(idx, c)) list.push(idx);
        }
    }
    const first = t.alloc(list.length + 1);
    if (first < 0) return false;
    for (let i = 0; i < list.length; i++) t.move[first + i] = list[i];
    t.move[first + list.length] = F_PASS;
    setPriors(t, first, list.length, b, sc);
    t.first[node] = first;
    t.count[node] = list.length + 1;
    return true;
}

function select(t: Tree, node: number, rnd: () => number): number {
    const f = t.first[node];
    const cnt = t.count[node];
    const start = (rnd() * cnt) | 0;
    let best = -1;
    let bestU = -Infinity;
    for (let k = 0; k < cnt; k++) {
        const i = f + ((start + k) % cnt);
        if (t.banned[i]) continue;
        const v = t.v[i];
        let u = t.w[i] / v;
        const av = t.av[i];
        if (av > 0) {
            const beta = av / (av + v + (v * av) / RAVE_EQUIV);
            u = beta * (t.aw[i] / av) + (1 - beta) * u;
        }
        if (u > bestU) {
            bestU = u;
            best = i;
        }
    }
    return best;
}

/**
 * 精確的數子（樹裡雙方連續虛手時用；不移除任何子）：空點區域只碰到一方才算那一方。
 * owner 填每點歸屬（外框索引）。回傳黑 − 白（不含貼目）。
 */
export function scoreExact(b: FastBoard, owner: Int8Array, queue: Int16Array): number {
    const g = ++b.gen;
    const mark = b.mark;
    let score = 0;
    for (let idx = b.S; idx < b.N - b.S; idx++) {
        const c = b.color[idx];
        if (c === OFF) continue;
        if (c === BLACK || c === WHITE) {
            const v = c === BLACK ? 1 : -1;
            owner[idx] = v;
            score += v;
            continue;
        }
        if (mark[idx] === g) continue;
        let qt = 0;
        let touch = 0;
        mark[idx] = g;
        queue[qt++] = idx;
        for (let qh = 0; qh < qt; qh++) {
            const p = queue[qh];
            for (let k = 0; k < 4; k++) {
                const q = p + b.dirs[k];
                const cq = b.color[q];
                if (cq === EMPTY) {
                    if (mark[q] !== g) {
                        mark[q] = g;
                        queue[qt++] = q;
                    }
                } else if (cq !== OFF) touch |= cq;
            }
        }
        const v = touch === BLACK ? 1 : touch === WHITE ? -1 : 0;
        for (let i = 0; i < qt; i++) owner[queue[i]] = v;
        score += v * qt;
    }
    return score;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function search(input: SearchInput): SearchResult {
    const started = now();
    const root = input.board;
    const n = root.n;
    const rootColor = root.toMove;
    const rnd = input.rnd;
    const t = new Tree(1 << 16);
    const sc: Scratch = { bonus: new Float32Array(root.N), cfg: new Int8Array(root.N), queue: new Int16Array(root.N * 4) };
    t.alloc(1);
    expand(t, 0, root, input.rootMoves, sc);
    const rootFirst = t.first[0];
    const rootCount = t.count[0];
    const priorV = t.v.slice(rootFirst, rootFirst + rootCount);
    const priorW = t.w.slice(rootFirst, rootFirst + rootCount);
    const rootWins = new Float32Array(rootCount);
    const b = new FastBoard(n);
    const amaf = new Int8Array(root.N);
    const owner = new Int8Array(root.N);
    const ownSum = new Float32Array(n * n);
    const toIdx = root.geo.toIdx;
    const path = new Int32Array(4 * n * n + 16);
    const pathHashes: number[] = [];
    const maxMoves = 3 * n * n;
    const scale = n;
    let playouts = 0;
    let wins = 0;
    let scoreSum = 0;
    const deadline = started + input.timeMs;
    let failures = 0;

    while (playouts < input.maxPlayouts) {
        if ((playouts & 31) === 0) {
            const tNow = now();
            if (tNow >= deadline) break;
            // 第一名已經不可能被追上就提早結束
            if (playouts >= 256) {
                const rate = playouts / Math.max(1, tNow - started);
                const remaining = Math.min(input.maxPlayouts - playouts, rate * (deadline - tNow));
                let best = 0;
                let second = 0;
                for (let i = rootFirst; i < rootFirst + rootCount; i++) {
                    const r = t.real[i];
                    if (r > best) {
                        second = best;
                        best = r;
                    } else if (r > second) second = r;
                }
                if (best - second > remaining) break;
            }
        }
        b.copyFrom(root);
        amaf.fill(0);
        pathHashes.length = 0;
        let len = 0;
        path[len++] = 0;
        let node = 0;
        let passes = input.rootPasses;
        let terminal = false;
        let restart = false;
        for (;;) {
            if (len >= path.length) break;
            if (t.first[node] < 0) {
                if (t.real[node] < input.expandVisits) break;
                if (!expand(t, node, b, null, sc)) break;
            }
            const child = select(t, node, rnd);
            if (child < 0) break;
            const m = t.move[child];
            const c = b.toMove;
            if (m === F_PASS) {
                b.pass();
                passes++;
            } else {
                b.play(m, c);
                passes = 0;
                const h = b.hash();
                if (input.history.has(h) || pathHashes.includes(h)) {
                    // 全局同形：這條路徑上這一手不合法
                    t.banned[child] = 1;
                    restart = true;
                    break;
                }
                pathHashes.push(h);
                if (amaf[m] === 0) amaf[m] = c;
            }
            path[len++] = child;
            node = child;
            if (passes >= 2) {
                terminal = true;
                break;
            }
        }
        if (restart) {
            if (++failures > 10000) break;
            continue;
        }
        let raw: number;
        if (terminal) raw = scoreExact(b, owner, sc.queue);
        else {
            runPlayout(b, rnd, amaf, maxMoves);
            raw = b.scoreFast(owner);
        }
        playouts++;
        const real = raw - input.komi;
        scoreSum += real;
        if ((real > 0) === (rootColor === BLACK)) {
            wins++;
            if (len > 1) rootWins[path[1] - rootFirst]++;
        }
        for (let p = 0; p < n * n; p++) ownSum[p] += owner[toIdx[p]];
        const s = raw - input.rewardKomi;
        const rB = (s > 0 ? WIN_WEIGHT : 0) + (1 - WIN_WEIGHT) * (0.5 + 0.5 * Math.tanh(s / scale));
        t.real[0]++;
        for (let i = 1; i < len; i++) {
            const nd = path[i];
            // 第 i 層的這一手是誰下的：奇數層是根的一方
            const mover = i % 2 === 1 ? rootColor : 3 - rootColor;
            const r = mover === BLACK ? rB : 1 - rB;
            t.v[nd] += 1;
            t.w[nd] += r;
            t.real[nd] += 1;
        }
        for (let i = 0; i < len; i++) {
            const nd = path[i];
            const f = t.first[nd];
            if (f < 0) continue;
            const toMove = i % 2 === 0 ? rootColor : 3 - rootColor;
            const r = toMove === BLACK ? rB : 1 - rB;
            const end = f + t.count[nd];
            for (let j = f; j < end; j++) {
                const m = t.move[j];
                if (m !== F_PASS && amaf[m] === toMove) {
                    t.av[j] += 1;
                    t.aw[j] += r;
                }
            }
        }
    }

    const children: ChildStat[] = [];
    for (let k = 0; k < rootCount; k++) {
        const i = rootFirst + k;
        if (t.banned[i]) continue;
        const visits = t.real[i];
        children.push({
            move: t.move[i],
            visits,
            value: visits ? (t.w[i] - priorW[k]) / (t.v[i] - priorV[k]) : 0,
            winrate: visits ? rootWins[k] / visits : 0,
        });
    }
    children.sort((a, b2) => b2.visits - a.visits || b2.value - a.value);
    const ownership = new Float32Array(n * n);
    if (playouts > 0) for (let p = 0; p < n * n; p++) ownership[p] = ownSum[p] / playouts;
    const top = children[0];
    return {
        children,
        playouts,
        winrate: top && top.visits >= 30 ? top.winrate : playouts ? wins / playouts : 0.5,
        ownership,
        meanScore: playouts ? scoreSum / playouts : 0,
        ms: now() - started,
    };
}
