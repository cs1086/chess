/*
 * 陸軍棋電腦（不偷看）：唯一的輸入是該方的視角（ArmyView），推理見 knowledge.ts，評估見 world.ts。
 *
 * - 入門：隨機合法著法，偏好攻擊與往前走；看得到的軍旗一定去奪；不做推理。
 * - 普通：從信念表抽出 K 個「可能的真實盤面」，每一步在每個盤面走完後評估（一層期望值），取平均。
 * - 困難：抽更多盤面，每個盤面再加上對方的回應（兩層），取平均。
 *
 * 對方的模型：在每個抽到的盤面裡，對方的子是確定的，但對方一樣看不到我方的子。
 * 用同一套推理，從「對方的視角」（公開戰報＋對方在這個盤面的佈陣）算出對方對我方每枚子的猜測，
 * 對方只會發動「他自己覺得划算」的攻擊（例如不會拿炸彈去換一枚看起來普通的子），戰鬥結果則照真實的身份算。
 * 我方「下一步能吃什麼」、對方軍旗在哪，一律用推理的機率，不會因為抽到的盤面而「知道」對方的子。
 */
import { HQ, KIND, rankFor } from './board';
import { genMoves, hasLegalMove, moveFrom, moveTo, type Move } from './moves';
import {
    ALL_TYPES, BOMB, BOTH, CAPTURE, CAPTURE_BOMB, COMPANY, CORPS, ENGINEER, FLAG, MARSHAL, PIECES_PER_SIDE, QUIET_LIMIT, UNKNOWN, WIN,
    battle, codeOf, sideOf, typeOf,
} from './pieces';
import { buildKnowledge, marginals, sampleWeights, sampleWorlds, single, type Knowledge } from './knowledge';
import { pickWeighted } from './rng';
import { VALUE, WIN_SCORE, World, makeShared, materialEdge, opponentTable } from './world';
import type { ArmyView } from './view';

const N = PIECES_PER_SIDE;

export interface LevelConfig {
    /** 抽幾個可能的盤面來搜尋 */
    worlds: number;
    /** 推理機率用幾個樣本（含搜尋用的盤面） */
    samples: number;
    /** 搜尋深度：1 只看自己這一步，2 再看對方的回應 */
    depth: number;
    /** 根節點每一步加上的亂數幅度 */
    noise: number;
    /** 計算量上限（評估過的盤面數）；超過就不再多抽盤面 */
    nodes: number;
}

export const ARMY_LEVELS: Record<number, LevelConfig> = {
    2: { worlds: 24, samples: 96, depth: 1, noise: 4, nodes: 60_000 },
    3: { worlds: 80, samples: 160, depth: 2, noise: 1, nodes: 400_000 },
};
/** 至少要搜這麼多個盤面才可以因為計算量上限提早停 */
const MIN_WORLDS = 12;

/** 安全網：一步最多想這麼久（正常遠低於這個時間；超過就用已經算完的盤面） */
const HARD_LIMIT_MS = 2200;

// ---------- 搜尋 ----------

