/*
 * 電腦的推理（信念表，第 8.3 節）：只用某一方視角裡的資訊——自己的佈陣、公開戰報、公開的身份。
 * 從視角（ArmyView）重走一遍公開戰報，替每枚敵子（含陣亡的）算出「可能是哪幾種」：
 *
 * - 佈陣限制：不在最後兩排 → 不是地雷；在第一排 → 不是炸彈；不在大本營 → 不是軍旗。
 * - 動過 → 不是地雷、軍旗；鐵路上走的路非工兵走不到（超過 3 步、或直線規則下要轉彎）→ 一定是工兵。
 * - 每次戰鬥：我方子的種類已知，用 battle() 反推敵子可能的種類（含炸彈、地雷、軍旗，選項規則也一樣）。
 * - 亮旗：那一戰陣亡的敵子是司令，公開的點是軍旗。交戰亮子、明棋：直接知道。
 * - 數量守恆：每種棋子的總數固定。用二分圖配對檢查，得到「確實可能」的種類（可推定身份）。
 *
 * 抽樣：依佈陣先驗（電腦自己的佈陣產生器與均勻合法佈陣的混合）加權，抽出滿足全部硬性限制的完整身份分配。
 */
import { HQ, KIND, connected } from './board';
import { SETUP_POINTS, randomSetup, setupIsHq, setupRow, setupType } from './setup';
import { targetsFrom } from './moves';
import {
    ALL_TYPES, BOMB, BOTH, CAPTURE, CAPTURE_BOMB, ENGINEER, FLAG, LOSE, MARSHAL, MINE, MOVED, PIECES_PER_SIDE, PLATOON, TYPE_COUNT, UNKNOWN,
    WIN, battle, codeOf, isMobileType, parseBoard, sideOf, typeOf, typeOfChar, type ArmyRules,
} from './pieces';
import { generateSetup } from './aiSetup';
import { seededRandom, shuffle } from './rng';
import { startIds, type ArmyView } from './view';

const N = PIECES_PER_SIDE;
const bit = (t: number) => 1 << t;
const ALL_MASK = ALL_TYPES.reduce((m, t) => m | bit(t), 0);
const MOBILE_MASK = ALL_TYPES.filter(isMobileType).reduce((m, t) => m | bit(t), 0);

export interface Knowledge {
    me: number;
    enemy: number;
    rules: ArmyRules;
    /** 現在的盤面：自己的子是真的種類，敵子是暗子（已確定的寫出種類） */
    board: Int8Array;
    /** 每個點的棋子編號（方 × 25 + 佈陣位置），空點 -1 */
    ids: Int8Array;
    /** 敵子（依佈陣位置 0～24）可能的種類，位元 1 << 種類 */
    mask: Int32Array;
    /** 敵子現在的位置，陣亡是 -1 */
    at: Int8Array;
    /** 敵子動過幾次 */
    moves: Int16Array;
    /** 敵子主動攻擊過幾次 */
    attacks: Int16Array;
    /** 自己的子（依佈陣位置）現在的位置，陣亡是 -1 */
    myAt: Int8Array;
    /** 自己的子動過幾次 */
    myMoves: Int16Array;
    mySetup: string;
    ply: number;
    quiet: number;
    myFlag: number;
    /** 已公開的敵方軍旗位置；不知道是 -1 */
    enemyFlag: number;
    /** 自己最近幾步：[起點, 終點]，最新的在最後 */
    myRecent: [number, number][];
    /** 推理有矛盾（理論上不會發生），已經放寬限制 */
    relaxed: boolean;
}

/** 某一方佈陣位置 k 的佈陣限制 */
export function setupMask(k: number): number {
    let m = ALL_MASK;
    if (setupRow(k) > 2) m &= ~bit(MINE);
    if (setupRow(k) === 6) m &= ~bit(BOMB);
    if (!setupIsHq(k)) m &= ~bit(FLAG);
    return m;
}

