/*
 * 暗棋的一盤棋：開局洗牌、翻棋與走棋、顏色決定、勝負與和棋判定、棋鐘選項。純函式，Node 測試也能用。
 *
 * 存進資料庫的盤面：deal 是開局時 32 格蓋著的棋子（暗子在翻開前不會移動，所以暗子的身分永遠是 deal[格子]），
 * board 是現在的盤面，red 是執紅的座位（第一手翻開前是 -1）。
 * 棋譜每一步記起點、終點（翻子時兩個一樣）、翻出或走動的棋子、吃掉的棋子；
 * 只看棋譜就能重建每一步的盤面，不需要 deal（電腦用的公開資訊也是這樣來的）。
 */
import type { BoardState, ClockConfig, EndReason, Seat, Series } from '../common/types';
import { advanceTurn, baseState, finish, isFlagged, normalizeBase, pushEvent, timeout } from '../common/envelope';
import { asNumber, asRecord } from '../../utils/firebaseValue';
import {
    ALL_HIDDEN, BLACK, COLOR_NAME, EMPTY, HIDDEN, RED, SQUARES, applyAction, canEverCapture, colorOf, coloredName, hasLegalAction,
    isPiece, pieceName, pieceTargets, shuffleDeal, squareName, typeOf
} from './board';

export interface DcPos {
    /** 開局時 32 格蓋著的棋子 */
    deal: string;
    /** 現在的盤面：'.' 空格、'?' 暗子、其他是翻開的棋子 */
    board: string;
    /** 執紅的座位；第一手翻開前是 -1 */
    red: number;
}

export interface DcMove {
    /** 翻子：翻開的格子；走子：起點 */
    f: number;
    /** 走子的終點；翻子時和 f 一樣 */
    t: number;
    /** 翻出來或走動的棋子 */
    p: string;
    /** 吃掉的棋子 */
    x?: string;
}

export type DcState = BoardState<DcPos, DcMove>;

/** 雙方合計連續 60 步沒有翻子也沒有吃子，判和（中研院 2019 年版規則） */
export const QUIET_LIMIT = 60;
/** 同一個局面第三次出現，判和 */
export const REPEAT_LIMIT = 3;

export interface ClockChoice extends ClockConfig {
    label: string;
}

/** 開房時可以選的時間 */
export const DC_CLOCKS: Record<string, ClockChoice> = {
    '5m20s': { label: '標準：局時 5 分・步時 30 秒・讀秒 20 秒', mainMs: 5 * 60_000, stepMs: 30_000, byoMs: 20_000, incMs: 0 },
    '30s': { label: '每步 30 秒', mainMs: 0, byoMs: 30_000, incMs: 0 },
    '10m30s': { label: '慢棋：局時 10 分・步時 60 秒・讀秒 30 秒', mainMs: 10 * 60_000, stepMs: 60_000, byoMs: 30_000, incMs: 0 },
    '3m+2': { label: '閃電：局時 3 分・每步加 2 秒', mainMs: 3 * 60_000, byoMs: 0, incMs: 2_000 },
    none: { label: '不計時', mainMs: 0, byoMs: 0, incMs: 0 },
};
export const DC_DEFAULT_CLOCK = '5m20s';

/** 開一盤新棋（deal 給測試用；平常隨機洗牌） */
export function createDarkChess(seats: Seat[], options: Record<string, string>, now: number, series?: Series, deal: string = shuffleDeal()): DcState {
    const clock = DC_CLOCKS[options.clock] ?? DC_CLOCKS[DC_DEFAULT_CLOCK];
    return baseState<DcPos, DcMove>({
        kind: 'darkchess',
        seats,
        options,
        clock: { mainMs: clock.mainMs, byoMs: clock.byoMs, incMs: clock.incMs, ...(clock.stepMs ? { stepMs: clock.stepMs } : {}) },
        pos: { deal, board: ALL_HIDDEN, red: -1 },
        now,
        series,
        botLevel: Number(options.level) || 2,
    });
}

const validBoard = (v: unknown, allowed: RegExp) => (typeof v === 'string' && v.length === SQUARES && allowed.test(v) ? v : null);

