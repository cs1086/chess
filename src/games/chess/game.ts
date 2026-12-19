/*
 * 西洋棋的一盤棋：開局、走棋、勝負與和棋判定、悔棋。純函式，Node 測試也能用。
 * 盤面存開局與目前的 FEN；棋譜存每一步的起點、終點、升變和英文 SAN。
 * 三次重複要看整盤棋，所以判定時從開局把棋譜重走一遍（規則都在 ./board.ts）。
 */
import type { BoardState, EndReason, Seat, Series } from '../common/types';
import { advanceTurn, baseState, finish, isFlagged, normalizeBase, pushEvent, timeout } from '../common/envelope';
import { asNumber, asRecord } from '../../utils/firebaseValue';
import {
    BISHOP, KNIGHT, PAWN, QUEEN, ROOK, START_FEN, applyMove, canMate, capturedPiece, colorOf, gameEnd, inCheck, isLegal, parseFen,
    replayGame, toFen, typeOf, type ChessEndReason, type Move, type Position
} from './board';
import { resultText, toSan } from './notation';

export interface ChessPos {
    /** 開局的盤面（悔棋、重複局面都從這裡重算） */
    start: string;
    fen: string;
}

export interface ChessMove {
    f: number;
    t: number;
    /** 升變的兵種 */
    p?: number;
    /** 英文 SAN，例如 Nf3、exd5、O-O、e8=Q# */
    s: string;
    /** 吃掉的棋子代碼（吃過路兵也算） */
    x?: number;
}

export type ChessState = BoardState<ChessPos, ChessMove>;

export interface ChessClock {
    label: string;
    mainMs: number;
    incMs: number;
}

/** 開房時可以選的時間：每方的基本時間＋每走一步加的秒數（費雪制），分類依 Lichess 的算法 */
export const CH_CLOCKS: Record<string, ChessClock> = {
    '1+0': { label: '子彈棋 1+0：每方 1 分鐘', mainMs: 60_000, incMs: 0 },
    '2+1': { label: '子彈棋 2+1：每方 2 分鐘，每步加 1 秒', mainMs: 2 * 60_000, incMs: 1_000 },
    '3+0': { label: '閃電棋 3+0：每方 3 分鐘', mainMs: 3 * 60_000, incMs: 0 },
    '3+2': { label: '閃電棋 3+2：每方 3 分鐘，每步加 2 秒', mainMs: 3 * 60_000, incMs: 2_000 },
    '5+0': { label: '閃電棋 5+0：每方 5 分鐘', mainMs: 5 * 60_000, incMs: 0 },
    '5+3': { label: '閃電棋 5+3：每方 5 分鐘，每步加 3 秒', mainMs: 5 * 60_000, incMs: 3_000 },
    '10+0': { label: '快棋 10+0：每方 10 分鐘', mainMs: 10 * 60_000, incMs: 0 },
    '10+5': { label: '快棋 10+5：每方 10 分鐘，每步加 5 秒', mainMs: 10 * 60_000, incMs: 5_000 },
    '15+10': { label: '快棋 15+10：每方 15 分鐘，每步加 10 秒', mainMs: 15 * 60_000, incMs: 10_000 },
    '30+0': { label: '慢棋 30+0：每方 30 分鐘', mainMs: 30 * 60_000, incMs: 0 },
    '30+20': { label: '慢棋 30+20：每方 30 分鐘，每步加 20 秒', mainMs: 30 * 60_000, incMs: 20_000 },
    none: { label: '不計時', mainMs: 0, incMs: 0 },
};
export const CH_DEFAULT_CLOCK = '10+0';

export function createChess(seats: Seat[], options: Record<string, string>, now: number, series?: Series): ChessState {
    const clock = CH_CLOCKS[options.clock] ?? CH_CLOCKS[CH_DEFAULT_CLOCK];
    return baseState<ChessPos, ChessMove>({
        kind: 'chess',
        seats,
        options,
        clock: { mainMs: clock.mainMs, byoMs: 0, incMs: clock.incMs },
        pos: { start: START_FEN, fen: START_FEN },
        now,
        series,
        botLevel: Number(options.level) || 2,
    });
}

export function normalizeChess(raw: unknown): ChessState {
    return normalizeBase<ChessPos, ChessMove>(
        raw,
        r => {
            const p = asRecord(r);
            return { start: typeof p.start === 'string' ? p.start : START_FEN, fen: typeof p.fen === 'string' ? p.fen : START_FEN };
        },
        r => {
            const m = asRecord(r);
            const promo = asNumber(m.p, 0);
            const captured = asNumber(m.x, 0);
            return {
                f: asNumber(m.f, 0),
                t: asNumber(m.t, 0),
                ...(promo ? { p: promo } : {}),
                s: typeof m.s === 'string' ? m.s : '',
                ...(captured ? { x: captured } : {}),
            };
        }
    );
}