/** 攻擊結果 r 之下，攻方（或守方）可能的種類 */
function attackerMask(defType: number, r: number, mineBoth: boolean): number {
    let m = 0;
    for (const t of ALL_TYPES) if (isMobileType(t) && battle(t, defType, mineBoth) === r) m |= bit(t);
    return m;
}
function defenderMask(attType: number, r: number, mineBoth: boolean): number {
    let m = 0;
    for (const t of ALL_TYPES) if (battle(attType, t, mineBoth) === r) m |= bit(t);
    return m;
}

/** 從視角建立信念表（viewer 必須是 0 或 1） */
export function buildKnowledge(view: ArmyView): Knowledge {
    const me = view.viewer;
    const enemy = 1 - me;
    const rules = view.rules;
    const mineBoth = rules.mine === 'both';
    const mySetup = view.setups[me];
    const board = new Int8Array(60);
    for (let k = 0; k < N; k++) {
        board[SETUP_POINTS[me][k]] = codeOf(me, setupType(mySetup, k));
        board[SETUP_POINTS[enemy][k]] = codeOf(enemy, UNKNOWN);
    }
    const ids = startIds();
    const mask = new Int32Array(N);
    const at = new Int8Array(N);
    const myAt = new Int8Array(N);
    for (let k = 0; k < N; k++) {
        mask[k] = setupMask(k);
        at[k] = SETUP_POINTS[enemy][k];
        myAt[k] = SETUP_POINTS[me][k];
    }
    const moves = new Int16Array(N);
    const attacks = new Int16Array(N);
    const myMoves = new Int16Array(N);
    let enemyFlag = -1;
    const myRecent: [number, number][] = [];
    const enemyBase = enemy * N;
    const isEnemy = (id: number) => id >= enemyBase && id < enemyBase + N;
    const isMine = (id: number) => id >= 0 && !isEnemy(id);

    view.log.forEach((rec, i) => {
        const side = i % 2;
        if (rec.f < 0) return;
        const { f, t, r } = rec;
        const a = ids[f];
        const d = ids[t];
        if (a < 0) return; // 戰報和盤面對不上（不會發生）
        if (side === enemy) {
            const k = a - enemyBase;
            moves[k]++;
            mask[k] &= MOBILE_MASK;
            // 鐵路多步：非工兵走不到的路，一定是工兵
            if (!connected(f, t)) {
                board[f] = codeOf(enemy, PLATOON);
                if (!targetsFrom(board, f, rules.rail).includes(t)) mask[k] &= bit(ENGINEER);
                board[f] = codeOf(enemy, UNKNOWN);
            }
            if (d >= 0 && isMine(d)) {
                attacks[k]++;
                mask[k] &= attackerMask(typeOf(board[t]), r, mineBoth);
            }
            if (rec.a) mask[k] &= bit(rec.a);
        } else {
            myMoves[a % N]++;
            myRecent.push([f, t]);
            if (d >= 0 && isEnemy(d)) {
                const kd = d - enemyBase;
                mask[kd] &= defenderMask(typeOf(board[f]), r, mineBoth);
                if (rec.d) mask[kd] &= bit(rec.d);
            }
        }
        // 亮旗：這一戰陣亡的敵子是司令，公開的點是軍旗
        const flagAt = enemy === 0 ? rec.v0 : rec.v1;
        if (flagAt !== undefined && flagAt >= 0) {
            enemyFlag = flagAt;
            const fid = ids[flagAt];
            if (isEnemy(fid)) mask[fid - enemyBase] &= bit(FLAG);
            const attDied = r === LOSE || r === BOTH;
            const defDied = r === WIN || r === BOTH;
            if (attDied && isEnemy(a)) mask[a - enemyBase] &= bit(MARSHAL);
            if (defDied && isEnemy(d)) mask[d - enemyBase] &= bit(MARSHAL);
        }
        // 更新盤面與編號
        const att = board[f];
        board[f] = 0;
        ids[f] = -1;
        if (r === MOVED || r === WIN || r === CAPTURE) {
            board[t] = att;
            ids[t] = a;
        } else if (r === BOTH || r === CAPTURE_BOMB) {
            board[t] = 0;
            ids[t] = -1;
        }
        if (isEnemy(a)) at[a - enemyBase] = r === MOVED || r === WIN || r === CAPTURE ? t : -1;
        else myAt[a % N] = r === MOVED || r === WIN || r === CAPTURE ? t : -1;
        if (d >= 0 && r !== MOVED && r !== LOSE) {
            if (isEnemy(d)) at[d - enemyBase] = -1;
            else myAt[d % N] = -1;
        }
    });

    // 明棋、對局結束：對方佈陣直接看得到
    const enemySetup = view.setups[enemy];
    if (enemySetup) for (let k = 0; k < N; k++) mask[k] &= bit(setupType(enemySetup, k));

    const kn: Knowledge = {
        me, enemy, rules, board, ids, mask, at, moves, attacks, myAt, myMoves, mySetup,
        ply: view.log.length, quiet: view.quiet, myFlag: SETUP_POINTS[me][mySetup.indexOf('F')], enemyFlag,
        myRecent: myRecent.slice(-8), relaxed: false,
    };
    if (!view.setups[me]) kn.myFlag = -1;
    // 數量守恆：只留下確實可能的種類；有矛盾就放寬（理論上不會發生）
    if (!refineMasks(mask)) {
        kn.relaxed = true;
        for (let k = 0; k < N; k++) mask[k] = setupMask(k) & (moves[k] ? MOBILE_MASK : ALL_MASK);
        if (!refineMasks(mask)) for (let k = 0; k < N; k++) mask[k] = setupMask(k);
    }
    // 已確定的敵子寫進盤面
    for (let k = 0; k < N; k++) {
        const p = at[k];
        if (p >= 0 && single(mask[k])) board[p] = codeOf(enemy, single(mask[k]));
    }
    if (enemyFlag < 0) {
        for (let k = 0; k < N; k++) if (at[k] >= 0 && mask[k] === bit(FLAG)) enemyFlag = at[k];
    }
    return kn;
}

