/*
 * 象棋的一盤棋：開局、走棋、勝負與和棋判定、悔棋、電腦走棋。純函式，Node 測試也能用。
 * 盤面存成 FEN 字串（Firebase 存起來最省事），棋譜存每一步的起點、終點與中文記譜。
 */
import type { BoardState, ClockConfig, EndReason, Seat, Series } from '../common/types';
import { advanceTurn, baseState, finish, isFlagged, normalizeBase, pushEvent, timeout } from '../common/envelope';
import { asNumber, asRecord } from '../../utils/firebaseValue';
import {
    BLACK, RED, START_FEN, applyMove, attackers, colorOf, inCheck, legalMoves, legalMovesFrom, parseFen, toFen, typeOf, type Move, type Position
} from './board';
import { notate } from './notation';
import { bannedMoves, judgeMove, perpetualLossText, repetitionContext, type RepContext } from './repetition';

export interface XqPos {
    /** 開局的盤面（悔棋、重複局面都從這裡重算） */
    start: string;
    fen: string;
}

export interface XqMove {
    /** 起點、終點格子 */
    f: number;
    t: number;
    /** 中文記譜 */
    n: string;
    /** 吃掉的棋子代碼 */
    x?: number;
    /** 這步將軍 */
    c?: boolean;
}

export type XqState = BoardState<XqPos, XqMove>;

/** 自然限著：連續 50 回合（雙方共 100 著）沒有吃子就判和 */
export const NO_CAPTURE_LIMIT = 100;
/** 自然限著裡，每一方的將軍最多只算 10 著，超過的不算 */
export const CHECK_ALLOWANCE = 10;
/** 全局走滿 400 著（200 回合）判和 */
export const MAX_PLIES = 400;

export interface ClockChoice extends ClockConfig {
    label: string;
}

/**
 * 開房時可以選的時間。局時＋步時＋讀秒：局時還有時每步最多想「步時」；局時用完後每步「讀秒」。
 * 加秒制：每走一步加幾秒，局時用完就超時。
 */
export const XQ_CLOCKS: Record<string, ClockChoice> = {
    '10m30s': { label: '標準：局時 10 分・步時 60 秒・讀秒 30 秒', mainMs: 10 * 60_000, stepMs: 60_000, byoMs: 30_000, incMs: 0 },
    '5m20s': { label: '快棋：局時 5 分・步時 30 秒・讀秒 20 秒', mainMs: 5 * 60_000, stepMs: 30_000, byoMs: 20_000, incMs: 0 },
    '20m60s': { label: '慢棋：局時 20 分・步時 2 分・讀秒 60 秒', mainMs: 20 * 60_000, stepMs: 120_000, byoMs: 60_000, incMs: 0 },
    '10m+5': { label: '加秒：局時 10 分・每步加 5 秒', mainMs: 10 * 60_000, byoMs: 0, incMs: 5_000 },
    '3m+2': { label: '閃電：局時 3 分・每步加 2 秒', mainMs: 3 * 60_000, byoMs: 0, incMs: 2_000 },
    '60s': { label: '每步 60 秒', mainMs: 0, byoMs: 60_000, incMs: 0 },
    none: { label: '不計時', mainMs: 0, byoMs: 0, incMs: 0 },
};
export const XQ_DEFAULT_CLOCK = '10m30s';

export function createXiangqi(seats: Seat[], options: Record<string, string>, now: number, series?: Series): XqState {
    const clock = XQ_CLOCKS[options.clock] ?? XQ_CLOCKS[XQ_DEFAULT_CLOCK];
    return baseState<XqPos, XqMove>({
        kind: 'xiangqi',
        seats,
        options,
        clock: { mainMs: clock.mainMs, byoMs: clock.byoMs, incMs: clock.incMs, ...(clock.stepMs ? { stepMs: clock.stepMs } : {}) },
        pos: { start: START_FEN, fen: START_FEN },
        now,
        series,
        botLevel: Number(options.level) || 2,
    });
}

export function normalizeXiangqi(raw: unknown): XqState {
    return normalizeBase<XqPos, XqMove>(
        raw,
        r => {
            const p = asRecord(r);
            return { start: typeof p.start === 'string' ? p.start : START_FEN, fen: typeof p.fen === 'string' ? p.fen : START_FEN };
        },
        r => {
            const m = asRecord(r);
            return {
                f: asNumber(m.f, 0),
                t: asNumber(m.t, 0),
                n: typeof m.n === 'string' ? m.n : '',
                ...(typeof m.x === 'number' ? { x: m.x } : {}),
                ...(m.c === true ? { c: true } : {}),
            };
        }
    );
}

export const xqPosition = (s: XqState): Position => parseFen(s.pos.fen);

/** 從開局重走一遍，得到每一步之後的局面（第 0 個是開局） */
export function replay(start: string, moves: { f: number; t: number }[]): Position[] {
    const out: Position[] = [parseFen(start)];
    for (const m of moves) out.push(applyMove(out[out.length - 1], { from: m.f, to: m.t }));
    return out;
}

/**
 * 自然限著的計數：從上一次吃子（或開局）到現在走了幾著，
 * 但每一方超過 10 著的將軍不算（中華民國象棋規則第三章第四節，對雙方都套用）。
 */
