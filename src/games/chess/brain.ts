/*
 * 電腦想一步：先查開局庫，再用搜尋。Web Worker 和 Node 測試都呼叫這裡。
 * 棋力分三級：入門會看漏戰術、偶爾送子；普通穩健但不精確；困難用滿時間、不加雜訊。
 * 所有等級都只從合法走法裡挑，不會走出不合法的棋。
 */
import { KING, PAWN, applyMove, legalMoves, parseFen, sameMove, toMove, type Move, type MoveInput, type Position } from './board';
import { searchBest } from './ai';
import { bookMove } from './book';
import { evaluate } from './evaluate';

export interface ChessLevel {
    /** 每步最多想幾毫秒 */
    timeMs: number;
    maxDepth: number;
    /** 根節點每一步加上 0～noise 的亂數（分數單位約是兵 = 100） */
    noise: number;
    /** 偶爾失誤：這一步改用比較大的亂數 */
    blunderChance: number;
    blunderNoise: number;
    /** 和棋對電腦的扣分 */
    contempt: number;
    /** 開局庫用到第幾個半步為止 */
    bookPlies: number;
}

export const CHESS_LEVELS: Record<number, ChessLevel> = {
    1: { timeMs: 300, maxDepth: 2, noise: 150, blunderChance: 0.12, blunderNoise: 450, contempt: 0, bookPlies: 2 },
    2: { timeMs: 1000, maxDepth: 5, noise: 40, blunderChance: 0.03, blunderNoise: 220, contempt: 10, bookPlies: 8 },
    3: { timeMs: 2500, maxDepth: 64, noise: 8, blunderChance: 0, blunderNoise: 0, contempt: 20, bookPlies: 40 },
};

/** 有棋鐘時電腦自己的剩餘時間與每步加秒 */
export interface ClockInfo {
    leftMs: number;
    incMs: number;
}

/** 這一步的思考時間（規格 §8.4）：剩餘時間 ÷ 30 ＋ 加秒 × 0.8，不超過剩餘時間的 1/5，也不超過等級上限 */
export function thinkTime(level: ChessLevel, clock?: ClockInfo): number {
    if (!clock || !(clock.leftMs > 0)) return level.timeMs;
    const budget = Math.min(clock.leftMs / 30 + clock.incMs * 0.8, clock.leftMs / 5);
    return Math.max(20, Math.min(level.timeMs, Math.floor(budget)));
}

/**
 * 從 startFen 依序走完 moves，替輪到的一方想一步。沒有合法走法時回傳 null。
 * moves 可以是 Move 或存進資料庫的 { f, t, p }（伺服器已經驗證過，這裡不再檢查）。
 */
export function think(startFen: string, moves: MoveInput[], level: number, random: () => number = Math.random, clock?: ClockInfo): Move | null {
    const cfg = CHESS_LEVELS[level] ?? CHESS_LEVELS[2];
    const positions: Position[] = [parseFen(startFen)];
    for (const m of moves) positions.push(applyMove(positions[positions.length - 1], toMove(m)));
    const p = positions[positions.length - 1];
    const legal = legalMoves(p);
    if (legal.length === 0) return null;
    if (legal.length === 1) return legal[0];
    if (moves.length < cfg.bookPlies) {
        const book = bookMove(p, random);
        if (book && legal.some(m => sameMove(m, book))) return book;
    }
    // 收官（對方只剩國王和兵、自己大幅領先）時不加雜訊也不失誤：人類初學者也會把王＋后對王將死，
    // 電腦在明顯贏的殘局裡亂走、拖到五十步和棋反而不自然
    const finishing = evaluate(p) >= 500 && onlyPawns(p, p.side ^ 1);
    const blunder = !finishing && cfg.blunderChance > 0 && random() < cfg.blunderChance;
    // 自上次動兵或吃子以來的局面（判斷重複局面用），不含現在這一個
    const history = positions.slice(Math.max(0, positions.length - 1 - p.halfmove), -1).map(q => ({ lo: q.hashLo, hi: q.hashHi }));
    const result = searchBest(p, {
        timeMs: thinkTime(cfg, clock),
        maxDepth: finishing ? Math.max(cfg.maxDepth, 4) : cfg.maxDepth,
        noise: finishing ? 0 : blunder ? cfg.blunderNoise : cfg.noise,
        contempt: cfg.contempt,
        random,
        history,
    });
    return result.move && legal.some(m => sameMove(m, result.move!)) ? result.move : legal[0];
}

/** color 這一方除了國王只剩兵（或什麼都沒有） */
function onlyPawns(p: Position, color: number): boolean {
    for (let sq = 0; sq < 64; sq++) {
        const c = p.board[sq];
        if (c && c >> 3 === color && (c & 7) !== PAWN && (c & 7) !== KING) return false;
    }
    return true;
}

/** 局勢評估（side 那一方的視角，單位約是兵 = 100）：短時間搜尋，比單看子力準 */
export function scoreFor(fen: string, side: number, timeMs = 80): number {
    const p = parseFen(fen);
    const r = searchBest(p, { timeMs, maxDepth: 6, alwaysSearch: true });
    return p.side === side ? r.score : -r.score;
}

/** 玩家提和時電腦接不接受（規格 §8.6）：評估自己落後 1.5 分以上就接受；第 30 回合以後評估在 ±0.2 之內也接受 */
export function botAcceptsDraw(fen: string, side: number): boolean {
    const score = scoreFor(fen, side);
    return score <= -150 || (parseFen(fen).fullmove >= 30 && Math.abs(score) <= 20);
}
