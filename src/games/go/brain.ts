/*
 * 圍棋電腦想一步：Web Worker 和 Node 測試都呼叫這裡（純函式，輸入都是資料）。
 *
 *   1. 從著手列表重播局面（全局同形的歷史也一併得到），用規則列出所有合法點，去掉自己的真眼。
 *   2. 大棋盤開局：空角先佔星位、小目等。
 *   3. 蒙地卡羅樹搜尋（ai.ts），再用基本戰術補強（tactics.ts：該提的叫吃、該逃的棋）。
 *   4. 終局（規格 §8.3）：最佳著手已經沒有用（下在確定的地域裡）時，或對手虛手後「現在結束」會贏
 *      （或已經沒有希望）時，先提掉自己地域裡的對方死子、再收公氣，都沒有了才虛手。
 *      對手虛手但現在結束會輸、而且還有實際的戰鬥時照樣下。
 *   5. 最後再用規則確認一次合法（絕不下不合法的棋）。
 */
import { search, type SearchResult } from './ai';
import { FastBoard, F_PASS } from './engine';
import { unconditionalLife } from './benson';
import { koPoint, legalPoints, play, replay, type GoPosition } from './position';
import { BLACK, PASS, chainAt, chainsOf, neighbors, other, type Stone } from './rules';
import { DEAD_THRESHOLD, estimateDead } from './estimate';
import { floatingDead } from './floating';
import { areaOwners, scoreArea } from './scoring';
import { urgentMoves } from './tactics';

export type GoRules = 'chinese';

export interface GoThinkRequest {
    size: number;
    /** 0 分先、1 讓先、2–9 讓 N 子 */
    handicap: number;
    /** 開局到現在的著手（點；PASS 是虛手） */
    moves: number[];
    /** 數子階段有爭議、恢復對局時的著手數（GoPosition.resumes；沒有可省略） */
    resumes?: number[];
    /** 總貼目（rules.komiTotal） */
    komi: number;
    /** 計分規則：目前只有數子法 */
    rules?: GoRules;
    /** 1 入門、2 普通、3 困難 */
    level: number;
    /** 電腦前幾手連續勝率低於 3% 的次數（控制器記住；認輸判斷用，規格 §8.3） */
    lowStreak?: number;
    /** 測試用：覆寫思考時間（毫秒） */
    timeMs?: number;
}

export interface GoThinkResult {
    /** 落子點；PASS 是虛手 */
    move: number;
    /** 建議認輸（連續 5 手勝率都低於 3%；入門不認輸） */
    resign: boolean;
    /** 電腦估計自己的勝率 */
    winrate: number;
    playouts: number;
    ms: number;
    /** 這一手是怎麼決定的（除錯用） */
    source: 'only' | 'book' | 'search' | 'tactic' | 'cleanup' | 'pass';
}

export interface GoLevel {
    timeMs: number;
    /** 各盤面的模擬次數上限 */
    playouts: Record<number, number>;
    /** 從前幾名裡依模擬次數隨機挑（1 = 一定選最好的） */
    pickTop: number;
}

export const GO_LEVELS: Record<number, GoLevel> = {
    1: { timeMs: 500, playouts: { 9: 600, 13: 600, 19: 500 }, pickTop: 4 },
    2: { timeMs: 1500, playouts: { 9: 1e9, 13: 1e9, 19: 1e9 }, pickTop: 1 },
    3: { timeMs: 3000, playouts: { 9: 1e9, 13: 1e9, 19: 1e9 }, pickTop: 1 },
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** 大棋盤開局：還有完全空的角就佔角（星位、小目、三三） */
function openingMove(pos: GoPosition, legal: Set<number>, random: () => number): number | null {
    const n = pos.size;
    if (n < 13) return null;
    let stones = 0;
    for (let p = 0; p < n * n; p++) if (pos.board[p] !== '.') stones++;
    if (stones >= (n === 19 ? 8 : 4)) return null;
    const box = n === 19 ? 7 : 5;
    const shapes: [number, number, number][] =
        n === 19 ? [[3, 3, 5], [2, 3, 3], [3, 2, 3], [2, 2, 1], [2, 4, 1], [4, 2, 1]] : [[3, 3, 4], [2, 3, 2], [3, 2, 2], [2, 2, 1]];
    const corners: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];
    const free = corners.filter(([fx, fy]) => {
        for (let y = 0; y < box; y++) {
            for (let x = 0; x < box; x++) {
                const px = fx ? n - 1 - x : x;
                const py = fy ? n - 1 - y : y;
                if (pos.board[py * n + px] !== '.') return false;
            }
        }
        return true;
    });
    if (!free.length) return null;
    const [fx, fy] = free[Math.floor(random() * free.length)];
    const total = shapes.reduce((s, sh) => s + sh[2], 0);
    let r = random() * total;
    for (const [x, y, w] of shapes) {
        r -= w;
        if (r > 0) continue;
        const p = (fy ? n - 1 - y : y) * n + (fx ? n - 1 - x : x);
        return legal.has(p) ? p : null;
    }
    return null;
}