export function quietCount(s: XqState): number {
    const startSide = parseFen(s.pos.start).side;
    let n = 0;
    const checks = [0, 0];
    for (let i = s.history.length - 1; i >= 0 && !s.history[i].x; i--) {
        n++;
        if (s.history[i].c) checks[(startSide + i) % 2]++;
    }
    return n - Math.max(0, checks[0] - CHECK_ALLOWANCE) - Math.max(0, checks[1] - CHECK_ALLOWANCE);
}

/** 這一盤到目前為止的所有局面（循環規則判定用） */
export const xqContext = (s: XqState): RepContext => repetitionContext(s.pos.start, s.history);

/**
 * 走一步棋。不合法（含循環規則不准走的著法）回傳 null；超時了（含寬限）就判超時。
 * 走完依序檢查：將死、困斃 → 循環不變作和 → 對方長將長捉無法變著 → 雙方無進攻子力 → 自然限著 → 400 著。
 */
export function playXiangqi(s: XqState, side: number, from: number, to: number, now: number): XqState | null {
    if (s.status !== 'playing' || s.turn !== side) return null;
    if (isFlagged(s, now)) return timeout(s, now);
    const p = xqPosition(s);
    if (p.side !== side) return null;
    if (!legalMovesFrom(p, from).some(m => m.to === to)) return null;
    const move: Move = { from, to };
    const ctx = xqContext(s);
    const verdict = judgeMove(ctx, move);
    if (verdict.kind === 'banned') return null; // 長將、長捉的一方必須變著
    const captured = p.board[to];
    const record: XqMove = { f: from, t: to, n: notate(p, move), ...(captured ? { x: captured } : {}) };
    const next = applyMove(p, move);
    const check = inCheck(next.board, next.side);
    if (check) record.c = true;
    const replies = legalMoves(next);
    const mate = replies.length === 0;
    let ns: XqState = advanceTurn({ ...s, pos: { ...s.pos, fen: toFen(next) }, history: [...s.history, record] }, now);
    ns = pushEvent(ns, {
        type: 'move',
        side,
        capture: !!captured,
        check,
        ...(mate ? { call: check ? '絕殺' : '困斃' } : check ? { call: '將軍' } : {}),
    });
    // 沒有棋可走：被將死或困斃，都是走不動的一方輸
    if (mate) return finish(ns, side, check ? 'checkmate' : 'stalemate', now, check ? '絕殺' : '困斃：對方無棋可走');

    if (verdict.kind === 'draw') return finish(ns, null, 'repetition', now, '雙方循環不變，判和');
    // 對方的合法著法全部因為循環規則不准走：長將、長捉不變作負
    const after: RepContext = { positions: [...ctx.positions, next], moves: [...ctx.moves, { f: from, t: to }], keys: [...ctx.keys, toFen(next)] };
    const banned = bannedMoves(after, replies);
    if (banned.size === replies.length) {
        const status = banned.values().next().value!;
        return finish(ns, side, 'perpetual', now, perpetualLossText(1 - side, status, next.board));
    }
    if (attackers(next.board, RED) === 0 && attackers(next.board, BLACK) === 0) {
        return finish(ns, null, 'insufficient', now, '雙方都沒有俥、傌、炮、兵，判和');
    }
    if (quietCount(ns) >= NO_CAPTURE_LIMIT) return finish(ns, null, 'move_limit', now, '自然限著：連續 50 回合沒有吃子，判和');
    if (ns.history.length >= MAX_PLIES) return finish(ns, null, 'move_limit', now, '全局已走滿 400 著（200 回合），判和');
    return ns;
}

/** 輪到的一方因為循環規則不准走的著法（from*90+to → 說明），畫面標示用 */
export function xqBanned(s: XqState): ReturnType<typeof bannedMoves> {
    if (s.status !== 'playing') return new Map();
    return bannedMoves(xqContext(s));
}

/** 悔棋：從開局重走到 plies 步之前 */
export function undoXiangqi(s: XqState, plies: number): XqState | null {
    if (plies <= 0 || plies > s.history.length) return null;
    const keep = s.history.slice(0, s.history.length - plies);
    const positions = replay(s.pos.start, keep);
    const p = positions[positions.length - 1];
    return { ...s, pos: { ...s.pos, fen: toFen(p) }, history: keep, ply: Math.max(0, s.ply - plies), turn: p.side };
}

/** 被吃掉的棋子（各方失去的棋子代碼，依吃掉的順序） */
export function capturedPieces(s: XqState): number[][] {
    const lost: number[][] = [[], []];
    for (const m of s.history) if (m.x) lost[colorOf(m.x)].push(m.x);
    return lost;
}

/** 依兵種排序（車馬炮在前），結算、側欄顯示用 */
export function sortPieces(codes: number[]): number[] {
    const order = [0, 0, 5, 6, 3, 1, 2, 7];
    return [...codes].sort((a, b) => order[typeOf(a)] - order[typeOf(b)]);
}

export const END_TEXT: Partial<Record<EndReason, string>> = {
    checkmate: '絕殺',
    stalemate: '困斃',
    resign: '認輸',
    timeout: '超時',
    abandon: '對手離線',
    agreed: '雙方同意和棋',
    repetition: '循環不變作和',
    perpetual: '長將、長捉不變作負',
    move_limit: '自然限著',
    insufficient: '雙方無進攻子力',
};
