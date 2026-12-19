import type { ShowHandCard, ShowHandGameState, ShowHandMove, ShowHandPlayer } from './types';
import { cardCode, createDeck, hashSeed, seededRng, type Rng } from './cards';
import { analyzeFive, analyzeUp, evalContext, type EvalContext } from './hands';
import { legalActions, type ShowHandLegal } from './betting';
import { isLive, seatOf, stackOf } from './table';
import { viewFor } from './view';

/*
 * 電腦玩家（規格 §9）。
 * - 資訊邊界：只用 viewFor 給它的資料（自己的底牌、所有看得到的明牌、下注紀錄、籌碼、規則），
 *   房間選「翻面收走」時，依難度有一定機率記得棄牌者的明牌。亂數種子也只由公開資訊決定。
 * - 牌力：蒙地卡羅模擬（第四輪對手只剩底牌未知時直接窮舉）；對手底牌依他這一手的動作加權（普通以上），
 *   整場常常下注的人加權打折。第三輪起另外精算「被壓死」（對手最差的結果都比我最好的大）和「穩贏」。
 * - 決定：勝率對底池賠率；多人彩池、對手牌面明顯較強時收緊；前兩輪考慮後面的上限會升到梭哈額
 *   （對手可能一路下注，等於現在就決定要不要跟到底）。
 *   強牌加注（第一、二輪下到上限一半左右誘敵，第三、四輪半池到一池，穩贏多半直接梭哈，對手積極時偶爾慢打），
 *   籌碼最少時（自己就是全桌上限）中等牌就梭哈；只在第三、四輪、自己明牌看起來比對手強時詐唬，
 *   對手越常跟注越少詐唬。
 * - 難度：簡單不推論對手、常跟注、幾乎不詐唬；普通約 12% 詐唬；困難詐唬較多、依對手整場的下注與跟注比例
 *   調整（對常跟注的人做更薄的價值下注），局數制最後兩手依名次調整。
 *   個性（謹慎、平穩、進攻）由座位 id 決定，門檻另外加上 ±5% 的擾動。
 */

export interface BotProfile {
    /** 1 簡單、2 普通、3 困難 */
    level: number;
    /** -1 謹慎、0 平穩、1 進攻 */
    style: number;
}

export const BOT_STYLE_NAME: Record<number, string> = { [-1]: '謹慎', 0: '平穩', 1: '進攻' };

export function botProfile(state: ShowHandGameState, playerId: string): BotProfile {
    const level = Math.min(3, Math.max(1, state.rules.botLevel || 2));
    const p = state.players[seatOf(state, playerId)];
    // 真人離開後由電腦接手：用平穩的個性
    const style = p && p.botControl ? 0 : (hashSeed('style', playerId) % 3) - 1;
    return { level, style };
}

const SAMPLES = [0, 150, 350, 700];
/** 「翻面收走」時記得棄牌者明牌的機率 */
const MEMORY = [0, 0.4, 0.7, 0.95];
/** 窮舉的上限：組合數超過就改用模擬 */
const EXACT_LIMIT = 6000;

interface Opponent {
    player: ShowHandPlayer;
    up: number[];
    weight: (hole: number) => number;
}

interface Estimate {
    /** 贏得彩池的機率 */
    win: number;
    /** 被壓死：不論後面怎麼發，都有對手比我大 */
    dead: boolean;
    /** 穩贏：不論後面怎麼發，我都最大 */
    lock: boolean;
}

/** 對手這一手主動下注、加注或梭哈過 */
function wasAggressive(state: ShowHandGameState, playerId: string): boolean {
    return state.log.some(e => e.player === playerId && !e.forced && (e.action === 'bet' || e.action === 'raise' || e.action === 'showhand'));
}

/** 這位玩家整場主動下注、加注、梭哈的比例（公開資訊；先驗約 25%） */
function aggressionRate(p: ShowHandPlayer): number {
    return (p.aggr + 0.5) / (p.acts + 2);
}

/** 這位玩家面對下注時不棄牌的比例（公開資訊；先驗約 67%） */
function continueRate(p: ShowHandPlayer): number {
    return 1 - (p.foldedToBet + 1) / (p.faced + 3);
}

/**
 * 對手底牌的權重（§9.2）：主動下注的人，能與明牌成對或是 A、K 的底牌權重較高；只過牌、跟注的人反過來。
 * 整場常常下注的人（亂下注、動不動梭哈），他下注不代表牌好：依他主動下注的比例把加權打折。
 */
