import type { SevensSettleMode } from './types';

/*
 * 名次與結算（規格 §4.3～§4.5、§5-15～§5-22）。只用數字，牌局結算和電腦的模擬共用同一份。
 *
 * 名次依序比較：1. 全蓋者最前（兩人以上全蓋時依出牌順序，§5-20）；2. P 小者在前；3. C 少者在前；
 * 4. 有尾張七者在前；5. 出牌順序（從 ♠7 持有者算起）較早者在前。第 1 名是本局唯一的贏家。
 *
 * 贏家通吃：每位輸家付 P × 底分 × M贏 × M_j；M贏 = 尾張七 4、脫手 2、其他 1（關閉加倍規則時一律 1）；
 * M_j = 開啟「超過 40 點加倍」且 P > 40 時 2。沒有成為贏家的全蓋者不付也不收。
 * 互找差額：淨分 = (S − n × P) × 底分，全蓋者以 P = 0 計算，不套用任何加倍。
 */

export interface SeatOutcome {
    /** P：蓋牌點數（斬龍模式再扣掉斬龍獎勵，可能是負的） */
    points: number;
    /** C：蓋牌張數 */
    count: number;
    lastSeven: boolean;
    allCovered: boolean;
    /** 出牌順序：0 是起手者（♠7 持有者），依輪轉方向遞增 */
    order: number;
}

export interface SettleRules {
    settle: SevensSettleMode;
    doubling: boolean;
    over40: boolean;
    base: number;
}

export interface SettleResult {
    /** 依座位：名次 1～n */
    places: number[];
    winner: number;
    winMultiplier: number;
    /** 依座位：贏家是 M贏；輸家是 M贏 × M_j；不付分的全蓋者是 0；互找差額一律 1 */
    multipliers: number[];
    deltas: number[];
}

/** 名次比較：負數表示 a 排在 b 前面 */
export function compareOutcomes(a: SeatOutcome, b: SeatOutcome): number {
    if (a.allCovered !== b.allCovered) return a.allCovered ? -1 : 1;
    if (a.allCovered) return a.order - b.order;
    return a.points - b.points || a.count - b.count || Number(b.lastSeven) - Number(a.lastSeven) || a.order - b.order;
}

/** 贏家的倍數 M贏 */
export function winMultiplierOf(winner: SeatOutcome, rules: SettleRules): number {
    if (rules.settle !== 'winner' || !rules.doubling) return 1;
    if (winner.lastSeven) return 4;
    return winner.count === 0 ? 2 : 1;
}

/** 0 不要變成 −0（測試和比對都比較單純） */
const neg = (v: number) => (v === 0 ? 0 : -v);

export function settleOutcomes(outcomes: SeatOutcome[], rules: SettleRules): SettleResult {
    const n = outcomes.length;
    const order = outcomes.map((_, i) => i).sort((i, j) => compareOutcomes(outcomes[i], outcomes[j]));
    const places: number[] = new Array(n);
    order.forEach((seat, idx) => { places[seat] = idx + 1; });
    const winner = order[0];
    if (rules.settle === 'diff') {
        const p = outcomes.map(o => (o.allCovered ? 0 : o.points));
        const total = p.reduce((a, b) => a + b, 0);
        return { places, winner, winMultiplier: 1, multipliers: p.map(() => 1), deltas: p.map(x => (total - n * x) * rules.base + 0) };
    }
    const winMultiplier = winMultiplierOf(outcomes[winner], rules);
    const multipliers = outcomes.map((o, i) => {
        if (i === winner) return winMultiplier;
        if (o.allCovered) return 0;
        return winMultiplier * (rules.over40 && o.points > 40 ? 2 : 1);
    });
    const pays = outcomes.map((o, i) => (i === winner ? 0 : Math.max(0, o.points) * rules.base * multipliers[i]));
    const total = pays.reduce((a, b) => a + b, 0);
    return { places, winner, winMultiplier, multipliers, deltas: pays.map((p, i) => (i === winner ? total : neg(p))) };
}

// ---------- 整場排名 ----------

export interface MatchEntry {
    playerId: string;
    name: string;
    score: number;
    coverTotal: number;
}

export interface MatchStanding extends MatchEntry {
    /** 名次；累計分數和全場蓋牌點數都相同時並列 */
    place: number;
}

/** 整場排名（規格 §7.7）：累計分數高的在前；同分時全場蓋牌點數總和少的在前；再相同就並列 */
export function rankMatch(entries: MatchEntry[]): MatchStanding[] {
    const sorted = [...entries].sort((a, b) => b.score - a.score || a.coverTotal - b.coverTotal);
    return sorted.map((e, i) => {
        const first = sorted.findIndex(x => x.score === e.score && x.coverTotal === e.coverTotal);
        return { ...e, place: (first < 0 ? i : first) + 1 };
    });
}
