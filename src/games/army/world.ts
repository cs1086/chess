/*
 * 陸軍棋電腦的評估：子力與位置分、搜尋共用的推理資料（Shared）、對方的模型（opponentTable），
 * 以及「一個可能的真實盤面」World（可以走、退回、評估）。只用該方自己的資訊（見 knowledge.ts）。
 *
 * 評估 = 子力 + 位置 + 護旗 + 攻旗（近距離壓力、遠距離靠近）+ 相鄰的威脅與機會 + 求戰 + 殘局可動子數。
 */
import { ADJ, CAMP, DIST, HQ, HQS, KIND, fileFor, rankFor } from './board';
import {
    ALL_TYPES, BOMB, BOTH, CAPTURE, ENGINEER, FLAG, LOSE, MARSHAL, MINE, MOVED, PIECES_PER_SIDE, TYPE_CHAR, WIN, battle, codeOf,
    isMobileType, sideOf, typeOf,
} from './pieces';
import { buildKnowledge, setupPrior, type Knowledge } from './knowledge';
import type { ArmyView } from './view';

const N = PIECES_PER_SIDE;
/** 子力（第 8.4 節的調參起點）；司令另外加上「陣亡會亮旗」的代價 */
export const VALUE = [0, 20, 12, 18, 25, 35, 45, 60, 80, 100, 50, 30, 0, 0];
const FLAG_REVEAL_COST = 50;
/** 期望值裡「奪旗」算多少分 */
const FLAG_GAIN = 3000;
export const WIN_SCORE = 10000;

// ---------- 位置分 ----------

/** 某方某種棋子在某點的位置分（己方視角） */
function positionScore(side: number, type: number, p: number): number {
    if (!isMobileType(type)) return 0;
    if (KIND[p] === HQ) return -0.6 * VALUE[type]; // 走進大本營就再也不能動
    const rank = rankFor(p, side);
    const camp = KIND[p] === CAMP;
    const center = fileFor(p, side) === 3 ? 0.5 : 0;
    if (type === ENGINEER) return (rank >= 10 ? 4 : 0) + (camp ? 2 : 0);
    if (type === BOMB) return (rank >= 2 && rank <= 5 ? 2 : 0) + (camp ? 2 : 0) + center;
    let v = center;
    if (camp) v += rank <= 6 ? 3 : 7;
    if (rank >= 7) v += (type >= 5 ? 1.5 : 0.8) * (rank - 6);
    return v;
}

const PST: Float64Array[] = [0, 1].map(side => {
    const t = new Float64Array(16 * 60);
    for (const type of ALL_TYPES) for (let p = 0; p < 60; p++) t[type * 60 + p] = positionScore(side, type, p);
    return t;
});

/** 各種棋子去攻旗的適合程度（工兵能挖雷、奪旗；大子、炸彈能開路） */
const HUNTER = [0, 1, 0.3, 0.35, 0.45, 0.6, 0.65, 0.7, 0.7, 0.6, 0.6, 0, 0, 0];

/** 棋子代碼 → 是不是會動的種類 */
const MOBILE = new Uint8Array(32);
for (let code = 0; code < 32; code++) MOBILE[code] = code !== 0 && isMobileType(typeOf(code)) ? 1 : 0;

/** a 種子攻擊 t 種子對攻方的得失（attVal 是攻方的子力表、defVal 是守方的；奪旗算 FLAG_GAIN） */
function attackGain(a: number, t: number, mineBoth: boolean, attVal: ArrayLike<number>, defVal: ArrayLike<number>): number {
    const r = battle(a, t, mineBoth);
    if (r === WIN) return defVal[t];
    if (r === LOSE) return -attVal[a];
    if (r === BOTH) return defVal[t] - attVal[a];
    return FLAG_GAIN;
}

// ---------- 搜尋共用的資料 ----------