function holeWeight(state: ShowHandGameState, p: ShowHandPlayer, level: number): (hole: number) => number {
    if (level <= 1) return () => 1;
    const acts = state.log.filter(e => e.player === p.id && !e.forced);
    const aggressive = wasAggressive(state, p.id);
    const passive = !aggressive && acts.some(e => e.action === 'check' || e.action === 'call');
    const upRanks = new Set(p.up.map(c => c.rank));
    // 困難更相信統計：主動下注比例到 40% 就完全不加權（普通是 50%）
    const [top, span] = level >= 3 ? [0.4, 0.25] : [0.5, 0.3];
    const trust = Math.min(1, Math.max(0, (top - aggressionRate(p)) / span));
    const boost = (x: number) => 1 + (x - 1) * trust;
    const pairBoost = boost(level >= 3 ? 3 : 2.5);
    const highBoost = boost(2);
    return hole => {
        const r = hole >> 2;
        if (aggressive) return upRanks.has(r) ? pairBoost : r >= 13 ? highBoost : 1;
        if (passive) return upRanks.has(r) || r === 14 ? 0.7 : 1;
        return 1;
    };
}

/** known 加上 need 張（從 pool 挑）所有可能的五張中，最小和最大的 key */
function keyRange(known: number[], pool: number[], ctx: EvalContext): [number, number] {
    const need = 5 - known.length;
    let lo = Infinity;
    let hi = -Infinity;
    const hand = [...known];
    const visit = (start: number) => {
        if (hand.length === 5) {
            const key = analyzeFive(hand, ctx).key;
            if (key < lo) lo = key;
            if (key > hi) hi = key;
            return;
        }
        for (let i = start; i < pool.length; i++) {
            hand.push(pool[i]);
            visit(i + 1);
            hand.pop();
        }
    };
    if (need <= pool.length) visit(0);
    return [lo, hi];
}

/** 第四輪：只剩對手底牌未知，窮舉所有組合 */
function exactShowdown(mine: number[], opps: Opponent[], pool: number[], ctx: EvalContext): number {
    const myKey = analyzeFive(mine, ctx).key;
    const keys = opps.map(o => pool.map(h => analyzeFive([h, ...o.up], ctx).key));
    const weights = opps.map(o => pool.map(h => o.weight(h)));
    const used = pool.map(() => false);
    let winW = 0;
    let sumW = 0;
    const visit = (j: number, w: number, alive: boolean) => {
        if (j === opps.length) {
            sumW += w;
            if (alive) winW += w;
            return;
        }
        for (let i = 0; i < pool.length; i++) {
            if (used[i]) continue;
            used[i] = true;
            visit(j + 1, w * weights[j][i], alive && keys[j][i] < myKey);
            used[i] = false;
        }
    };
    visit(0, 1, true);
    return sumW > 0 ? winW / sumW : 0;
}

/** 估計自己的勝率（只用看得到的牌） */
function estimate(view: ShowHandGameState, seat: number, remembered: number[], level: number, rng: Rng): Estimate {
    const ctx = evalContext(view.rules);
    const me = view.players[seat];
    const mine = [...(me.hole ? [me.hole] : []), ...me.up].map(cardCode);
    const opps: Opponent[] = view.players
        .filter((p, i) => i !== seat && isLive(p))
        .map(p => ({ player: p, up: p.up.map(cardCode), weight: holeWeight(view, p, level) }));
    const known = new Set<number>([...mine, ...remembered]);
    for (const p of view.players) for (const c of p.up) known.add(cardCode(c));
    const pool = createDeck(view.rules.deckSize).map(cardCode).filter(c => !known.has(c));
    const myNeed = 5 - mine.length;
    const needs = opps.map(o => 5 - o.up.length);
    const total = myNeed + needs.reduce((a, b) => a + b, 0);
    if (opps.length === 0 || total > pool.length) return { win: 1, dead: false, lock: opps.length === 0 };

    let dead = false;
    let lock = false;
    if (view.street >= 3) {
        const [myMin, myMax] = keyRange(mine, pool, ctx);
        const ranges = opps.map(o => keyRange(o.up, pool, ctx));
        dead = ranges.some(([lo]) => lo > myMax);
        lock = ranges.every(([, hi]) => myMin > hi);
    }
    if (dead) return { win: 0, dead, lock: false };
    if (lock) return { win: 1, dead: false, lock };

    // 第四輪：對手只剩底牌，組合不多就窮舉
    if (myNeed === 0 && needs.every(x => x === 1)) {
        let combos = 1;
        for (let j = 0; j < opps.length; j++) combos *= pool.length - j;
        if (combos <= EXACT_LIMIT) return { win: exactShowdown(mine, opps, pool, ctx), dead, lock };
    }

    const samples = SAMPLES[level] ?? SAMPLES[2];
    const draw = [...pool];
    const myHand = [...mine];
    let winW = 0;
    let sumW = 0;
    for (let s = 0; s < samples; s++) {
        for (let k = 0; k < total; k++) {
            const j = k + Math.floor(rng() * (draw.length - k));
            const t = draw[k];
            draw[k] = draw[j];
            draw[j] = t;
        }
        let idx = 0;
        myHand.length = mine.length;
        while (myHand.length < 5) myHand.push(draw[idx++]);
        const myKey = analyzeFive(myHand, ctx).key;
        let w = 1;
        let win = true;
        for (let j = 0; j < opps.length; j++) {
            const o = opps[j];
            const hole = draw[idx];
            const hand = [...o.up, ...draw.slice(idx, idx + needs[j])];
            idx += needs[j];
            w *= o.weight(hole);
            if (win && analyzeFive(hand, ctx).key > myKey) win = false;
        }
        sumW += w;
        if (win) winW += w;
    }
    return { win: sumW > 0 ? winW / sumW : 0, dead, lock };
}