/** 走完我方這一步之後的分數（depth 1：直接評估；depth 2：對方從他覺得合理的回應裡選對我最不利的） */
function scoreMove(w: World, m: number, depth: number, replies: number[]): number {
    const sh = w.sh;
    const r = w.make(moveFrom(m), moveTo(m));
    let score: number;
    if (r === CAPTURE || r === CAPTURE_BOMB) score = w.captureScore(sh.me);
    else if (w.mobile[sh.en] <= 4 && !hasLegalMove(w.b, sh.en)) score = hasLegalMove(w.b, sh.me) ? WIN_SCORE : 0;
    else if (w.quiet >= QUIET_LIMIT) score = 0;
    else if (depth <= 1) score = w.evaluate(false);
    else {
        replies.length = 0;
        genMoves(w.b, sh.en, sh.rail, replies);
        let best = Infinity;
        let fallback = Infinity;
        for (let i = 0; i < replies.length; i++) {
            const rf = moveFrom(replies[i]);
            const rt = moveTo(replies[i]);
            let considered = !w.b[rt] || w.oppWouldAttack(rf, rt);
            const rr = w.make(rf, rt);
            // 直接結束對局的回應（奪旗、讓我方無棋可走），不管對方覺得划不划算都算他會走
            let s = NaN;
            if (rr === CAPTURE || rr === CAPTURE_BOMB) s = w.captureScore(sh.en);
            else if (w.mobile[sh.me] <= 4 && !hasLegalMove(w.b, sh.me)) s = hasLegalMove(w.b, sh.en) ? -WIN_SCORE : 0;
            if (!Number.isNaN(s)) considered = true;
            else if (considered || best === Infinity) s = w.quiet >= QUIET_LIMIT ? 0 : w.evaluate(true);
            w.unmake();
            if (considered) {
                if (s < best) best = s;
                if (best <= -WIN_SCORE) break;
            } else if (s < fallback) fallback = s;
        }
        // 對方一步都不能走：對方無棋可走判負（雙方都不能走是和）；只剩他覺得不划算的攻擊時，他還是得走一步
        if (best === Infinity) score = replies.length ? fallback : hasLegalMove(w.b, sh.me) ? WIN_SCORE : 0;
        else score = best;
    }
    w.unmake();
    return score;
}

/** 根節點的額外分數：避免來回走、無碰子太久時鼓勵碰子、用小子試探、大子不碰可能是炸彈的子 */
function rootBonus(kn: Knowledge, prob: Float64Array, m: number, edge: number): number {
    const from = moveFrom(m);
    const to = moveTo(m);
    let bonus = 0;
    const recent = kn.myRecent;
    const last = recent[recent.length - 1];
    if (last && last[0] === to && last[1] === from) bonus -= 6;
    for (const [f, t] of recent) if (f === from && t === to) bonus -= 2;
    const target = kn.board[to];
    if (target && sideOf(target) === kn.enemy) {
        const k = kn.ids[to] % N;
        const type = typeOf(kn.board[from]);
        if (kn.quiet >= 25 && edge > -30) bonus += (kn.quiet - 25) * 0.5 * (edge > 15 ? 1.6 : 1);
        let kinds = 0;
        for (const t of ALL_TYPES) if (prob[k * 13 + t] > 0.02) kinds++;
        if ((type <= COMPANY || type === ENGINEER) && kinds >= 3) bonus += 3;
        if (type === MARSHAL || type === CORPS) bonus -= prob[k * 13 + BOMB] * VALUE[type] * 1.5;
    }
    return bonus;
}

/** 入門：隨機合法著法（偏好攻擊、往前走；看得到勝負的攻擊照勝負加權） */
function chooseRandom(view: ArmyView, kn: Knowledge, moves: number[], random: () => number): number {
    const me = kn.me;
    const weights = moves.map(m => {
        const from = moveFrom(m);
        const to = moveTo(m);
        const att = typeOf(kn.board[from]);
        const target = kn.board[to];
        if (target) {
            const t = typeOf(target);
            if (t === FLAG || to === view.flagAt[1 - me]) return 1000;
            if (t !== UNKNOWN) {
                const r = battle(att, t, kn.rules.mine === 'both');
                return r === WIN ? 6 : r === BOTH ? 1 : 0.2;
            }
            return att === MARSHAL || att === CORPS ? 1.5 : 3;
        }
        if (KIND[to] === HQ) return 0.2;
        const dr = rankFor(to, me) - rankFor(from, me);
        return dr > 0 ? 2 : dr < 0 ? 0.7 : 1;
    });
    const i = pickWeighted(weights, random);
    return moves[i < 0 ? 0 : i];
}

export interface ThinkStats {
    worlds: number;
    nodes: number;
    moves: number;
    ms: number;
    /** 每一步的總分（除錯、測試用）：[起點, 終點, 分數] */
    scores?: [number, number, number][];
}

/**
 * 想一步：只用 view（該方的視角）。沒有棋可走、不是輪到自己、對局已結束都回傳 null。
 * 同一個視角、同一個亂數產生器狀態一定得到同一步（時間安全網沒有觸發的情況下）。
 */