/** 從開局重走一遍：每一步之後的局面（第 0 個是開局）；棋譜壞掉時只回傳目前的局面 */
export function chessPositions(s: ChessState): Position[] {
    try {
        return replayGame(s.pos.start, s.history);
    } catch {
        return [parseFen(s.pos.fen)];
    }
}

export const chessPosition = (s: ChessState): Position => parseFen(s.pos.fen);

/** 超時、認輸、斷線時：side 這一方還有沒有可能將死對方（沒有就改判和棋，FIDE 5.1.2、6.9） */
export const canStillWinChess = (s: ChessState, side: number) => canMate(chessPosition(s), side);

const REASON: Record<ChessEndReason, EndReason> = {
    checkmate: 'checkmate',
    stalemate: 'stalemate',
    insufficient: 'insufficient',
    threefold: 'repetition',
    fivefold: 'repetition',
    fifty: 'move_limit',
    seventyfive: 'move_limit',
};

/**
 * 走一步棋。不合法回傳 null；超時了（含寬限）就判超時。
 * 走完依序檢查：將死 → 逼和 → 死局 → 三次重複 → 五十步（→ 五次重複 → 七十五步，後備）。
 */
export function playChess(s: ChessState, side: number, move: Move, now: number): ChessState | null {
    if (s.status !== 'playing' || s.turn !== side) return null;
    if (isFlagged(s, now)) return timeout(s, now, canStillWinChess);
    const positions = chessPositions(s);
    const p = positions[positions.length - 1];
    if (p.side !== side || !isLegal(p, move)) return null;
    const captured = capturedPiece(p, move);
    const record: ChessMove = {
        f: move.from,
        t: move.to,
        ...(move.promo ? { p: move.promo } : {}),
        s: toSan(p, move),
        ...(captured ? { x: captured } : {}),
    };
    const next = applyMove(p, move);
    const check = inCheck(next);
    const end = gameEnd([...positions, next]);
    let ns: ChessState = advanceTurn({ ...s, pos: { ...s.pos, fen: toFen(next) }, history: [...s.history, record] }, now);
    // 這一步讓對局結束：不加秒（Lichess 的作法）
    if (end && s.clock.incMs > 0) ns = { ...ns, left: ns.left.map((v, i) => (i === side ? Math.max(0, v - s.clock.incMs) : v)) };
    ns = pushEvent(ns, {
        type: 'move',
        side,
        capture: !!captured,
        check,
        ...(end?.reason === 'checkmate' ? { call: '將死' } : check ? { call: '將軍' } : {}),
    });
    if (!end) return ns;
    const winner = end.reason === 'checkmate' ? side : null;
    return finish(ns, winner, REASON[end.reason], now, resultText(end.reason, side));
}

/** 悔棋：從開局重走到 plies 步之前 */
export function undoChess(s: ChessState, plies: number): ChessState | null {
    if (plies <= 0 || plies > s.history.length) return null;
    const keep = s.history.slice(0, s.history.length - plies);
    let positions: Position[];
    try {
        positions = replayGame(s.pos.start, keep);
    } catch {
        return null;
    }
    const p = positions[positions.length - 1];
    return { ...s, pos: { ...s.pos, fen: toFen(p) }, history: keep, ply: Math.max(0, s.ply - plies), turn: p.side };
}

/** 各方失去的棋子（依被吃的順序） */
export function capturedPieces(s: ChessState): number[][] {
    const lost: number[][] = [[], []];
    for (const m of s.history) if (m.x) lost[colorOf(m.x)].push(m.x);
    return lost;
}

const VALUE = [0, 1, 3, 3, 5, 9, 0];

/** 依子力大小排序（后、車、象、馬、兵），側欄顯示用 */
export function sortPieces(codes: number[]): number[] {
    const order = [0, 5, 3, 2, 1, 0, 6];
    return [...codes].sort((a, b) => order[typeOf(a)] - order[typeOf(b)]);
}

/** 盤上子力差（白方減黑方，兵 1、馬象 3、車 5、后 9） */
export function materialBalance(p: Position): number {
    let sum = 0;
    for (const c of p.board) if (c) sum += (colorOf(c) === 0 ? 1 : -1) * VALUE[typeOf(c)];
    return sum;
}

export const PROMOTION_TYPES = [QUEEN, ROOK, BISHOP, KNIGHT];
export const isPawn = (code: number) => typeOf(code) === PAWN;

export const END_TEXT: Partial<Record<EndReason, string>> = {
    checkmate: '將死',
    stalemate: '逼和',
    resign: '認輸',
    timeout: '超時',
    abandon: '對手離線',
    agreed: '雙方同意和棋',
    repetition: '重複局面',
    move_limit: '五十步規則',
    insufficient: '子力不足',
};
