import { settleOutcomes, type SeatOutcome, type SettleRules } from './scoring';

/*
 * 電腦用的精簡牌局：52 張牌各在哪裡、四列的兩端、各家的張數，全部用型別陣列存，
 * 模擬一整局只要幾十微秒。牌的編號是 花色 × 13 ＋ 點數 − 1（♣ 0、♦ 1、♥ 2、♠ 3）。
 * 規則和 engine.ts 完全相同（測試會拿兩邊互相比對）。
 */

/** owner 的值：0～3 在該座位的手上；COVER + 座位 是該座位蓋掉的；TABLE 在桌上；UNKNOWN 不知道在哪 */
export const TABLE = -1;
export const COVER = 8;
export const UNKNOWN = 20;
export const SPADE7 = 3 * 13 + 6;
export const CHOP_POINTS = 3;

export const suitOf = (k: number) => (k / 13) | 0;
export const rankOf = (k: number) => (k % 13) + 1;
export const idx = (suit: number, rank: number) => suit * 13 + rank - 1;

export interface SimRules extends SettleRules {
    chop: boolean;
    /** 首張蓋牌不得 A／K */
    noAK: boolean;
}

export interface Sim {
    n: number;
    owner: Int8Array;
    /** 四列的兩端；0 表示還沒開 */
    lo: Int8Array;
    hi: Int8Array;
    closed: Uint8Array;
    /** 各座位的手牌張數、蓋牌張數、蓋牌點數、出牌張數 */
    hand: Int8Array;
    covers: Int8Array;
    coverPts: Int16Array;
    plays: Int8Array;
    /** 最後一個動作是打出 7 */
    lastSeven: Uint8Array;
    /** 斬龍：斬掉的張數 */
    chopped: Int16Array;
    /** 輪到的座位；-1 表示本局結束 */
    turn: number;
    starter: number;
    rules: SimRules;
}

export function newSim(n: number, rules: SimRules): Sim {
    return {
        n,
        owner: new Int8Array(52),
        lo: new Int8Array(4),
        hi: new Int8Array(4),
        closed: new Uint8Array(4),
        hand: new Int8Array(n),
        covers: new Int8Array(n),
        coverPts: new Int16Array(n),
        plays: new Int8Array(n),
        lastSeven: new Uint8Array(n),
        chopped: new Int16Array(n),
        turn: 0,
        starter: 0,
        rules,
    };
}

export function copySim(dst: Sim, src: Sim): Sim {
    dst.owner.set(src.owner);
    dst.lo.set(src.lo);
    dst.hi.set(src.hi);
    dst.closed.set(src.closed);
    dst.hand.set(src.hand);
    dst.covers.set(src.covers);
    dst.coverPts.set(src.coverPts);
    dst.plays.set(src.plays);
    dst.lastSeven.set(src.lastSeven);
    dst.chopped.set(src.chopped);
    dst.turn = src.turn;
    dst.starter = src.starter;
    dst.rules = src.rules;
    return dst;
}

export const cloneSim = (src: Sim) => copySim(newSim(src.n, src.rules), src);

/** 這張牌現在接不接得上桌面 */
export function fits(sim: Sim, k: number): boolean {
    if (sim.lo[3] === 0) return k === SPADE7;
    const s = suitOf(k);
    const r = rankOf(k);
    if (sim.lo[s] === 0) return r === 7;
    if (sim.closed[s]) return false;
    return r === sim.lo[s] - 1 || r === sim.hi[s] + 1;
}

/** 現在接得上桌面的位置（最多 8 個），寫進 out，回傳個數 */
export function slotsInto(sim: Sim, out: Int8Array): number {
    if (sim.lo[3] === 0) {
        out[0] = SPADE7;
        return 1;
    }
    let c = 0;
    for (let s = 0; s < 4; s++) {
        if (sim.lo[s] === 0) out[c++] = idx(s, 7);
        else if (!sim.closed[s]) {
            if (sim.lo[s] > 1) out[c++] = idx(s, sim.lo[s] - 1);
            if (sim.hi[s] < 13) out[c++] = idx(s, sim.hi[s] + 1);
        }
    }
    return c;
}