export function chooseMove(view: ArmyView, level: number, random: () => number, stats?: ThinkStats): Move | null {
    const started = Date.now();
    if (view.end || (view.viewer !== 0 && view.viewer !== 1) || view.turn !== view.viewer || !view.setups[view.viewer]) return null;
    const kn = buildKnowledge(view);
    const moves = genMoves(kn.board, kn.me, kn.rules.rail);
    if (!moves.length) return null;
    const pack = (m: number): Move => ({ from: moveFrom(m), to: moveTo(m) });
    // 看得到的軍旗：能奪就奪（所有等級）；「司令先亡奪旗作和」而我方司令已陣亡時，奪旗只算和局，交給搜尋決定
    let myMarshal = false;
    let enemyMarshal = false;
    for (let p = 0; p < 60; p++) if (kn.board[p] === codeOf(kn.me, MARSHAL)) myMarshal = true;
    for (let k = 0; k < N; k++) if (kn.at[k] >= 0 && kn.mask[k] & (1 << MARSHAL)) enemyMarshal = true;
    const onlyDraw = kn.rules.marshalDraw && !myMarshal && enemyMarshal;
    for (const m of moves) {
        const to = moveTo(m);
        const c = kn.board[to];
        if (!onlyDraw && c && sideOf(c) === kn.enemy && (typeOf(c) === FLAG || to === view.flagAt[kn.enemy])) return pack(m);
    }
    if (level <= 1) return pack(chooseRandom(view, kn, moves, random));
    if (moves.length === 1) return pack(moves[0]);

    const cfg = ARMY_LEVELS[level] ?? ARMY_LEVELS[3];
    // 敵子身份全部確定（明棋、殘局）時每個盤面都一樣，搜一個就夠
    const allKnown = kn.mask.every(m => single(m) !== 0);
    const samples = sampleWorlds(kn, allKnown ? 1 : Math.max(cfg.samples, cfg.worlds), random, sampleWeights(kn));
    const prob = marginals(samples);
    const edge = materialEdge(kn, prob);
    const sh = makeShared(kn, prob, view, edge);
    const totals = new Float64Array(moves.length);
    const replies: number[] = [];
    let used = 0;
    let nodes = 0;
    for (let i = 0; i < cfg.worlds && i < samples.length; i++) {
        const w = new World(kn, samples[i], sh, opponentTable(view, kn, samples[i]));
        for (let j = 0; j < moves.length; j++) totals[j] += scoreMove(w, moves[j], cfg.depth, replies);
        used++;
        nodes += w.nodes;
        // 計算量上限（決定性）：局面很複雜時少抽幾個盤面；時間安全網只在機器非常慢時才會用到
        if ((used >= MIN_WORLDS && nodes > cfg.nodes) || Date.now() - started > HARD_LIMIT_MS) break;
    }
    let best = 0;
    let bestScore = -Infinity;
    const scores: [number, number, number][] = [];
    for (let j = 0; j < moves.length; j++) {
        const s = totals[j] / Math.max(1, used) + rootBonus(kn, prob, moves[j], edge) + (cfg.noise ? (random() - 0.5) * 2 * cfg.noise : 0);
        if (stats) scores.push([moveFrom(moves[j]), moveTo(moves[j]), s]);
        if (s > bestScore) {
            bestScore = s;
            best = j;
        }
    }
    if (stats) {
        stats.worlds = used;
        stats.nodes = nodes;
        stats.moves = moves.length;
        stats.ms = Date.now() - started;
        stats.scores = scores;
    }
    return pack(moves[best]);
}

/** 電腦要不要接受和棋：依推理估計的子力明顯落後就接受；下了很久、局面平穩也接受 */
export function acceptsDraw(view: ArmyView, random: () => number): boolean {
    if (view.end || (view.viewer !== 0 && view.viewer !== 1) || !view.setups[view.viewer]) return false;
    const kn = buildKnowledge(view);
    const prob = marginals(sampleWorlds(kn, 60, random));
    const edge = materialEdge(kn, prob);
    return edge <= -40 || (kn.ply >= 240 && Math.abs(edge) < 15);
}