/** 局數制最後兩手：領先時收緊（正數），落後時放寬（負數） */
function matchPressure(view: ShowHandGameState, seat: number): number {
    if (view.rules.mode !== 'hands' || view.rules.totalHands - view.handNo > 1) return 0;
    const totals = view.players.map(p => p.chips + (p.inHand ? p.ante + p.bet : 0));
    const mine = totals[seat];
    const above = totals.filter(t => t > mine).length;
    if (above === 0) return 0.05;
    const below = totals.filter((t, i) => i !== seat && !view.players[i].out && t < mine).length;
    return below === 0 ? -0.06 : 0;
}

/** 自己的明牌看起來比每位對手都強（詐唬的前提，§9.4） */
function boardLooksStronger(view: ShowHandGameState, seat: number, ctx: EvalContext): boolean {
    const me = view.players[seat];
    const mine = analyzeUp(me.up.map(cardCode), ctx);
    if (mine.category === 'high' && !me.up.some(c => c.rank >= 13)) return false;
    return view.players.every((p, i) => i === seat || !isLive(p) || analyzeUp(p.up.map(cardCode), ctx).key < mine.key);
}

/** 四張同花或四張連號（第三輪的半詐唬） */
function hasDraw(cards: ShowHandCard[]): boolean {
    if (cards.length !== 4) return false;
    if (cards.every(c => c.suit === cards[0].suit)) return true;
    const ranks = [...new Set(cards.map(c => c.rank))];
    return ranks.length === 4 && Math.max(...ranks) - Math.min(...ranks) <= 4;
}

/** 下注、加注的目標金額調整成合法金額 */
function snapTo(range: { min: number; max: number }, current: number, unit: number, want: number): number {
    if (want >= range.max) return range.max;
    if (want <= range.min) return range.min;
    const v = current + Math.round((want - current) / unit) * unit;
    return Math.min(range.max, Math.max(range.min, v));
}

type Size = 'small' | 'medium' | 'strong' | 'max';

function aggressiveMove(L: ShowHandLegal, size: Size, street: number, rng: Rng): ShowHandMove | null {
    const range = L.bet ?? L.raise;
    if (!range) return L.showHand ? { type: 'showhand' } : null;
    const B = L.current;
    const U = L.unit;
    let want: number;
    if (size === 'max') want = range.max;
    else if (size === 'small') want = B + U;
    else if (street <= 2) {
        // 第一、二輪：中等牌 1～3U；強牌下到上限的一半左右
        want = size === 'strong' ? B + Math.max(U, (range.max - B) / 2) : B + U * (1 + Math.floor(rng() * 3));
    } else {
        // 第三、四輪：半池到一池
        want = B + L.pot * (size === 'strong' ? 0.6 + rng() * 0.4 : 0.4 + rng() * 0.2);
    }
    const to = snapTo(range, B, U, want);
    if (L.showHand && to >= L.showHand.to) return { type: 'showhand' };
    return { type: L.bet ? 'bet' : 'raise', to };
}

