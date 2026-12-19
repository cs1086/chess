/*
 * 數子階段的死活估計（規格 §4.2(1)、§8.4、§8.5）。
 *
 *   1. 靜態判斷（floating.ts）：浮在對方地域裡、做不出兩眼的棋直接當死子。隨機對局很難殺掉對方空裡的孤子，
 *      所以這類最常見的死子用盤面結構判斷比較可靠。
 *   2. 拿掉這些死子後，分別讓黑先、白先各跑 K 次隨機對局，取兩者歸屬的平均（+1 黑、−1 白）：
 *      棋串的平均歸屬屬於對方且 ≥ 0.7 → 也標為死子。Benson 無條件活棋永遠不標死。
 *   3. 有把握的活棋：無條件活棋、平均歸屬 ≥ 0.7，或拿掉死子後有兩眼（大空）而且歸屬不偏向對方。
 *      其中無條件活棋、歸屬 ≥ 0.95、或有兩眼且歸屬 ≥ 0.5 的是「確定活棋」，一般點擊不能標死。
 *   4. 需封閉：拿掉死子後仍是公氣、歸屬偏向一方 ≥ 0.3，又碰到另一方活子或偏向另一方的公氣點的空點。
 * 亂數種子由盤面決定，所以同一個盤面在任何地方算都得到同一份建議（雙方看到的一樣）。
 */
import { unconditionalLife } from './benson';
import { FastBoard } from './engine';
import { floatingDead, secureStones } from './floating';
import { runPlayout } from './playout';
import { BLACK, WHITE, boardToString, chainsOf, neighbors, toCells, type Stone } from './rules';
import { areaOwners, normalizeDead, scoreArea } from './scoring';
import { fnv1a, seededRandom } from './zobrist';

export const DEAD_THRESHOLD = 0.7;
export const SEAL_THRESHOLD = 0.3;
export const SAFE_THRESHOLD = 0.95;

/** 每一方先下各跑幾次（規格建議 9 路約 500、19 路約 1000） */
export const ESTIMATE_PLAYOUTS: Record<number, number> = { 9: 500, 13: 700, 19: 1000 };

export interface DeadEstimate {
    /** 建議的死子（每顆子的點，由小到大） */
    dead: number[];
    /** 有把握的活棋（電腦在數子階段堅持的判斷；死子、活棋以外的是沒把握的棋） */
    alive: number[];
    /** 確定活棋的子：一般點擊不能標死（長按才行） */
    safe: number[];
    /** 需封閉的點（畫面以 ⚠ 標示） */
    seal: number[];
    /** 每點的平均歸屬：+1 黑、−1 白（小數兩位；死子的點算對方的） */
    ownership: number[];
}

/** 平均歸屬（+1 黑、−1 白），長度 size * size */
export function estimateOwnership(board: string, size: number, playouts = ESTIMATE_PLAYOUTS[size] ?? 600): Float64Array {
    const n = size;
    const rnd = seededRandom(fnv1a(board) ^ (n * 0x9e37));
    const sum = new Float64Array(n * n);
    const owner = new Int8Array((n + 2) * (n + 2));
    const work = new FastBoard(n);
    for (const first of [BLACK, WHITE]) {
        const base = FastBoard.from(n, board, first);
        for (let i = 0; i < playouts; i++) {
            work.copyFrom(base);
            runPlayout(work, rnd, null, 3 * n * n);
            work.scoreFast(owner);
            for (let p = 0; p < n * n; p++) sum[p] += owner[work.geo.toIdx[p]];
        }
    }
    for (let p = 0; p < n * n; p++) sum[p] /= 2 * playouts;
    return sum;
}