/** 每次想一步算一次，全部只用該方自己的資訊 */
export interface Shared {
    me: number;
    en: number;
    mineBoth: boolean;
    rail: 'tw3' | 'line';
    marshalDraw: boolean;
    /** 我方 A 種子攻擊敵子 k 的期望得失 evt[k * 16 + A]（用推理的機率） */
    evt: Float64Array;
    /** 敵方大本營裡（原本那枚子）是軍旗的機率 */
    hqFlag: { p: number; k: number; prob: number }[];
    myFlag: number;
    /** 我方軍旗已經公開（對方一定知道在哪） */
    myFlagKnown: boolean;
    /** 進攻的積極程度：領先越多、越久沒碰子越高 */
    drive: number;
    /** 求戰的程度（大子往吃得掉的敵子靠近）；0 表示不用 */
    contact: number;
}

/** 我方 A 種子攻擊敵子 k 的期望得失（奪旗算大分；flagWorth 為 false 表示奪旗只算和局） */
function attackTable(kn: Knowledge, prob: Float64Array, flagWorth: boolean): Float64Array {
    const evt = new Float64Array(N * 16);
    const mineBoth = kn.rules.mine === 'both';
    const vals = VALUE.slice();
    vals[MARSHAL] += FLAG_REVEAL_COST;
    for (let k = 0; k < N; k++) {
        if (kn.at[k] < 0) continue;
        for (let a = ENGINEER; a <= BOMB; a++) {
            let ev = 0;
            for (const t of ALL_TYPES) {
                const pr = prob[k * 13 + t];
                if (!pr) continue;
                const g = attackGain(a, t, mineBoth, vals, vals);
                ev += pr * (g === FLAG_GAIN && !flagWorth ? 0 : g);
            }
            evt[k * 16 + a] = ev;
        }
    }
    return evt;
}

export function makeShared(kn: Knowledge, prob: Float64Array, view: ArmyView, edge: number): Shared {
    let myMarshal = false;
    for (let p = 0; p < 60; p++) if (kn.board[p] === codeOf(kn.me, MARSHAL)) myMarshal = true;
    let enemyMarshal = false;
    for (let k = 0; k < N; k++) if (kn.at[k] >= 0 && kn.mask[k] & (1 << MARSHAL)) enemyMarshal = true;
    // 司令先亡奪旗作和：我方司令已陣亡、對方司令可能還在，奪旗只算和局
    const flagWorth = !(kn.rules.marshalDraw && !myMarshal && enemyMarshal);
    const hqFlag: Shared['hqFlag'] = [];
    for (const p of HQS[kn.enemy]) {
        const id = kn.ids[p];
        if (id < 0 || Math.floor(id / N) !== kn.enemy) continue;
        const k = id % N;
        const pr = kn.enemyFlag === p ? 1 : kn.enemyFlag >= 0 ? 0 : prob[k * 13 + FLAG];
        if (pr > 0.01 && flagWorth) hqFlag.push({ p, k, prob: pr });
    }
    return {
        me: kn.me,
        en: kn.enemy,
        mineBoth: kn.rules.mine === 'both',
        rail: kn.rules.rail,
        marshalDraw: kn.rules.marshalDraw,
        evt: attackTable(kn, prob, flagWorth),
        hqFlag,
        myFlag: kn.myFlag,
        myFlagKnown: view.flagAt[kn.me] >= 0,
        drive: 1 + Math.max(0, edge) / 60 + Math.max(0, kn.quiet - 20) / 20,
        contact: edge < -30 ? 0 : Math.max(0, kn.quiet - 20) / 25 + Math.max(0, edge) / 100,
    };
}

/**
 * 對方在這個盤面（佈陣 asg）會怎麼看我方的子：用對方的視角跑同一套推理，
 * 得到對方用 A 種子攻擊我方第 k 枚子時「他自己估計」的得失 table[k * 16 + A]。
 */
export function opponentTable(view: ArmyView, kn: Knowledge, asg: Int8Array): Float64Array {
    const theirSetup = Array.from(asg, t => TYPE_CHAR[t]).join('');
    const setups = ['', ''];
    setups[kn.enemy] = theirSetup;
    if (view.rules.mode === 'open') setups[kn.me] = kn.mySetup;
    const ko = buildKnowledge({ ...view, viewer: kn.enemy, setups });
    const prior = setupPrior();
    const mineBoth = kn.rules.mine === 'both';
    const vals = VALUE.slice();
    vals[MARSHAL] += FLAG_REVEAL_COST;
    const table = new Float64Array(N * 16);
    const q = new Float64Array(13);
    for (let k = 0; k < N; k++) {
        if (kn.myAt[k] < 0) continue;
        let z = 0;
        for (const t of ALL_TYPES) {
            q[t] = ko.mask[k] & (1 << t) ? prior[k * 13 + t] : 0;
            z += q[t];
        }
        if (z <= 0) continue;
        for (let a = ENGINEER; a <= BOMB; a++) {
            let ev = 0;
            for (const t of ALL_TYPES) if (q[t]) ev += q[t] * attackGain(a, t, mineBoth, vals, vals);
            table[k * 16 + a] = ev / z;
        }
    }
    return table;
}