/** 依看得到的資料決定動作（view 必須是 viewFor 給這位電腦的資料） */
export function decideMove(view: ShowHandGameState, playerId: string, remembered: ShowHandCard[] = []): ShowHandMove {
    const seat = seatOf(view, playerId);
    const L = legalActions(view, playerId);
    if (seat < 0 || !L.canAct) return { type: 'fold' };
    const passive: ShowHandMove = L.check ? { type: 'check' } : { type: 'fold' };
    const me = view.players[seat];
    const { level, style } = botProfile(view, playerId);
    const rng = seededRng(hashSeed(view.seed, view.handNo, view.street, view.log.length, playerId));
    const est = estimate(view, seat, remembered.map(cardCode), level, rng);
    const ctx = evalContext(view.rules);
    const opps = view.players.filter((p, i) => i !== seat && isLive(p));
    const nOpp = Math.max(1, opps.length);
    const street = view.street;
    const eq = est.win;
    const noise = (rng() - 0.5) * 0.1;
    // 場次策略（困難）：局數制最後兩手依名次調整
    const pressure = level >= 3 ? matchPressure(view, seat) : 0;
    const oppAggressive = opps.some(o => wasAggressive(view, o.id));
    // 全梭制下自己籌碼最少：自己的籌碼就是全桌的上限
    const shortStack = view.rules.cap === 'full' && opps.every(o => stackOf(o) >= stackOf(me));
    const stronger = boardLooksStronger(view, seat, ctx);
    let bluffRate = [0, 0.04, 0.12, 0.3][level] * (style > 0 ? 1.4 : style < 0 ? 0.6 : 1);
    // 對手不棄牌的比例（取最會跟的那位）：常跟注的人少詐唬、多做價值下注；常棄牌的人多詐唬（§9.4）
    const sticky = opps.length ? Math.max(...opps.map(continueRate)) : 0.67;
    if (level >= 2) bluffRate *= Math.min(2, Math.max(0.2, 0.5 + 1.5 * (1 - sticky)));
    if (pressure > 0) bluffRate *= 0.5;
    const thin = level >= 3 ? 0.35 * (sticky - 0.55) : 0;
    const showHand: ShowHandMove | null = L.showHand ? { type: 'showhand' } : null;
    const go = (size: Size): ShowHandMove => aggressiveMove(L, size, street, rng) ?? (L.call ? { type: 'call' } : passive);

    if (est.dead) return passive;

    if (L.toCall === 0) {
        if (est.lock) {
            if (oppAggressive && L.check && rng() < 0.4) return { type: 'check' }; // 慢打，讓對手自己下
            if (street >= 3 && showHand && rng() < 0.75) return showHand;
            return go(street >= 3 ? 'strong' : 'max');
        }
        const valueLine = 1 / (nOpp + 1) + 0.22 - 0.05 * style + pressure + noise - thin;
        if (eq >= valueLine && (L.bet || L.raise || showHand)) {
            if (street >= 3 && showHand && (eq >= 0.85 || (shortStack && eq >= 0.55)) && rng() < 0.7) return showHand;
            return go(eq >= valueLine + 0.2 ? 'strong' : 'medium');
        }
        if (street >= 3 && stronger && (L.bet || showHand) && rng() < bluffRate) {
            if (street === 4 && level >= 3 && showHand && rng() < 0.3) return showHand;
            return go('strong');
        }
        if (street === 3 && L.bet && me.hole && hasDraw([me.hole, ...me.up]) && rng() < 0.25 + 0.15 * style) return go('medium');
        if (L.mustBet) return eq >= 0.12 / nOpp ? go('small') : { type: 'fold' };
        return passive;
    }

    // 面對下注
    const cost = L.call ? L.call.cost : L.toCall;
    const aggressors = new Set(view.log.filter(e => e.street === street && (e.action === 'bet' || e.action === 'raise' || e.action === 'showhand')).map(e => e.player));
    aggressors.delete(playerId);
    let potOdds = cost / (L.pot + cost);
    if (street <= 2 && !L.locked && level >= 2) {
        // 前兩輪跟注，後面的上限會升到梭哈額：對手會一路下注的話，等於現在就決定要不要跟到梭哈。
        // k 是對手一路下注的可能（困難用他整場主動下注的比例；普通用固定的估計）
        const X = L.handCap;
        const mine = Math.max(cost, Math.min(X, stackOf(me)) - me.bet);
        const theirs = opps.reduce((sum, o) => sum + Math.max(0, Math.min(X, stackOf(o)) - o.bet), 0);
        const full = mine / (L.pot + mine + theirs);
        const wild = Math.max(0, ...view.players.filter(p => aggressors.has(p.id)).map(aggressionRate));
        const k = level >= 3 ? Math.min(0.9, wild) : 0.25;
        potOdds = (1 - k) * potOdds + k * Math.max(potOdds, full);
    }
    let need = potOdds + 0.03 * (nOpp - 1) - 0.04 * style + pressure + noise;
    if (level === 1) need -= 0.06;
    if (aggressors.size >= 2) need += 0.06;
    if (street <= 2 && !L.locked) {
        // 後面還有牌：牌弱但有機會變好可以放寬；對手牌面明顯較強時要收緊（後面要面對梭哈）
        const myUp = analyzeUp(me.up.map(cardCode), ctx);
        const scary = opps.some(o => analyzeUp(o.up.map(cardCode), ctx).category !== 'high' && myUp.category === 'high');
        need += scary ? 0.03 : -0.05;
    }
    if (est.lock) {
        if (showHand) return showHand;
        if (L.raise) return go('max');
        return L.call ? { type: 'call' } : passive;
    }
    if (eq < need) {
        if (level >= 3 && street >= 3 && stronger && (L.raise || showHand) && rng() < bluffRate * 0.4) return go('strong');
        return passive;
    }
    const raiseLine = Math.max(need + 0.25, 1 / (nOpp + 1) + 0.33) - 0.04 * style + pressure;
    if (eq >= raiseLine && (L.raise || showHand)) {
        if (street >= 3 && showHand && (eq >= 0.8 || shortStack)) return showHand;
        if (L.raise) return go(street >= 3 ? 'strong' : 'medium');
    }
    return L.call ? { type: 'call' } : passive;
}