/**
 * 目前判斷的死子：浮在對方地域裡的棋（floating.ts；搜尋歸屬平均仍偏向自己 ≥ 0.5 的除外），
 * 加上搜尋歸屬平均屬於對方且 ≥ 0.7 的棋串。
 */
function deadStones(pos: GoPosition, own: Float32Array): number[] {
    const floating = new Set(floatingDead(pos.board, pos.size));
    const out: number[] = [];
    for (const chain of chainsOf(pos.board, pos.size)) {
        const sign = chain.color === BLACK ? 1 : -1;
        let avg = 0;
        for (const s of chain.stones) avg += own[s] * sign;
        avg /= chain.stones.length;
        if (avg <= -DEAD_THRESHOLD || (floating.has(chain.stones[0]) && avg < 0.5)) out.push(...chain.stones);
    }
    return out;
}

/** 這一手和攻殺有關（提子、打吃、救子、補強只剩兩口氣的棋）：不算「沒用的棋」；自叫吃不算 */
function tactical(fb: FastBoard, idx: number, color: number): boolean {
    if (fb.selfAtari(idx, color) > 0) return false;
    for (let k = 0; k < 4; k++) {
        const q = idx + fb.dirs[k];
        const c = fb.color[q];
        if ((c === 1 || c === 2) && fb.libertyCount(fb.head[q], 3) <= 2) return true;
    }
    return false;
}

/**
 * c 下在 p 緊對方死子 target 的氣安不安全（避免收尾時在對殺裡自己緊氣）：
 *   - 下完那塊棋只剩一口氣（含撲進對方的兩點小眼）：除了剛撲進去的單子，旁邊的己方棋串都要有兩口氣以上，
 *     對方提掉那顆子也救不了，下一手就能提。
 *   - 否則旁邊的己方每一串（無條件活棋除外）都要比那塊棋多氣，對方先下也追不上（也就不會自叫吃）。
 */
function raceSafe(pos: GoPosition, p: number, color: Stone, target: number, alive: Uint8Array): boolean {
    const r = play(pos, p, color);
    if (!r.ok) return false;
    const n = pos.size;
    const board = r.pos.board;
    const d = chainAt(board, n, target);
    if (!d || d.color === color) return true;
    const atari = d.liberties.length === 1;
    const own = color === BLACK ? 'b' : 'w';
    const seen = new Set<number>();
    for (const s of d.stones) {
        for (const q of neighbors(n, s)) {
            if (board[q] !== own || seen.has(q)) continue;
            const a = chainAt(board, n, q);
            if (!a) continue;
            for (const t of a.stones) seen.add(t);
            if (a.stones.some(t => alive[t])) continue;
            if (atari) {
                if (a.stones.length === 1 && a.stones[0] === p) continue;
                if (a.liberties.length < 2) return false;
            } else if (a.liberties.length <= d.liberties.length) return false;
        }
    }
    return true;
}

/**
 * 收尾（規格 §8.3 第 2、3 點）；沒有可做的就回傳 null（可以虛手了）：
 *   1. 自己地域裡的對方死子：叫吃中的直接提，否則緊一口對殺安全的氣（必要時撲進對方的小眼）。
 *      數子法在自己空裡提子不損目，這樣「依盤面現況計分」也不會比移除死子差。
 *   2. 公氣（拿掉雙方死子後兩方都碰到的空點，含還沒封閉的邊界）：下完有兩口氣以上、而且接上自己的棋
 *      （或有三口氣以上）的點，優先選搜尋較看好、碰到對方子的。雙活的公氣誰下誰被吃，不會被選到。
 */