/** 依推理的機率估計雙方子力差（我方視角，正數是領先） */
export function materialEdge(kn: Knowledge, prob: Float64Array): number {
    let mine = 0;
    for (let p = 0; p < 60; p++) {
        const c = kn.board[p];
        if (c && sideOf(c) === kn.me) mine += VALUE[typeOf(c)];
    }
    let theirs = 0;
    for (let k = 0; k < N; k++) {
        if (kn.at[k] < 0) continue;
        for (const t of ALL_TYPES) theirs += prob[k * 13 + t] * VALUE[t];
    }
    return mine - theirs;
}

// ---------- 一個可能的真實盤面 ----------

interface Undo {
    from: number;
    to: number;
    a: number;
    d: number;
    ka: number;
    kd: number;
    ma: number;
    md: number;
    material: number;
    positional: number;
    m0: number;
    m1: number;
    s0: number;
    s1: number;
    quiet: number;
}

export class World {
    b: Int8Array;
    /** 每個點上的敵子編號（佈陣位置），不是敵子是 -1 */
    kid: Int8Array;
    /** 每個點上的我方子編號（佈陣位置），不是我方的子是 -1 */
    mid: Int8Array;
    sh: Shared;
    /** 對方攻擊我方第 k 枚子時，他自己估計的得失 */
    opp: Float64Array;
    val: Float64Array[];
    material = 0;
    positional = 0;
    mobile = [0, 0];
    marshals = [0, 0];
    quiet: number;
    stack: Undo[] = [];
    /** 走過幾步（計算量） */
    nodes = 0;
    /** 評估用的暫存：敵子、我方能動的子、對方能動的子所在的點 */
    ep = new Int8Array(N);
    mp = new Int8Array(N);
    tp = new Int8Array(N);

    constructor(kn: Knowledge, asg: Int8Array, sh: Shared, opp: Float64Array) {
        this.sh = sh;
        this.opp = opp;
        this.b = new Int8Array(kn.board);
        this.kid = new Int8Array(60).fill(-1);
        this.mid = new Int8Array(60).fill(-1);
        for (let k = 0; k < N; k++) {
            const p = kn.at[k];
            if (p >= 0) {
                this.b[p] = codeOf(kn.enemy, asg[k]);
                this.kid[p] = k;
            }
            if (kn.myAt[k] >= 0) this.mid[kn.myAt[k]] = k;
        }
        this.quiet = kn.quiet;
        this.val = [new Float64Array(VALUE), new Float64Array(VALUE)];
        // 工兵：對方還有地雷、自己工兵又少時比較值錢
        const count = (side: number, type: number) => {
            let n = 0;
            for (let p = 0; p < 60; p++) if (this.b[p] === codeOf(side, type)) n++;
            return n;
        };
        for (const side of [0, 1]) {
            const eng = count(side, ENGINEER);
            if (count(1 - side, MINE) > 0) this.val[side][ENGINEER] = eng <= 1 ? 40 : eng === 2 ? 30 : 22;
        }
        if (!sh.myFlagKnown) this.val[sh.me][MARSHAL] += FLAG_REVEAL_COST;
        this.val[sh.en][MARSHAL] += FLAG_REVEAL_COST;
        for (let p = 0; p < 60; p++) if (this.b[p]) this.add(this.b[p], p, 1);
    }

    add(code: number, p: number, sign: number) {
        const side = sideOf(code);
        const type = typeOf(code);
        const s = side === this.sh.me ? sign : -sign;
        this.material += s * this.val[side][type];
        this.positional += s * PST[side][type * 60 + p];
        if (isMobileType(type) && KIND[p] !== HQ) this.mobile[side] += sign;
        if (type === MARSHAL) this.marshals[side] += sign;
    }