/** 只有一種可能時回傳那個種類，否則 0 */
export function single(m: number): number {
    if (m === 0 || (m & (m - 1)) !== 0) return 0;
    return 31 - Math.clz32(m);
}

// ---------- 配對（每種棋子的數量固定） ----------

/** 找一個完整的身份分配（每枚敵子一種，數量剛好）；找不到回傳 null。order 決定嘗試順序（給抽樣用） */
export function findAssignment(mask: ArrayLike<number>, random?: () => number): Int8Array | null {
    const asg = new Int8Array(N);
    const holders: number[][] = Array.from({ length: 13 }, () => []);
    const types = ALL_TYPES.slice();
    const order = Array.from({ length: N }, (_, k) => k);
    if (random) shuffle(order, random);
    const visited = new Uint8Array(13);
    const tryPlace = (k: number): boolean => {
        const ts = random ? shuffle(types.slice(), random) : types;
        for (const t of ts) {
            if (!(mask[k] & bit(t)) || visited[t]) continue;
            visited[t] = 1;
            if (holders[t].length < TYPE_COUNT[t]) {
                holders[t].push(k);
                asg[k] = t;
                return true;
            }
            for (let i = 0; i < holders[t].length; i++) {
                const j = holders[t][i];
                if (tryPlace(j)) {
                    holders[t][i] = k;
                    asg[k] = t;
                    return true;
                }
            }
        }
        return false;
    };
    for (const k of order) {
        visited.fill(0);
        if (!tryPlace(k)) return null;
    }
    return asg;
}

/** 每種棋子目前由哪些「還沒固定」的子擔任 */
function holdersOf(asg: Int8Array, fixed: Uint8Array): number[][] {
    const holders: number[][] = Array.from({ length: 13 }, () => []);
    for (let j = 0; j < N; j++) if (!fixed[j]) holders[asg[j]].push(j);
    return holders;
}

