import { cardFromId, cardId, cardIndex, mulberry32, SUITS, type Rng } from './cards';
import { DEFAULT_PARAMS, baseAlive, chooseCover, choosePlay, coverCost, type PolicyParams } from './policy';
import {
    COVER, UNKNOWN, advanceSim, copySim, coverAllowed, coverInto, legalInto, newSim, playInto, rankOf, simDeltas, slotsInto, suitOf,
    type Sim, type SimRules
} from './sim';
import type { SevensAction, SevensGameState } from './types';

/*
 * 電腦玩家（規格 §8）。只用「這個座位看得到的資訊」做決定：
 * botViewOf 先把牌局整理成視角（自己的手牌與蓋牌、桌面、各家張數、公開的出牌紀錄），
 * 之後所有的決定都只拿這份視角，所以不可能偷看別人的手牌或蓋牌（規格 §7.8、§8.5）。
 *
 * - 簡單：隨機出一張合法牌；蓋牌蓋點數最小的。
 * - 標準：policy.ts 的評分，加上從公開紀錄推理出的「哪些牌一定不在某家手上」（§8.4）。
 * - 困難：資訊集抽樣（§8.5）。依推理的限制隨機補齊對手的手牌和蓋牌，每種候選動作都用「標準」
 *   策略模擬到局末，選平均得分最好的動作。同一個視角永遠得到同一個決定（亂數種子由視角算出）。
 */

export interface SevensBotView {
    seat: number;
    n: number;
    starter: number;
    rules: SimRules;
    /** 自己的手牌、蓋牌（牌的編號 0～51） */
    hand: number[];
    covered: number[];
    /** 各座位的手牌張數、蓋牌張數（公開） */
    handCounts: number[];
    coverCounts: number[];
    /** 公開的出牌紀錄；card = −1 表示蓋牌 */
    log: { seat: number; card: number }[];
}

/** 這個座位看得到的資訊；不在這一局、這一局已經結束時回傳 null */
export function botViewOf(state: SevensGameState, playerId: string): SevensBotView | null {
    const seat = state.players.findIndex(p => p.id === playerId);
    if (seat < 0 || state.gameStatus !== 'playing') return null;
    const me = state.players[seat];
    const o = state.options;
    return {
        seat,
        n: state.players.length,
        starter: state.starter,
        rules: { chop: o.chop, noAK: o.noAceKingFirstCover, settle: o.settle, doubling: o.doubling, over40: o.over40, base: o.base },
        hand: me.hand.map(cardIndex),
        covered: me.covered.map(cardIndex),
        handCounts: state.players.map(p => p.hand.length),
        coverCounts: state.players.map(p => p.covered.length),
        log: state.log.map(m => {
            const card = m.card ? cardFromId(m.card) : null;
            return { seat: m.seat, card: card ? cardIndex(card) : -1 };
        }),
    };
}

/** 由視角建出模擬牌局：別人的牌一律是 UNKNOWN */
export function simFromView(view: SevensBotView): Sim {
    const sim = newSim(view.n, view.rules);
    sim.owner.fill(UNKNOWN);
    sim.starter = view.starter;
    for (const m of view.log) {
        if (m.card >= 0) playInto(sim, m.seat, m.card);
        else sim.lastSeven[m.seat] = 0;
    }
    for (let i = 0; i < view.n; i++) {
        sim.hand[i] = view.handCounts[i];
        sim.covers[i] = view.coverCounts[i];
        sim.coverPts[i] = 0;
    }
    for (const k of view.hand) sim.owner[k] = view.seat;
    for (const k of view.covered) {
        sim.owner[k] = COVER + view.seat;
        sim.coverPts[view.seat] += rankOf(k);
    }
    sim.turn = view.seat;
    return sim;
}

// ---------- 推理（§8.4） ----------

export interface Knowledge {
    /** 依座位：1 表示這張牌現在一定不在他手上（他蓋牌時這張接得上） */
    handExcl: Uint8Array[];
    /** 依座位、依蓋牌先後：1 表示那一張蓋牌一定不是這張 */
    coverExcl: Uint8Array[][];
}

/**
 * 某家在某個時刻蓋牌，代表他當時沒有任何接得上的牌，也沒有 7；
 * 手牌只會變少，所以這些牌之後也不會在他手上，他「之後」蓋的牌也不會是這些。
 * 扣著 7 不出是合法的，所以不能從「沒出 7」推論沒有 7。
 */