    /** 走一步（不檢查合法），回傳戰鬥結果 */
    make(from: number, to: number): number {
        this.nodes++;
        const b = this.b;
        const a = b[from];
        const d = b[to];
        const ka = this.kid[from];
        const kd = this.kid[to];
        const ma = this.mid[from];
        const md = this.mid[to];
        this.stack.push({
            from, to, a, d, ka, kd, ma, md, material: this.material, positional: this.positional,
            m0: this.mobile[0], m1: this.mobile[1], s0: this.marshals[0], s1: this.marshals[1], quiet: this.quiet,
        });
        const r = d ? battle(typeOf(a), typeOf(d), this.sh.mineBoth) : MOVED;
        this.add(a, from, -1);
        b[from] = 0;
        this.kid[from] = -1;
        this.mid[from] = -1;
        if (d) this.add(d, to, -1);
        if (r === MOVED || r === WIN || r === CAPTURE) {
            b[to] = a;
            this.kid[to] = ka;
            this.mid[to] = ma;
            this.add(a, to, 1);
        } else if (r === LOSE) {
            this.add(d, to, 1);
        } else {
            b[to] = 0;
            this.kid[to] = -1;
            this.mid[to] = -1;
        }
        this.quiet = d ? 0 : this.quiet + 1;
        return r;
    }

    unmake() {
        const u = this.stack.pop();
        if (!u) return;
        this.b[u.from] = u.a;
        this.b[u.to] = u.d;
        this.kid[u.from] = u.ka;
        this.kid[u.to] = u.kd;
        this.mid[u.from] = u.ma;
        this.mid[u.to] = u.md;
        this.material = u.material;
        this.positional = u.positional;
        this.mobile[0] = u.m0;
        this.mobile[1] = u.m1;
        this.marshals[0] = u.s0;
        this.marshals[1] = u.s1;
        this.quiet = u.quiet;
    }

    /** 對方會不會用 from 的子攻擊 to 的我方子（他自己估計划算才會） */
    oppWouldAttack(from: number, to: number): boolean {
        const k = this.mid[to];
        return k < 0 || this.opp[k * 16 + typeOf(this.b[from])] > 0;
    }

    /** 奪旗的分數（司令先亡奪旗作和的選項） */
    captureScore(side: number): number {
        const sh = this.sh;
        if (sh.marshalDraw && this.marshals[side] === 0 && this.marshals[1 - side] > 0) return 0;
        return side === sh.me ? WIN_SCORE : -WIN_SCORE;
    }

