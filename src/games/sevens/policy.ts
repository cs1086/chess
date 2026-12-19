import { COVER, CHOP_POINTS, coverAllowed, idx, rankOf, suitOf, type Sim } from './sim';

/*
 * 電腦「標準」難度的出牌與蓋牌（規格 §8.2、§8.3），也是「困難」難度模擬到局末時大家用的策略。
 *
 * 只看 seat 自己知道的東西：自己的手牌、自己的蓋牌、桌面、各家張數。
 * 別人的牌（不管在手上還是被蓋掉）一律當成「不知道」，再乘上 alive(k)：那張牌還在某人手上（沒被蓋掉）的機率。
 * 「接得上的機率」＝ 從桌面端點到這張牌之間，每一張不在自己手上的牌都還活著的機率相乘。
 *
 * 出牌：替每張可出的牌打分數，挑最高的。
 * - 打通自己後面的牌加分：點數 × 接得上的機率（高牌卡住最貴，所以高牌那一側優先打通）。
 * - 替對手打通的牌扣分：點數 × 接得上的機率 × 還在手上的機率（擋人：閘門牌扣著不出）。
 * - 7 會同時打開兩端，自己那個花色的牌少時扣分很多，自然會扣著 7（保命牌）。
 * 蓋牌：估計每張牌的成本，挑最低的。
 *   成本 =（點數 ＋ 少一步可走的代價）× 這張牌本來接得上的機率
 *        ＋ 外側自己的牌因此變死牌的損失 − α ÷（人數 − 1）× 外側對手的牌變死牌的點數。
 *   已經確定接不上的牌成本是 0（遲早要蓋），所以會先蓋。
 * 權重是用大量自我對戰調出來的（重複牌局、輪換座位）。
 */

export interface PolicyParams {
    /** 打通自己後面的牌：點數 × 接得上的機率 */
    ownPts: number;
    /** 替對手打通的牌：點數 × 接得上的機率 × 還在手上的機率 */
    oppPts: number;
    /** 扣著 7 的基本價值 */
    sevenHold: number;
    /** 蓋牌時害到對手的點數權重（再除以對手人數） */
    alpha: number;
    /** 蓋掉一張還有機會接上的牌，少了一步可走的代價 */
    coverTempo: number;
    /** 斬龍：獎勵與另一端變死牌的權重 */
    chop: number;
    /** 一張都沒出、已經蓋了這個比例的牌：改拚全蓋 */
    allCoverFrac: number;
}

export const DEFAULT_PARAMS: PolicyParams = {
    ownPts: 0.8,
    oppPts: 0.12,
    sevenHold: 2,
    alpha: 1,
    coverTempo: 2,
    chop: 1,
    allCoverFrac: 0.45,
};

/** 沒有推理時：別人的牌還在手上的機率 ≈ 別人的手牌張數 ÷（別人的手牌 + 別人的蓋牌） */
export function baseAlive(sim: Sim, seat: number): number {
    let hands = 0;
    let covers = 0;
    for (let j = 0; j < sim.n; j++) {
        if (j === seat) continue;
        hands += sim.hand[j];
        covers += sim.covers[j];
    }
    return hands + covers > 0 ? hands / (hands + covers) : 0;
}

/** 不是自己的牌還在別人手上的機率；7 永遠不會被蓋 */
const aliveOf = (k: number, alive: Float64Array | null, base: number) => (alive ? alive[k] : rankOf(k) === 7 ? 1 : base);

/** 從 start 往 step 方向（走到 A 或 K 為止）評估「打通這一段」的分數 */
function dirScore(sim: Sim, seat: number, s: number, start: number, step: number, p: PolicyParams, alive: Float64Array | null, base: number): number {
    let score = 0;
    let reach = 1;
    for (let r = start; r >= 1 && r <= 13; r += step) {
        const k = idx(s, r);
        const o = sim.owner[k];
        if (o === COVER + seat) break;
        if (o === seat) score += p.ownPts * r * reach;
        else {
            const pa = aliveOf(k, alive, base);
            score -= p.oppPts * r * reach * pa;
            reach *= pa;
        }
    }
    return score;
}

/** 斬龍模式出 A 或 K：拿到斬龍獎勵，另一端外側的牌全部變死牌 */
function chopScore(sim: Sim, seat: number, s: number, r: number, p: PolicyParams, alive: Float64Array | null, base: number): number {
    const lo = sim.lo[s];
    const hi = sim.hi[s];
    const chopped = 13 - ((r === 13 ? 13 : hi) - (r === 1 ? 1 : lo) + 1);
    let gain = CHOP_POINTS * chopped;
    const alpha = p.alpha / Math.max(1, sim.n - 1);
    const start = r === 1 ? hi + 1 : lo - 1;
    const step = r === 1 ? 1 : -1;
    let reach = 1;
    for (let rr = start; rr >= 1 && rr <= 13; rr += step) {
        const k = idx(s, rr);
        const o = sim.owner[k];
        if (o === COVER + seat) break;
        if (o === seat) gain -= rr * reach;
        else {
            const pa = aliveOf(k, alive, base);
            gain += alpha * rr * reach * pa;
            reach *= pa;
        }
    }
    return p.chop * gain;
}