/**
 * 在分配 asg 之下，能不能讓 k 改成 t（其他沒固定的子跟著調整）：在「種類」之間找一條交替路徑。
 * 每種棋子的數量剛好用完，所以 t 會多一枚、asg[k] 會少一枚：要從 t 走到 asg[k]。
 * 找得到就回傳要改的 [棋子, 新種類] 清單（不含 k 自己），找不到回傳 null。
 */
function reassignPath(asg: Int8Array, mask: ArrayLike<number>, holders: number[][], k: number, t: number): [number, number][] | null {
    const target = asg[k];
    if (t === target) return [];
    const prevType = new Int8Array(13);
    const prevPiece = new Int8Array(13);
    const seenType = new Uint8Array(13);
    const queue = [t];
    seenType[t] = 1;
    for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi];
        for (const j of holders[u]) {
            if (j === k) continue;
            const mj = mask[j];
            for (const v of ALL_TYPES) {
                if (seenType[v] || !(mj & bit(v))) continue;
                seenType[v] = 1;
                prevType[v] = u;
                prevPiece[v] = j;
                if (v === target) {
                    const path: [number, number][] = [];
                    let x = v;
                    while (x !== t) {
                        path.push([prevPiece[x], x]);
                        x = prevType[x];
                    }
                    return path;
                }
                queue.push(v);
            }
        }
    }
    return null;
}

/** 依數量守恆把每枚子的可能種類縮到「確實可能」；整體無解回傳 false（mask 不動） */
export function refineMasks(mask: Int32Array): boolean {
    const asg = findAssignment(mask);
    if (!asg) return false;
    const holders = holdersOf(asg, new Uint8Array(N));
    const next = new Int32Array(N);
    for (let k = 0; k < N; k++) {
        for (const t of ALL_TYPES) if ((mask[k] & bit(t)) !== 0 && reassignPath(asg, mask, holders, k, t)) next[k] |= bit(t);
    }
    mask.set(next);
    return true;
}

// ---------- 先驗與抽樣 ----------

let priorCache: Float64Array | null = null;

/** 佈陣先驗：佈陣位置 k 放種類 t 的機率（電腦自己的佈陣產生器 55%、均勻合法佈陣 45%） */
export function setupPrior(): Float64Array {
    if (priorCache) return priorCache;
    const prior = new Float64Array(N * 13);
    const random = seededRandom(20261218);
    const samples = 1500;
    for (let i = 0; i < samples; i++) {
        const a = generateSetup(random);
        const u = randomSetup(random);
        for (let k = 0; k < N; k++) {
            prior[k * 13 + typeOfChar(a[k])] += 0.55 / samples;
            prior[k * 13 + typeOfChar(u[k])] += 0.45 / samples;
        }
    }
    for (let k = 0; k < N; k++) for (const t of ALL_TYPES) if (setupMask(k) & bit(t)) prior[k * 13 + t] += 0.002;
    priorCache = prior;
    return prior;
}

/** 每枚敵子每種身份的抽樣權重：佈陣先驗 × 行為線索（一直沒動的後排子比較像地雷；主動攻擊的比較像大子或炸彈） */
export function sampleWeights(kn: Knowledge): Float64Array {
    const prior = setupPrior();
    const w = new Float64Array(N * 13);
    const late = Math.min(kn.ply, 160);
    for (let k = 0; k < N; k++) {
        const quietBack = !kn.moves[k] && kn.at[k] >= 0 && KIND[kn.at[k]] !== HQ;
        for (const t of ALL_TYPES) {
            if (!(kn.mask[k] & bit(t))) continue;
            let x = prior[k * 13 + t];
            if (quietBack && t === MINE) x *= 1 + late / 40;
            if (kn.attacks[k] && (t >= 6 && t <= BOMB)) x *= 1 + 0.5 * Math.min(kn.attacks[k], 3);
            if (kn.moves[k] >= 6 && t >= 7 && t <= MARSHAL) x *= 1.3;
            w[k * 13 + t] = x;
        }
    }
    return w;
}