    /** 盤面評估（我方視角）；meToMove 表示評估時輪到我方 */
    evaluate(meToMove: boolean): number {
        const b = this.b;
        const sh = this.sh;
        const me = sh.me;
        const en = sh.en;
        // 先整理：我方能動的子、對方能動的子、所有敵子
        const mine = this.mp;
        const theirs = this.tp;
        const ep = this.ep;
        let nm = 0;
        let nt = 0;
        let ne = 0;
        for (let p = 0; p < 60; p++) {
            const c = b[p];
            if (!c) continue;
            if (this.kid[p] >= 0) ep[ne++] = p;
            if (!MOBILE[c] || KIND[p] === HQ) continue;
            if (sideOf(c) === me) mine[nm++] = p;
            else theirs[nt++] = p;
        }
        // 長期的優勢（子力＋位置）：越接近「連續 60 步無碰子判和」越不值錢（領先的一方會想辦法碰子，落後的一方樂得拖）
        const quiet = this.quiet;
        let score = (this.material + this.positional) * (quiet > 30 ? 1 - (0.8 * Math.min(30, quiet - 30)) / 30 : 1);
        const enemyMobile = (p: number) => {
            const c = b[p];
            return c !== 0 && sideOf(c) === en && MOBILE[c] === 1 && KIND[p] !== HQ;
        };
        // 護旗：敵方能動的子貼到軍旗旁邊
        const F = sh.myFlag;
        if (F >= 0) {
            let open = 0;
            for (const q of ADJ[F]) {
                const c = b[q];
                if (c !== codeOf(me, MINE)) open++;
                if (enemyMobile(q)) {
                    score -= meToMove ? 400 : sh.myFlagKnown ? 6000 : 3500;
                    continue;
                }
                const guard = c === codeOf(me, MINE);
                for (const q2 of ADJ[q]) if (q2 !== F && enemyMobile(q2)) score -= guard ? 6 : 25;
            }
            // 軍旗旁還有沒被地雷封住的點時，旗區要留一枚強子或炸彈
            if (open) {
                let guarded = false;
                for (let i = 0; i < nm && !guarded; i++) {
                    const p = mine[i];
                    if (typeOf(b[p]) >= 5 && DIST[p * 60 + F] <= 2) guarded = true;
                }
                if (!guarded) score -= 8 * open;
            }
        }
        // 攻旗：靠近可能是軍旗的大本營（機率來自推理）
        for (const h of sh.hqFlag) {
            if (this.kid[h.p] !== h.k) continue;
            let near = false;
            let a1 = 0;
            let a2 = 0;
            let a3 = 0;
            for (let i = 0; i < nm; i++) {
                const p = mine[i];
                const d = DIST[p * 60 + h.p];
                if (d === 1) near = true;
                // 遠距離：最適合的三枚子往這個大本營靠近
                const v = HUNTER[typeOf(b[p])] * Math.max(0, 11 - d);
                if (v > a1) {
                    a3 = a2;
                    a2 = a1;
                    a1 = v;
                } else if (v > a2) {
                    a3 = a2;
                    a2 = v;
                } else if (v > a3) a3 = v;
            }
            if (near) score += h.prob * (meToMove ? 2500 : 150);
            score += h.prob * sh.drive * (a1 + a2 + a3);
        }
        // 相鄰的威脅（對方覺得划算、而且真的吃得掉的）與機會（我方用機率算的期望得失）
        let threat = 0;
        let chance = 0;
        for (let i = 0; i < nm; i++) {
            const p = mine[i];
            const t = typeOf(b[p]);
            for (const q of ADJ[p]) {
                const k = this.kid[q];
                if (k < 0 || KIND[q] === CAMP) continue;
                const g = sh.evt[k * 16 + t];
                if (g > chance) chance = g;
            }
        }
        for (let i = 0; i < nt; i++) {
            const p = theirs[i];
            const t = typeOf(b[p]);
            for (const q of ADJ[p]) {
                const cq = b[q];
                if (!cq || sideOf(cq) !== me || KIND[q] === CAMP) continue;
                const tq = typeOf(cq);
                if (tq === FLAG || !this.oppWouldAttack(p, q)) continue;
                const r = battle(t, tq, sh.mineBoth);
                const loss = r === WIN ? this.val[me][tq] : r === BOTH ? this.val[me][tq] - this.val[en][t] : r === LOSE ? -this.val[en][t] : 0;
                if (loss > threat) threat = loss;
            }
        }
        score += meToMove ? 0.5 * chance - 0.35 * threat : 0.15 * chance - 0.8 * threat;
        // 求戰：領先或太久沒碰子時，大子往「期望吃得掉」的敵子靠近
        if (sh.contact > 0) {
            let c1 = 0;
            let c2 = 0;
            for (let i = 0; i < nm; i++) {
                const p = mine[i];
                const t = typeOf(b[p]);
                if (t < 4) continue;
                let bestHere = 0;
                for (let j = 0; j < ne; j++) {
                    const x = ep[j];
                    const g = sh.evt[this.kid[x] * 16 + t];
                    if (g <= 3) continue;
                    const v = g / (1 + DIST[p * 60 + x]);
                    if (v > bestHere) bestHere = v;
                }
                if (bestHere > c1) {
                    c2 = c1;
                    c1 = bestHere;
                } else if (bestHere > c2) c2 = bestHere;
            }
            score += sh.contact * (c1 + c2);
        }
        // 殘局：能動的子越少，越接近「無棋可走」判負
        if (this.mobile[en] <= 3) score += (4 - this.mobile[en]) * 30;
        if (this.mobile[me] <= 3) score -= (4 - this.mobile[me]) * 30;
        return score;
    }
}