export function inferKnowledge(view: SevensBotView): Knowledge {
    const handExcl = Array.from({ length: view.n }, () => new Uint8Array(52));
    const coverExcl: Uint8Array[][] = Array.from({ length: view.n }, () => []);
    const table = newSim(view.n, view.rules);
    table.owner.fill(UNKNOWN);
    const slots = new Int8Array(8);
    for (const m of view.log) {
        if (m.card >= 0) {
            playInto(table, m.seat, m.card);
            continue;
        }
        const c = slotsInto(table, slots);
        for (let i = 0; i < c; i++) handExcl[m.seat][slots[i]] = 1;
        coverExcl[m.seat].push(handExcl[m.seat].slice());
    }
    return { handExcl, coverExcl };
}

/** 標準難度用的估計：每張不知道的牌還在某人手上（沒被蓋掉）的機率 */
export function aliveEstimate(view: SevensBotView, sim: Sim, know: Knowledge): Float64Array {
    const alive = new Float64Array(52);
    for (let k = 0; k < 52; k++) {
        if (sim.owner[k] !== UNKNOWN) continue;
        let hands = 0;
        let covers = 0;
        for (let j = 0; j < view.n; j++) {
            if (j === view.seat) continue;
            if (!know.handExcl[j][k]) hands += view.handCounts[j];
            for (const ex of know.coverExcl[j]) if (!ex[k]) covers++;
        }
        alive[k] = hands + covers > 0 ? hands / (hands + covers) : 0;
    }
    return alive;
}

// ---------- 抽樣：依限制隨機補齊別人的手牌和蓋牌 ----------

interface Group {
    seat: number;
    cover: boolean;
    cap: number;
    excl: Uint8Array;
}

interface Sampler {
    unknown: number[];
    groups: Group[];
    /** 每張不知道的牌可以放進哪些組 */
    allowed: number[][];
}

function buildSampler(view: SevensBotView, sim: Sim, know: Knowledge): Sampler {
    const groups: Group[] = [];
    for (let j = 0; j < view.n; j++) {
        if (j === view.seat) continue;
        if (view.handCounts[j] > 0) groups.push({ seat: j, cover: false, cap: view.handCounts[j], excl: know.handExcl[j] });
        for (const ex of know.coverExcl[j]) groups.push({ seat: j, cover: true, cap: 1, excl: ex });
    }
    const unknown: number[] = [];
    for (let k = 0; k < 52; k++) if (sim.owner[k] === UNKNOWN) unknown.push(k);
    const allowed = unknown.map(k => groups.map((g, gi) => (g.excl[k] ? -1 : gi)).filter(gi => gi >= 0));
    return { unknown, groups, allowed };
}

/** 隨機的貪婪分配：限制最多的牌先放，依剩餘容量加權挑組；失敗回傳 null */
function greedyAssign(sp: Sampler, rng: Rng): Int16Array | null {
    const caps = sp.groups.map(g => g.cap);
    const order = sp.unknown.map((_, i) => i).sort((a, b) => sp.allowed[a].length - sp.allowed[b].length || 0);
    // 同樣受限的牌之間打亂順序
    for (let i = 0; i < order.length; ) {
        let j = i;
        while (j < order.length && sp.allowed[order[j]].length === sp.allowed[order[i]].length) j++;
        for (let a = j - 1; a > i; a--) {
            const b = i + Math.floor(rng() * (a - i + 1));
            [order[a], order[b]] = [order[b], order[a]];
        }
        i = j;
    }
    const out = new Int16Array(sp.unknown.length);
    for (const u of order) {
        let total = 0;
        for (const g of sp.allowed[u]) total += caps[g];
        if (total === 0) return null;
        let x = rng() * total;
        let pick = sp.allowed[u][sp.allowed[u].length - 1];
        for (const g of sp.allowed[u]) {
            if (caps[g] === 0) continue;
            x -= caps[g];
            if (x < 0) {
                pick = g;
                break;
            }
        }
        if (caps[pick] === 0) pick = sp.allowed[u].find(g => caps[g] > 0) as number;
        caps[pick]--;
        out[u] = pick;
    }
    return out;
}