export function normalizeDarkChess(raw: unknown): DcState {
    return normalizeBase<DcPos, DcMove>(
        raw,
        r => {
            const p = asRecord(r);
            const deal = validBoard(p.deal, /^[KGMRNCPkgmrncp]+$/) ?? shuffleDeal();
            const board = validBoard(p.board, /^[KGMRNCPkgmrncp.?]+$/) ?? ALL_HIDDEN;
            const red = asNumber(p.red, -1);
            return { deal, board, red: red === 0 || red === 1 ? red : -1 };
        },
        r => {
            const m = asRecord(r);
            const f = asNumber(m.f, 0);
            return {
                f,
                t: asNumber(m.t, f),
                p: typeof m.p === 'string' ? m.p : '',
                ...(typeof m.x === 'string' && m.x ? { x: m.x } : {}),
            };
        }
    );
}

/** 某個座位執哪一色；還沒決定是 -1 */
export function seatColor(s: DcState, side: number): number {
    if (s.pos.red < 0 || side < 0) return -1;
    return side === s.pos.red ? RED : BLACK;
}

/** 執某一色的座位；還沒決定是 -1 */
export function seatOfColor(s: DcState, color: number): number {
    if (s.pos.red < 0) return -1;
    return color === RED ? s.pos.red : 1 - s.pos.red;
}

/** 棋譜每一步之後的盤面（第 0 個是開局），只用棋譜（公開資訊）重建 */
export function boardsOf(history: DcMove[]): string[] {
    const out = [ALL_HIDDEN];
    let b = ALL_HIDDEN;
    for (const m of history) {
        b = applyAction(b, { from: m.f, to: m.t }, m.p);
        out.push(b);
    }
    return out;
}

/** 這一步是翻子或吃子（之後的局面不可能再回到之前） */
const irreversible = (m: DcMove) => m.f === m.t || !!m.x;

/** 最近一次翻子或吃子之後，又連續走了幾步 */
export function quietCount(history: DcMove[]): number {
    let n = 0;
    for (let i = history.length - 1; i >= 0 && !irreversible(history[i]); i--) n++;
    return n;
}

/**
 * 這段沒有翻子、吃子的期間的每個局面，由新到舊（第 0 個是現在的盤面）。
 * 只要把這段期間的走子一步步倒回去，不需要整盤棋譜。
 */
export function quietBoards(board: string, history: DcMove[]): string[] {
    const out = [board];
    let b = board;
    for (let i = history.length - 1; i >= 0 && !irreversible(history[i]); i--) {
        const m = history[i];
        b = b.slice(0, m.f) + b[m.t] + b.slice(m.f + 1);
        b = b.slice(0, m.t) + EMPTY + b.slice(m.t + 1);
        out.push(b);
    }
    return out;
}

/** 現在這個局面（含輪到誰）在這段沒有翻子、吃子的期間出現過幾次（含現在） */
export function repeatCount(s: DcState): number {
    const boards = quietBoards(s.pos.board, s.history);
    let count = 0;
    // 輪到同一方的局面才比：往前每隔兩步比一次
    for (let k = 0; k < boards.length; k += 2) if (boards[k] === boards[0]) count++;
    return count;
}

/** 被吃掉的棋子（依吃掉的順序）：lost[color] 是這一色失去的棋子 */
export function capturedPieces(history: DcMove[]): string[][] {
    const lost: string[][] = [[], []];
    for (const m of history) if (m.x) lost[colorOf(m.x)].push(m.x);
    return lost;
}

/** 某一色還有幾顆棋子（翻開的加上還蓋著的） */
export function aliveCount(s: DcState, color: number): number {
    let n = 0;
    for (let sq = 0; sq < SQUARES; sq++) {
        const c = s.pos.board[sq];
        if (c === HIDDEN) {
            if (colorOf(s.pos.deal[sq]) === color) n++;
        } else if (isPiece(c) && colorOf(c) === color) n++;
    }
    return n;
}

/** 棋譜的文字：翻b3紅傌、傌b3-b2、傌b3×b2包 */
export function moveText(m: DcMove): string {
    if (m.f === m.t) return `翻${squareName(m.f)}${coloredName(m.p)}`;
    const name = pieceName(m.p);
    if (m.x) return `${name}${squareName(m.f)}×${squareName(m.t)}${pieceName(m.x)}`;
    return `${name}${squareName(m.f)}-${squareName(m.t)}`;
}

/** 語音報棋：翻子報出棋子，吃子報「俥吃包」，一般走子不報 */
export function spokenMove(m: DcMove): string {
    if (m.f === m.t) return coloredName(m.p);
    if (m.x) return `${pieceName(m.p)}吃${pieceName(m.x)}`;
    return '';
}