/** 「翻面收走」時記得的棄牌者明牌：依難度有一定機率記得每一張（由公開資訊決定，重算也一樣） */
function rememberedCards(state: ShowHandGameState, playerId: string, level: number): ShowHandCard[] {
    if (state.rules.foldedCards !== 'hide') return [];
    const out: ShowHandCard[] = [];
    for (const p of state.players) {
        if (p.id === playerId || !p.inHand || !p.folded) continue;
        for (const c of p.up) {
            if (hashSeed(state.seed, state.handNo, playerId, c.id) / 4294967296 < MEMORY[level]) out.push(c);
        }
    }
    return out;
}

/** 電腦這一步要做什麼（下注階段）；只看 viewFor 給它的資料 */
export function chooseBotMove(state: ShowHandGameState, playerId: string): ShowHandMove {
    const level = botProfile(state, playerId).level;
    return decideMove(viewFor(state, playerId), playerId, rememberedCards(state, playerId, level));
}

/** 自選明牌：亮小的、藏大的（大底牌是隱藏的力量）；困難電腦偶爾反過來，避免被摸清 */
export function chooseBotUpCard(state: ShowHandGameState, playerId: string): string {
    const p = state.players[seatOf(state, playerId)];
    if (!p || p.pending.length !== 2) return '';
    const ctx = evalContext(state.rules);
    const [a, b] = p.pending;
    const low = analyzeUp([cardCode(a)], ctx).key < analyzeUp([cardCode(b)], ctx).key ? a : b;
    const high = low === a ? b : a;
    const rng = seededRng(hashSeed(state.seed, state.handNo, 'choose', playerId));
    return botProfile(state, playerId).level >= 3 && rng() < 0.25 ? high.id : low.id;
}

/**
 * 電腦的思考時間（§9.6）：1～4 秒，由公開資訊決定（重算也一樣）。
 * 只能過牌或棄牌、自選明牌這種明顯的決定較快；第三輪以後、面對大注時較慢。
 */
export function botDelayMs(state: ShowHandGameState, playerId: string): number {
    const r = hashSeed(state.seed, state.handNo, state.street, state.log.length, playerId, 'delay') / 4294967296;
    if (state.phase === 'choose') return 1000 + Math.round(r * 1000);
    const L = legalActions(state, playerId);
    if (!L.canAct) return 1000;
    if (!L.bet && !L.raise && !L.showHand && !L.call) return 1000 + Math.round(r * 500);
    const hard = state.street >= 3 || (!!L.call && L.call.cost * 2 >= L.pot);
    return hard ? 2000 + Math.round(r * 2000) : 1200 + Math.round(r * 1300);
}