function cleanupMove(pos: GoPosition, fb: FastBoard, color: Stone, res: SearchResult, legal: Set<number>, dead: readonly number[]): number | null {
    const n = pos.size;
    const deadSet = new Set(dead);
    const toIdx = fb.geo.toIdx;
    const alive = unconditionalLife(pos.board, n);
    let bestCapture: number | null = null;
    let bestLibs = Infinity;
    for (const chain of chainsOf(pos.board, n)) {
        if (chain.color === color || !deadSet.has(chain.stones[0])) continue;
        if (chain.liberties.length === 1 && legal.has(chain.liberties[0])) return chain.liberties[0];
        if (chain.liberties.length >= bestLibs) continue;
        const fill = chain.liberties.find(p => legal.has(p) && raceSafe(pos, p, color, chain.stones[0], alive));
        if (fill !== undefined) {
            bestLibs = chain.liberties.length;
            bestCapture = fill;
        }
    }
    if (bestCapture !== null) return bestCapture;
    const visits = new Map(res.children.map(c => [c.move, c.visits]));
    const { owner, cells } = areaOwners(pos.board, n, dead);
    let best: number | null = null;
    let bestScore = -1;
    for (let p = 0; p < n * n; p++) {
        if (pos.board[p] !== '.' || owner[p] !== 0 || !legal.has(p)) continue;
        const libs = fb.libsAfter(toIdx[p], color, 3);
        const joins = neighbors(n, p).some(q => cells[q] === color);
        if (libs < 2 || (libs < 3 && !joins)) continue;
        let score = (visits.get(toIdx[p]) ?? 0) * 4;
        for (const q of neighbors(n, p)) if (cells[q] === other(color)) score++;
        if (score > bestScore) {
            bestScore = score;
            best = p;
        }
    }
    return best;
}

/** 入門程度：從前幾名裡依模擬次數（平方）隨機挑 */
function pickMove(res: SearchResult, top: number, random: () => number): number {
    const list = res.children.filter(c => c.move !== F_PASS).slice(0, top);
    if (top <= 1 || list.length <= 1) return res.children[0].move;
    const best = list[0].visits;
    const pool = list.filter(c => c.visits >= best * 0.25);
    const total = pool.reduce((s, c) => s + c.visits * c.visits, 0);
    let r = random() * total;
    for (const c of pool) {
        r -= c.visits * c.visits;
        if (r <= 0) return c.move;
    }
    return pool[0].move;
}