export function playScore(sim: Sim, seat: number, k: number, p: PolicyParams, alive: Float64Array | null, base: number): number {
    const s = suitOf(k);
    const r = rankOf(k);
    if (r === 7) return dirScore(sim, seat, s, 6, -1, p, alive, base) + dirScore(sim, seat, s, 8, 1, p, alive, base) - p.sevenHold;
    if (sim.rules.chop && (r === 1 || r === 13)) return chopScore(sim, seat, s, r, p, alive, base);
    return r < 7 ? dirScore(sim, seat, s, r - 1, -1, p, alive, base) : dirScore(sim, seat, s, r + 1, 1, p, alive, base);
}

/** 從可出的牌裡挑分數最高的（同分取先列出的） */
export function choosePlay(sim: Sim, seat: number, legal: Int8Array, m: number, p: PolicyParams, alive: Float64Array | null, base: number): number {
    let best = legal[0];
    let bestScore = -Infinity;
    for (let i = 0; i < m; i++) {
        const score = playScore(sim, seat, legal[i], p, alive, base);
        if (score > bestScore + 1e-9) {
            best = legal[i];
            bestScore = score;
        }
    }
    return best;
}

/** 這張手牌如果留著，之後接得上的機率（只看自己知道的資訊；中間有自己蓋的牌就是 0） */
export function reachOf(sim: Sim, seat: number, k: number, alive: Float64Array | null, base: number): number {
    const s = suitOf(k);
    const r = rankOf(k);
    if (sim.closed[s]) return 0;
    if (r === 7) return 1;
    // 花色還沒開時，7 在別人手上（7 不會被蓋），從 7 旁邊算起
    const from = sim.lo[s] === 0 ? (r < 7 ? 6 : 8) : r < sim.lo[s] ? sim.lo[s] - 1 : sim.hi[s] + 1;
    const step = r < 7 ? -1 : 1;
    let reach = 1;
    for (let rr = from; rr !== r; rr += step) {
        const kk = idx(s, rr);
        const o = sim.owner[kk];
        if (o === COVER + seat) return 0;
        if (o !== seat) reach *= aliveOf(kk, alive, base);
    }
    return reach;
}

/** 蓋掉 k 的成本（越低越好） */
export function coverCost(sim: Sim, seat: number, k: number, p: PolicyParams, alive: Float64Array | null, base: number): number {
    const reach = reachOf(sim, seat, k, alive, base);
    if (reach === 0) return 0;
    const s = suitOf(k);
    const r = rankOf(k);
    let cost = (r + p.coverTempo) * reach;
    const alpha = p.alpha / Math.max(1, sim.n - 1);
    const step = r < 7 ? -1 : 1;
    let rch = reach;
    for (let rr = r + step; rr >= 1 && rr <= 13; rr += step) {
        const kk = idx(s, rr);
        const o = sim.owner[kk];
        if (o === COVER + seat) break;
        if (o === seat) cost += rr * rch;
        else {
            const pa = aliveOf(kk, alive, base);
            cost -= alpha * rr * rch * pa;
            rch *= pa;
        }
    }
    return cost;
}

/** 拚全蓋：一張都沒出過、已經蓋了不少張（這時手上一定沒有 7） */
function goingAllCover(sim: Sim, seat: number, p: PolicyParams): boolean {
    const dealt = sim.hand[seat] + sim.covers[seat] + sim.plays[seat];
    return sim.plays[seat] === 0 && sim.covers[seat] >= Math.ceil(p.allCoverFrac * dealt);
}

/** 拚全蓋時：蓋掉「最可能變成可以出」的牌（連同擋在它後面的自己的牌） */
function stuckRisk(sim: Sim, seat: number, k: number, alive: Float64Array | null, base: number): number {
    const s = suitOf(k);
    const r = rankOf(k);
    const reach = reachOf(sim, seat, k, alive, base);
    let risk = reach;
    const step = r < 7 ? -1 : 1;
    for (let rr = r + step; rr >= 1 && rr <= 13 && reach > 0; rr += step) {
        const kk = idx(s, rr);
        if (sim.owner[kk] === seat) risk += reachOf(sim, seat, kk, alive, base);
    }
    return risk;
}

/** 沒有牌可以出時，挑一張蓋（首蓋限制開啟時跳過 A、K） */
export function chooseCover(sim: Sim, seat: number, p: PolicyParams, alive: Float64Array | null, base: number): number {
    const allCover = goingAllCover(sim, seat, p);
    let best = -1;
    let bestCost = Infinity;
    for (let k = 0; k < 52; k++) {
        if (sim.owner[k] !== seat || !coverAllowed(sim, seat, k)) continue;
        const cost = allCover ? -stuckRisk(sim, seat, k, alive, base) : coverCost(sim, seat, k, p, alive, base);
        if (cost < bestCost - 1e-9) {
            best = k;
            bestCost = cost;
        }
    }
    return best;
}