/** 系統建議的死子、有把握的活棋、確定活棋、需封閉的點（同一個盤面永遠得到同一份結果） */
export function estimateDead(board: string, size: number, playouts?: number): DeadEstimate {
    const n = size;
    const unconditional = unconditionalLife(board, n);
    const floating = floatingDead(board, n).filter(p => !unconditional[p]);
    // 拿掉靜態死子後再跑隨機對局（地域乾淨，估計穩定得多）
    const cells = toCells(board, n);
    for (const p of floating) cells[p] = 0;
    const own = estimateOwnership(boardToString(cells), n, playouts);
    for (const p of floating) own[p] = board[p] === 'b' ? -1 : 1;
    const deadSet = new Set(floating);
    const chains = chainsOf(board, n);
    const avgOf = new Map<number, number>();
    for (const chain of chains) {
        const sign = chain.color === BLACK ? 1 : -1;
        let avg = 0;
        for (const s of chain.stones) avg += own[s] * sign;
        avg /= chain.stones.length;
        avgOf.set(chain.stones[0], avg);
        if (!unconditional[chain.stones[0]] && avg <= -DEAD_THRESHOLD) for (const s of chain.stones) deadSet.add(s);
    }
    const dead = [...deadSet].sort((a, b) => a - b);
    const secure = secureStones(board, n, dead);
    const alive: number[] = [];
    const safe: number[] = [];
    for (const chain of chains) {
        const head = chain.stones[0];
        if (deadSet.has(head)) continue;
        const avg = avgOf.get(head) ?? 0;
        const sure = unconditional[head] === 1;
        if (sure || avg >= DEAD_THRESHOLD || (secure[head] && avg >= 0.2)) alive.push(...chain.stones);
        if (sure || avg >= SAFE_THRESHOLD || (secure[head] && avg >= 0.5)) safe.push(...chain.stones);
    }
    alive.sort((a, b) => a - b);
    safe.sort((a, b) => a - b);
    return { dead, alive, safe, seal: sealPoints(board, n, dead, own), ownership: Array.from(own, v => Math.round(v * 100) / 100) };
}

/**
 * 需封閉的點：拿掉死子後仍是公氣的空點中，歸屬偏向一方 ≥ 0.3（規格 §8.4），
 * 而且碰到另一方的活子、或碰到偏向另一方的公氣點（邊界還開著的地方）。
 * 真正的單官歸屬接近 0，不會被標。
 */
export function sealPoints(board: string, size: number, dead: readonly number[], own: ArrayLike<number>): number[] {
    const n = size;
    const { owner, cells } = areaOwners(board, n, dead);
    const lean = (p: number) => (own[p] >= SEAL_THRESHOLD ? BLACK : own[p] <= -SEAL_THRESHOLD ? WHITE : 0);
    const out: number[] = [];
    for (let p = 0; p < n * n; p++) {
        if (cells[p] !== 0 || owner[p] !== 0) continue;
        const c = lean(p);
        if (!c) continue;
        const enemy = c === BLACK ? WHITE : BLACK;
        if (neighbors(n, p).some(q => cells[q] === enemy || (cells[q] === 0 && owner[q] === 0 && lean(q) === enemy))) out.push(p);
    }
    return out;
}

export type ScoringChoice = 'agree' | 'resume' | 'as_is';

export interface ScoringReview {
    board: string;
    size: number;
    /** 目前的死子標記 */
    dead: readonly number[];
    /** 第幾次進入數子階段（1 起算） */
    k: number;
    /** 總貼目 */
    komi: number;
    /** 電腦執哪一方 */
    color: Stone;
    /** 已經算好的估計（沒有就重算） */
    estimate?: DeadEstimate;
}

/**
 * 電腦在數子階段的選擇（規格 §8.5），以自己的估計為準：
 *   - 電腦有把握的棋串（估計的死子 dead、有把握的活棋 alive）標記都和估計一致 → 同意；
 *     沒把握的棋串尊重玩家的標記。
 *   - 不一致時：第一次數子（k = 1）→ 繼續對局，用實戰提子或做活。
 *   - 第二次以後：「依盤面現況計分」和目前標記，選結果比較接近電腦判斷的那一個（一樣近就同意）。
 *     玩家標錯而對電腦有利時也一樣，電腦不佔這個便宜。
 */
export function botScoringChoice(r: ScoringReview): ScoringChoice {
    const est = r.estimate ?? estimateDead(r.board, r.size);
    const current = new Set(normalizeDead(r.board, r.size, r.dead));
    const estDead = new Set(est.dead);
    const estAlive = new Set(est.alive);
    const preferred: number[] = [];
    let mismatch = false;
    for (const chain of chainsOf(r.board, r.size)) {
        const all = chain.stones.every(s => current.has(s));
        const any = all || chain.stones.some(s => current.has(s));
        let wantDead: boolean;
        if (estDead.has(chain.stones[0])) wantDead = true;
        else if (estAlive.has(chain.stones[0])) wantDead = false;
        else wantDead = all;
        if (wantDead ? !all : any) mismatch = true;
        if (wantDead) preferred.push(...chain.stones);
    }
    if (!mismatch) return 'agree';
    if (r.k <= 1) return 'resume';
    const mine = (dead: Iterable<number>) => {
        const m = scoreArea(r.board, r.size, dead, r.komi).margin;
        return r.color === BLACK ? m : -m;
    };
    const target = mine(preferred);
    return Math.abs(mine([]) - target) < Math.abs(mine(current) - target) ? 'as_is' : 'agree';
}