export function thinkGo(req: GoThinkRequest, random: () => number = Math.random): GoThinkResult {
    const started = now();
    const done = (move: number, source: GoThinkResult['source'], res?: SearchResult, resign = false): GoThinkResult => ({
        move,
        resign,
        winrate: res ? res.winrate : 0.5,
        playouts: res ? res.playouts : 0,
        ms: now() - started,
        source,
    });
    const pos = replay(req.size, req.handicap, req.moves, req.resumes ?? []);
    if (!pos || pos.passes >= 2) return done(PASS, 'pass');
    const n = pos.size;
    const color = pos.next;
    const level = GO_LEVELS[req.level] ?? GO_LEVELS[2];
    const fb = FastBoard.from(n, pos.board, color);
    const toIdx = fb.geo.toIdx;
    const lastMove = pos.moves.length ? pos.moves[pos.moves.length - 1] : PASS;
    const prevMove = pos.moves.length > 1 ? pos.moves[pos.moves.length - 2] : PASS;
    fb.last = lastMove !== PASS && pos.board[lastMove] !== '.' ? toIdx[lastMove] : F_PASS;
    fb.last2 = prevMove !== PASS && pos.board[prevMove] !== '.' ? toIdx[prevMove] : F_PASS;
    const ko = koPoint(pos);
    fb.ko = ko >= 0 ? toIdx[ko] : 0;

    // 合法點（含全局同形），不填自己的真眼
    const legalAll = legalPoints(pos);
    const candidates = legalAll.filter(p => !fb.fillsOwnEye(toIdx[p], color));
    if (!candidates.length) return done(PASS, 'only');
    const legal = new Set(candidates);

    const book = openingMove(pos, legal, random);
    if (book !== null) return done(book, 'book');

    const moveCount = pos.moves.length;
    const oppPassed = pos.passes >= 1;
    // 對手剛虛手：這一手虛手就會進入數子階段，先用數子階段同一套估計算「現在結束」的結果
    const ending = oppPassed ? estimateDead(pos.board, n) : null;
    // 讓子棋：開局時把貼目虛擬加大（每子約 7 目），電腦執白不會自認必敗而亂下、執黑不會鬆懈（規格 §8.6）；
    // 隨手數遞減，下到約 0.4 × 盤面點數手時歸零。勝率、勝負判斷仍用真正的貼目。
    const dynamic = pos.handicap >= 2 ? 7 * pos.handicap * Math.max(0, 1 - moveCount / (0.4 * n * n)) : 0;
    const history = new Set(pos.hashes);
    const res = search({
        board: fb,
        rootMoves: candidates.map(p => toIdx[p]),
        history,
        rootPasses: pos.passes,
        komi: req.komi,
        rewardKomi: req.komi + dynamic,
        timeMs: Math.max(10, (req.timeMs ?? level.timeMs) - (now() - started) - 20),
        maxPlayouts: level.playouts[n] ?? 1e9,
        expandVisits: n >= 19 ? 12 : 8,
        rnd: random,
    });
    if (!res.children.length) return done(PASS, 'pass', res);

    const choice = pickMove(res, level.pickTop, random);
    const point = choice === F_PASS ? PASS : fb.geo.toPoint[choice];
    const margin = color === BLACK ? res.meanScore : -res.meanScore;
    const resign =
        req.level >= 2 &&
        (req.lowStreak ?? 0) >= 4 &&
        res.winrate < 0.03 &&
        moveCount > (n * n) / 4 &&
        margin < -(n * n) / 20 - 5;
    // 基本戰術補強（tactics.ts）：叫吃中、放著會逃走的對方棋要提，自己能逃的棋要逃；
    // 搜尋自己選的是其中一手，或提的子不比它少，就照搜尋
    const urgent = urgentMoves(pos.board, n, color, legal, new Set(floatingDead(pos.board, n)));
    if (urgent.length && !urgent.some(u => u.move === point)) {
        const r = point === PASS ? null : play(pos, point, color);
        const captured = r && r.ok ? r.captured.length : 0;
        if (captured < urgent[0].value) return done(urgent[0].move, 'tactic', res, resign);
    }
    const finish = (dead: readonly number[]) => {
        const clean = cleanupMove(pos, fb, color, res, legal, dead);
        return clean !== null ? done(clean, 'cleanup', res, resign) : done(PASS, 'pass', res, resign);
    };

    if (ending) {
        // 規格 §8.3：對手虛手後，現在結束會贏、或已經沒有希望時，收完單官、提完自己空裡的死子就虛手；
        // 現在結束會輸而且還有實際的戰鬥（攻殺、還沒封閉的邊界）才繼續下。
        const endMargin = scoreArea(pos.board, n, ending.dead, req.komi).margin * (color === BLACK ? 1 : -1);
        const { owner } = areaOwners(pos.board, n, ending.dead);
        const fight = point !== PASS && (tactical(fb, toIdx[point], color) || owner[point] === 0);
        if (endMargin > 0 || res.winrate <= 0.15 || !fight) return finish(ending.dead);
        return done(point, 'search', res, resign);
    }
    // 「沒有能增加期望地的著手」：最佳著手是虛手，或（中盤以後）下在拿掉死子後只屬於一方的確定地域裡、
    // 歸屬明確、又和攻殺無關
    const dead = deadStones(pos, res.ownership);
    if (point === PASS) return finish(dead);
    const { owner } = areaOwners(pos.board, n, dead);
    const settled = moveCount >= (n * n) / 3 && owner[point] !== 0 && Math.abs(res.ownership[point]) >= 0.6;
    if (settled && !tactical(fb, toIdx[point], color)) return finish(dead);
    // 保險：搜尋的著手一定在合法清單裡
    return done(legal.has(point) ? point : candidates[0], 'search', res, resign);
}