const slotBuf = new Int8Array(8);

/** seat 手上可以出的牌，寫進 out，回傳張數 */
export function legalInto(sim: Sim, seat: number, out: Int8Array): number {
    const c = slotsInto(sim, slotBuf);
    let m = 0;
    for (let i = 0; i < c; i++) if (sim.owner[slotBuf[i]] === seat) out[m++] = slotBuf[i];
    return m;
}

export function playInto(sim: Sim, seat: number, k: number): void {
    const s = suitOf(k);
    const r = rankOf(k);
    sim.owner[k] = TABLE;
    if (sim.lo[s] === 0) {
        sim.lo[s] = r;
        sim.hi[s] = r;
    } else if (r < sim.lo[s]) sim.lo[s] = r;
    else sim.hi[s] = r;
    if (sim.rules.chop && !sim.closed[s] && (sim.lo[s] === 1 || sim.hi[s] === 13)) {
        sim.closed[s] = 1;
        sim.chopped[seat] += 13 - (sim.hi[s] - sim.lo[s] + 1);
    }
    sim.hand[seat]--;
    sim.plays[seat]++;
    sim.lastSeven[seat] = r === 7 ? 1 : 0;
}

export function coverInto(sim: Sim, seat: number, k: number): void {
    sim.owner[k] = COVER + seat;
    sim.hand[seat]--;
    sim.covers[seat]++;
    sim.coverPts[seat] += rankOf(k);
    sim.lastSeven[seat] = 0;
}

/** 首張蓋牌限制下，這張能不能蓋 */
export function coverAllowed(sim: Sim, seat: number, k: number): boolean {
    if (!sim.rules.noAK || sim.covers[seat] > 0) return true;
    const r = rankOf(k);
    if (r !== 1 && r !== 13) return true;
    for (let j = 0; j < 52; j++) {
        const rj = rankOf(j);
        if (sim.owner[j] === seat && rj !== 1 && rj !== 13) return false;
    }
    return true;
}

/** 沒有任何人手上有接得上的牌（之後只會一直蓋牌） */
export function onlyDeadLeft(sim: Sim): boolean {
    const c = slotsInto(sim, slotBuf);
    for (let i = 0; i < c; i++) {
        const o = sim.owner[slotBuf[i]];
        if (o >= 0 && o < sim.n) return false;
    }
    return true;
}

/** 做完動作後換下一位；全部處理完或只剩死牌時（直接全部蓋掉）本局結束，turn = -1 */
export function advanceSim(sim: Sim, seat: number): void {
    let holders = 0;
    for (let j = 0; j < sim.n; j++) if (sim.hand[j] > 0) holders++;
    if (holders === 0) {
        sim.turn = -1;
        return;
    }
    if (onlyDeadLeft(sim)) {
        // 剩下的動作全是蓋牌，順序不影響結果
        for (let k = 0; k < 52; k++) {
            const o = sim.owner[k];
            if (o >= 0 && o < sim.n) coverInto(sim, o, k);
        }
        sim.turn = -1;
        return;
    }
    for (let d = 1; d <= sim.n; d++) {
        const j = (seat + d) % sim.n;
        if (sim.hand[j] > 0) {
            sim.turn = j;
            return;
        }
    }
}

export function outcomesOf(sim: Sim): SeatOutcome[] {
    const out: SeatOutcome[] = [];
    for (let i = 0; i < sim.n; i++) {
        out.push({
            points: sim.coverPts[i] - sim.chopped[i] * CHOP_POINTS,
            count: sim.covers[i],
            lastSeven: sim.lastSeven[i] === 1,
            allCovered: sim.plays[i] === 0,
            order: (i - sim.starter + sim.n) % sim.n,
        });
    }
    return out;
}

/** 本局結束後各座位的得失分 */
export const simDeltas = (sim: Sim): number[] => settleOutcomes(outcomesOf(sim), sim.rules).deltas;