/** 貪婪分配一直失敗時的備案：二分圖匹配（一定找得到，因為真實的牌局就滿足所有限制） */
function matchAssign(sp: Sampler, rng: Rng): Int16Array | null {
    const slotGroup: number[] = [];
    sp.groups.forEach((g, gi) => { for (let c = 0; c < g.cap; c++) slotGroup.push(gi); });
    const slotOwner = new Int16Array(slotGroup.length).fill(-1);
    const cardSlots = sp.allowed.map(gs => {
        const list: number[] = [];
        slotGroup.forEach((g, si) => { if (gs.includes(g)) list.push(si); });
        for (let a = list.length - 1; a > 0; a--) {
            const b = Math.floor(rng() * (a + 1));
            [list[a], list[b]] = [list[b], list[a]];
        }
        return list;
    });
    const tryCard = (u: number, seen: Uint8Array): boolean => {
        for (const si of cardSlots[u]) {
            if (seen[si]) continue;
            seen[si] = 1;
            if (slotOwner[si] < 0 || tryCard(slotOwner[si], seen)) {
                slotOwner[si] = u;
                return true;
            }
        }
        return false;
    };
    for (let u = 0; u < sp.unknown.length; u++) {
        if (!tryCard(u, new Uint8Array(slotGroup.length))) return null;
    }
    const out = new Int16Array(sp.unknown.length);
    slotOwner.forEach((u, si) => { if (u >= 0) out[u] = slotGroup[si]; });
    return out;
}

/** 抽一組可能的真實牌局，寫進 world；找不到時回傳 false */
function sampleWorld(sp: Sampler, base: Sim, rng: Rng, world: Sim): boolean {
    let assign: Int16Array | null = null;
    for (let t = 0; t < 12 && !assign; t++) assign = greedyAssign(sp, rng);
    if (!assign) assign = matchAssign(sp, rng);
    if (!assign) return false;
    copySim(world, base);
    sp.unknown.forEach((k, u) => {
        const g = sp.groups[assign[u]];
        if (g.cover) {
            world.owner[k] = COVER + g.seat;
            world.coverPts[g.seat] += rankOf(k);
        } else world.owner[k] = g.seat;
    });
    return true;
}

// ---------- 模擬到局末 ----------

const rolloutLegal = new Int8Array(8);

/** 大家都用「標準」策略（不推理）把這一局打完 */
export function rollout(sim: Sim, params: PolicyParams): void {
    let guard = 0;
    while (sim.turn >= 0 && guard++ < 200) {
        const seat = sim.turn;
        const m = legalInto(sim, seat, rolloutLegal);
        if (m > 0) {
            const k = m === 1 ? rolloutLegal[0] : choosePlay(sim, seat, rolloutLegal, m, params, null, baseAlive(sim, seat));
            playInto(sim, seat, k);
        } else {
            coverInto(sim, seat, chooseCover(sim, seat, params, null, baseAlive(sim, seat)));
        }
        advanceSim(sim, seat);
    }
}

function applySimAction(sim: Sim, seat: number, a: SimAction): void {
    if (a.play) playInto(sim, seat, a.k);
    else coverInto(sim, seat, a.k);
    advanceSim(sim, seat);
}

interface SimAction {
    play: boolean;
    k: number;
}

// ---------- 決定 ----------

export interface BotOptions {
    /** 1 簡單、2 標準、3 困難（預設 2） */
    level?: number;
    /** 困難：每種候選動作最多模擬幾組牌局 */
    samples?: number;
    /** 困難：一次決定最多模擬幾局（候選越多，每種的組數越少） */
    budget?: number;
    rng?: Rng;
    params?: PolicyParams;
}

/** 由視角算出的亂數種子：同一個視角永遠得到同一個決定 */
export function viewSeed(view: SevensBotView): number {
    let h = 2166136261;
    const mix = (x: number) => {
        h ^= x + 7;
        h = Math.imul(h, 16777619);
    };
    mix(view.seat);
    mix(view.n);
    mix(view.starter);
    view.hand.forEach(mix);
    mix(99);
    view.covered.forEach(mix);
    view.handCounts.forEach(mix);
    view.coverCounts.forEach(mix);
    for (const m of view.log) {
        mix(m.seat);
        mix(m.card);
    }
    return h >>> 0;
}