/** 某個座位的稱呼：顏色決定後是紅方、黑方，之前是先手、後手 */
export const sideLabel = (s: DcState, side: number) => {
    const color = seatColor(s, side);
    return color < 0 ? (side === 0 ? '先手' : '後手') : `${COLOR_NAME[color]}方`;
};

/**
 * 翻棋或走棋（from === to 是翻棋）。不合法回傳 null；超時了（含寬限）就判超時。
 * 走完依序檢查：對方的棋子全被吃光 → 對方無棋可走 → 同一局面第三次出現 → 連續 60 步沒有翻子吃子。
 */
export function playDarkChess(s: DcState, side: number, from: number, to: number, now: number): DcState | null {
    if (s.status !== 'playing' || s.turn !== side) return null;
    if (isFlagged(s, now)) return timeout(s, now, canStillWin);
    if (from < 0 || from >= SQUARES || to < 0 || to >= SQUARES) return null;
    const board = s.pos.board;
    let red = s.pos.red;
    let record: DcMove;
    if (from === to) {
        if (board[from] !== HIDDEN) return null;
        const piece = s.pos.deal[from];
        // 第一手：翻出的顏色就是先走的一方的顏色
        if (red < 0) red = colorOf(piece) === RED ? side : 1 - side;
        record = { f: from, t: from, p: piece };
    } else {
        const color = seatColor(s, side);
        const piece = board[from];
        if (color < 0 || !isPiece(piece) || colorOf(piece) !== color) return null;
        if (!pieceTargets(board, from).includes(to)) return null;
        const target = board[to];
        record = { f: from, t: to, p: piece, ...(isPiece(target) ? { x: target } : {}) };
    }
    const nextBoard = applyAction(board, { from, to }, record.p);
    const firstFlip = s.pos.red < 0;
    let ns: DcState = advanceTurn({ ...s, pos: { ...s.pos, board: nextBoard, red }, history: [...s.history, record] }, now);
    ns = pushEvent(ns, {
        type: 'move',
        side,
        capture: !!record.x,
        ...(from === to ? { flip: true } : {}),
        ...(firstFlip ? { call: colorOf(record.p) === RED ? '先手執紅' : '先手執黑' } : {}),
    });

    const opp = 1 - side;
    const oppColor = seatColor(ns, opp);
    if (aliveCount(ns, oppColor) === 0) {
        return finish(ns, side, 'captured_all', now, `${sideLabel(ns, opp)}的棋子全被吃光`);
    }
    if (!hasLegalAction(nextBoard, oppColor)) {
        return finish(ns, side, 'no_moves', now, `${sideLabel(ns, opp)}無棋可走`);
    }
    if (repeatCount(ns) >= REPEAT_LIMIT) return finish(ns, null, 'repetition', now, '同一局面出現第三次，判和');
    if (quietCount(ns.history) >= QUIET_LIMIT) return finish(ns, null, 'move_limit', now, `雙方連續 ${QUIET_LIMIT} 步沒有翻子也沒有吃子，判和`);
    return ns;
}

/**
 * 超時判負前檢查：另一方還有沒有可能吃到對方的棋子（不可能就判和）。
 * 只看兵種：帥吃不到兵、兵吃不到炮以上；炮要盤面上至少三顆棋子才可能有炮架。
 */
export function canStillWin(s: DcState, side: number): boolean {
    const color = seatColor(s, side);
    if (color < 0) return true;
    const mine: string[] = [];
    const theirs: string[] = [];
    for (let sq = 0; sq < SQUARES; sq++) {
        const c = s.pos.board[sq] === HIDDEN ? s.pos.deal[sq] : s.pos.board[sq];
        if (c === EMPTY || !isPiece(c)) continue;
        (colorOf(c) === color ? mine : theirs).push(c);
    }
    const total = mine.length + theirs.length;
    return mine.some(a => theirs.some(b => (typeOf(a) === 'C' ? total >= 3 : canEverCapture(a, b))));
}

export const END_TEXT: Partial<Record<EndReason, string>> = {
    captured_all: '棋子全被吃光',
    no_moves: '無棋可走',
    resign: '認輸',
    timeout: '超時',
    abandon: '對手離線',
    agreed: '雙方同意和棋',
    repetition: '同一局面出現三次',
    move_limit: `連續 ${QUIET_LIMIT} 步沒有翻子吃子`,
};