/**
 * 抽 n 個完整的敵方身份分配（每個是 25 個種類），全部滿足硬性限制與數量守恆，依權重抽。
 * 做法：先找一個合法分配，再依隨機順序逐枚決定身份（只在不破壞可行性的種類中依權重抽）。
 */
export function sampleWorlds(kn: Knowledge, n: number, random: () => number, weights: Float64Array = sampleWeights(kn)): Int8Array[] {
    const out: Int8Array[] = [];
    const base = findAssignment(kn.mask, random);
    if (!base) {
        // 理論上不會發生：各自依權重抽（不管數量）
        for (let s = 0; s < n; s++) {
            const asg = new Int8Array(N);
            for (let k = 0; k < N; k++) {
                const ts = ALL_TYPES.filter(t => kn.mask[k] & bit(t));
                asg[k] = ts.length ? ts[Math.floor(random() * ts.length)] : PLATOON;
            }
            out.push(asg);
        }
        return out;
    }
    const order = Array.from({ length: N }, (_, k) => k);
    const fixed = new Uint8Array(N);
    const cand: number[] = [];
    const paths: ([number, number][] | null)[] = [];
    const wts: number[] = [];
    for (let s = 0; s < n; s++) {
        const asg = new Int8Array(base);
        fixed.fill(0);
        shuffle(order, random);
        for (const k of order) {
            cand.length = 0;
            paths.length = 0;
            wts.length = 0;
            const holders = holdersOf(asg, fixed);
            for (const t of ALL_TYPES) {
                if (!(kn.mask[k] & bit(t))) continue;
                const path = reassignPath(asg, kn.mask, holders, k, t);
                if (!path) continue;
                cand.push(t);
                paths.push(path);
                wts.push(Math.max(weights[k * 13 + t], 1e-9));
            }
            let total = 0;
            for (const x of wts) total += x;
            let roll = random() * total;
            let pick = cand.length - 1;
            for (let i = 0; i < cand.length; i++) {
                roll -= wts[i];
                if (roll < 0) {
                    pick = i;
                    break;
                }
            }
            if (pick >= 0) {
                for (const [j, v] of paths[pick] ?? []) asg[j] = v;
                asg[k] = cand[pick];
            }
            fixed[k] = 1;
        }
        out.push(asg);
    }
    return out;
}

/** 抽樣結果 → 每枚敵子每種身份的機率 prob[k * 13 + t] */
export function marginals(worlds: Int8Array[]): Float64Array {
    const prob = new Float64Array(N * 13);
    if (!worlds.length) return prob;
    for (const w of worlds) for (let k = 0; k < N; k++) prob[k * 13 + w[k]] += 1;
    for (let i = 0; i < prob.length; i++) prob[i] /= worlds.length;
    return prob;
}

// ---------- 給畫面用：可推定身份 ----------

/**
 * 從某一方的視角推得出的敵子可能種類（還在場上的）：{ 點: 可能的種類[] }。
 * 只有一種可能的就是「可推定身份」，畫面可以自動在背面標字。只用該方自己的資訊。
 */
export function enemyPossibilities(view: ArmyView): Record<number, number[]> {
    const out: Record<number, number[]> = {};
    if (view.viewer !== 0 && view.viewer !== 1) return out;
    const kn = buildKnowledge(view);
    const b = parseBoard(view.board);
    for (let k = 0; k < N; k++) {
        const p = kn.at[k];
        if (p < 0 || !b[p] || sideOf(b[p]) !== kn.enemy) continue;
        out[p] = ALL_TYPES.filter(t => kn.mask[k] & bit(t));
    }
    return out;
}

/** 可推定身份：只剩一種可能的敵子 { 點: 種類 } */
export function deducedIdentities(view: ArmyView): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [p, ts] of Object.entries(enemyPossibilities(view))) if (ts.length === 1) out[Number(p)] = ts[0];
    return out;
}