const toAction = (a: SimAction): SevensAction => {
    const s = SUITS[suitOf(a.k)];
    return { type: a.play ? 'play' : 'cover', cardId: cardId(s, rankOf(a.k)) };
};

/** 某張自己的手牌是否已經確定接不上（花色封閉，或中間有自己蓋的牌） */
function surelyDead(sim: Sim, seat: number, k: number): boolean {
    const s = suitOf(k);
    const r = rankOf(k);
    if (sim.closed[s]) return true;
    if (r === 7) return false;
    const from = r < 7 ? (sim.lo[s] ? sim.lo[s] - 1 : 6) : sim.hi[s] ? sim.hi[s] + 1 : 8;
    const step = r < 7 ? -1 : 1;
    for (let rr = from; rr !== r; rr += step) if (sim.owner[s * 13 + rr - 1] === COVER + seat) return true;
    return false;
}

/** 電腦（或託管、逾時代打）要做的動作 */
export function chooseBotAction(view: SevensBotView, opts: BotOptions = {}): SevensAction | null {
    const level = opts.level ?? 2;
    const params = opts.params ?? DEFAULT_PARAMS;
    const sim = simFromView(view);
    const me = view.seat;
    if (view.hand.length === 0) return null;
    const legalBuf = new Int8Array(8);
    const m = legalInto(sim, me, legalBuf);
    const legal = Array.from(legalBuf.slice(0, m));
    const covers = m > 0 ? [] : view.hand.filter(k => coverAllowed(sim, me, k));
    if (m === 1) return toAction({ play: true, k: legal[0] });
    if (m === 0 && covers.length === 1) return toAction({ play: false, k: covers[0] });
    const rng = opts.rng ?? mulberry32(viewSeed(view));

    if (level <= 1) {
        if (m > 0) return toAction({ play: true, k: legal[Math.floor(rng() * m)] });
        // 蓋點數最小的；同點 ♣ < ♦ < ♥ < ♠
        const smallest = [...covers].sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b))[0];
        return toAction({ play: false, k: smallest });
    }

    const know = inferKnowledge(view);
    const alive = aliveEstimate(view, sim, know);
    const base = baseAlive(sim, me);
    if (level === 2) {
        if (m > 0) return toAction({ play: true, k: choosePlay(sim, me, legalBuf, m, params, alive, base) });
        return toAction({ play: false, k: chooseCover(sim, me, params, alive, base) });
    }

    // 困難：候選動作（出牌是全部合法牌；蓋牌先用標準評分挑出最好的幾張，確定的死牌只留一張代表）
    let cands: SimAction[];
    if (m > 0) cands = legal.map(k => ({ play: true, k }));
    else {
        const ranked = covers
            .map(k => ({ k, cost: coverCost(sim, me, k, params, alive, base), dead: surelyDead(sim, me, k) }))
            .sort((a, b) => a.cost - b.cost || a.k - b.k);
        const firstChoice = chooseCover(sim, me, params, alive, base);
        const picked: number[] = [firstChoice];
        let deadTaken = surelyDead(sim, me, firstChoice);
        for (const c of ranked) {
            if (picked.length >= 5) break;
            if (picked.includes(c.k) || (c.dead && deadTaken)) continue;
            if (c.dead) deadTaken = true;
            picked.push(c.k);
        }
        cands = picked.map(k => ({ play: false, k }));
    }
    if (cands.length === 1) return toAction(cands[0]);

    const budget = opts.budget ?? 900;
    const samples = Math.max(8, Math.min(opts.samples ?? 200, Math.floor(budget / cands.length)));
    const sp = buildSampler(view, sim, know);
    const world = newSim(view.n, view.rules);
    const scratch = newSim(view.n, view.rules);
    const sums = new Float64Array(cands.length);
    let done = 0;
    for (let i = 0; i < samples; i++) {
        if (!sampleWorld(sp, sim, rng, world)) continue;
        done++;
        for (let c = 0; c < cands.length; c++) {
            copySim(scratch, world);
            applySimAction(scratch, me, cands[c]);
            rollout(scratch, params);
            sums[c] += simDeltas(scratch)[me];
        }
    }
    if (done === 0) return chooseBotAction(view, { ...opts, level: 2 });
    let best = 0;
    for (let c = 1; c < cands.length; c++) if (sums[c] > sums[best] + 1e-9) best = c;
    return toAction(cands[best]);
}
