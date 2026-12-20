/*
 * 五子棋的一盤棋（純函式，Node 測試也能用）：三種規則（自由、無禁標準、連珠）、
 * 開局規則（無、Swap2、三手交換＋五手兩打）、落子、勝負、放棄一手、悔棋。
 *
 * 座位和顏色是分開的：turn 是「現在該誰動作」的座位；pos.black 是執黑的座位
 * （開局規則還沒決定顏色時是 -1）。沒有開局規則時座位 0 執黑先下。
 */
import type { BoardState, ClockConfig, EndReason, Seat, Series } from '../common/types';
import { isBotId } from '../common/types';
import { advanceTurn, baseState, finish, isFlagged, normalizeBase, pushEvent, timeout } from '../common/envelope';
import { asNumber, asRecord, toArray } from '../../utils/firebaseValue';
import {
    BLACK, COLOR_NAME, DIRS, EMPTY, FORBIDDEN_NAME, WHITE, boardFromString, boardToString, centerOf, equivalentPoints, exactFive,
    forbiddenAt, other, pointName, runAt, winningLines, withinCenter, type Forbidden, type Rule, type Stone,
} from './rules';

export type Opening = 'none' | 'swap2' | 'rif';
export type Phase =
    | 'play'
    | 'swap2_place3' // 開局方擺黑、白、黑
    | 'swap2_choose' // 應對方選：執白／執黑／再擺兩子
    | 'swap2_place2' // 應對方再擺白、黑
    | 'swap2_pick' // 開局方選顏色
    | 'rif_place3' // 開局方擺黑 1（天元）、白 2（3×3）、黑 3（5×5）
    | 'rif_swap' // 應對方選顏色
    | 'rif_offer' // 黑方提出兩個第 5 手的打點
    | 'rif_select'; // 白方選一個打點

export interface GmPos {
    n: number;
    rule: Rule;
    opening: Opening;
    /** 連珠的禁手提示 */
    hints: boolean;
    /** 盤面：'.' 空、'b' 黑、'w' 白 */
    board: string;
    /** 執黑的座位；還沒決定時 -1 */
    black: number;
    /** 下一手的顏色 */
    next: Stone;
    phase: Phase;
    /** 五手兩打：黑方提出的兩個打點 */
    offers: number[];
    /** 開局的手數：悔棋不能退到這之前 */
    floor: number;
    /** 連續放棄了幾手 */
    passes: number;
    /** 結束時的勝利連線 */
    line: number[];
    /** 黑方禁手判負的點與種類 */
    foul: { p: number; type: Forbidden } | null;
    /** 開局過程的紀錄（顯示用） */
    log: string[];
}

export interface GmMove {
    /** 落子點；-1 是放棄一手 */
    p: number;
    c: Stone;
}

export type GmState = BoardState<GmPos, GmMove>;

export interface GmClockChoice extends ClockConfig {
    label: string;
}

/** 計時：每步時間用完才開始扣備用時間，備用時間也用完就超時 */
export const GM_CLOCKS: Record<string, GmClockChoice> = {
    std: { label: '每步 30 秒・備用 3 分', delayMs: 30_000, mainMs: 3 * 60_000, byoMs: 0, incMs: 0 },
    fast: { label: '每步 15 秒・備用 1 分', delayMs: 15_000, mainMs: 60_000, byoMs: 0, incMs: 0 },
    slow: { label: '每步 60 秒・備用 5 分', delayMs: 60_000, mainMs: 5 * 60_000, byoMs: 0, incMs: 0 },
    long: { label: '每步 10 秒・備用 20 分', delayMs: 10_000, mainMs: 20 * 60_000, byoMs: 0, incMs: 0 },
    none: { label: '不計時', delayMs: 0, mainMs: 0, byoMs: 0, incMs: 0 },
};
export const GM_DEFAULT_CLOCK = 'none';

export const RULE_NAME: Record<Rule, string> = { free: '自由規則', standard: '無禁標準', renju: '連珠' };
export const OPENING_NAME: Record<Opening, string> = { none: '無開局規則', swap2: 'Swap2', rif: '三手交換＋五手兩打' };

/** 房間設定整理成合法的組合（開局規則要配對規則；19 路只給自由規則、無開局；有電腦時不用開局規則） */
export function gomokuSettings(options: Record<string, string>, withBot: boolean) {
    const rule: Rule = options.rule === 'standard' || options.rule === 'renju' ? options.rule : 'free';
    let opening: Opening = options.opening === 'swap2' || options.opening === 'rif' ? options.opening : 'none';
    if (withBot) opening = 'none';
    if (rule === 'renju' && opening === 'swap2') opening = 'rif';
    if (rule !== 'renju' && opening === 'rif') opening = 'swap2';
    const n = options.size === '19' && rule === 'free' && opening === 'none' ? 19 : 15;
    const hints = options.hints !== 'off';
    return { rule, opening, n, hints };
}

/** 現在輪到哪個顏色的座位（開局決定顏色以前用不到） */
export const seatOfColor = (pos: GmPos, c: Stone) => (pos.black < 0 ? -1 : c === BLACK ? pos.black : 1 - pos.black);
export const colorOfSeat = (pos: GmPos, seat: number): Stone | 0 => (pos.black < 0 || seat < 0 ? 0 : seat === pos.black ? BLACK : WHITE);

export function createGomoku(seats: Seat[], options: Record<string, string>, now: number, series?: Series): GmState {
    const withBot = seats.some(p => isBotId(p.id));
    const { rule, opening, n, hints } = gomokuSettings(options, withBot);
    const clock = GM_CLOCKS[options.clock] ?? GM_CLOCKS[GM_DEFAULT_CLOCK];
    const pos: GmPos = {
        n,
        rule,
        opening,
        hints,
        board: '.'.repeat(n * n),
        black: opening === 'none' ? 0 : -1,
        next: BLACK,
        phase: opening === 'swap2' ? 'swap2_place3' : opening === 'rif' ? 'rif_place3' : 'play',
        offers: [],
        floor: 0,
        passes: 0,
        line: [],
        foul: null,
        log: [],
    };
    const resolved = { ...options, rule, opening, size: String(n), hints: hints ? 'on' : 'off', clock: GM_CLOCKS[options.clock] ? options.clock : GM_DEFAULT_CLOCK };
    let s = baseState<GmPos, GmMove>({
        kind: 'gomoku',
        seats,
        options: resolved,
        clock: { mainMs: clock.mainMs, byoMs: clock.byoMs, incMs: clock.incMs, delayMs: clock.delayMs },
        pos,
        now,
        series,
        botLevel: Number(options.level) || 2,
    });
    if (rule === 'renju' && opening === 'none') {
        // 連珠沒有開局規則時，黑 1 一定下在天元：系統直接代下
        const c = centerOf(n);
        const cells = boardFromString(pos.board, n);
        cells[c] = BLACK;
        s = { ...s, ply: 1, turn: 1, pos: { ...pos, board: boardToString(cells), next: WHITE, floor: 1, log: ['黑 1 下在天元'] }, history: [{ p: c, c: BLACK }] };
    }
    return s;
}

export function normalizeGomoku(raw: unknown): GmState {
    return normalizeBase<GmPos, GmMove>(
        raw,
        r => {
            const p = asRecord(r);
            const n = asNumber(p.n, 15) === 19 ? 19 : 15;
            const rule: Rule = p.rule === 'standard' || p.rule === 'renju' ? p.rule : 'free';
            const opening: Opening = p.opening === 'swap2' || p.opening === 'rif' ? p.opening : 'none';
            const foulRaw = p.foul ? asRecord(p.foul) : null;
            return {
                n,
                rule,
                opening,
                hints: p.hints !== false,
                board: typeof p.board === 'string' && p.board.length === n * n ? p.board : '.'.repeat(n * n),
                black: asNumber(p.black, 0),
                next: asNumber(p.next, BLACK) === WHITE ? WHITE : BLACK,
                phase: (typeof p.phase === 'string' ? p.phase : 'play') as Phase,
                offers: toArray<unknown>(p.offers).map(v => asNumber(v, -1)).filter(v => v >= 0),
                floor: asNumber(p.floor, 0),
                passes: asNumber(p.passes, 0),
                line: toArray<unknown>(p.line).map(v => asNumber(v, -1)).filter(v => v >= 0),
                foul: foulRaw && typeof foulRaw.type === 'string' ? { p: asNumber(foulRaw.p, 0), type: foulRaw.type as Forbidden } : null,
                log: toArray<unknown>(p.log).filter((v): v is string => typeof v === 'string'),
            };
        },
        r => {
            const m = asRecord(r);
            return { p: asNumber(m.p, -1), c: asNumber(m.c, BLACK) === WHITE ? WHITE : BLACK };
        }
    );
}

export const cellsOf = (s: GmState) => boardFromString(s.pos.board, s.pos.n);

/** 這一手（第 history.length + 1 手）在開局階段要擺什麼顏色；不是擺子的階段回傳 0 */
export function placingColor(s: GmState): Stone | 0 {
    const k = s.history.length;
    switch (s.pos.phase) {
        case 'play':
            return s.pos.next;
        case 'swap2_place3':
        case 'rif_place3':
            return k % 2 === 0 ? BLACK : WHITE;
        case 'swap2_place2':
            return k === 3 ? WHITE : BLACK;
        default:
            return 0;
    }
}

/** 開局擺子的位置限制（三手交換＋五手兩打）；回傳不合法的原因 */
export function placementProblem(s: GmState, p: number): string | null {
    const { n } = s.pos;
    if (p < 0 || p >= n * n) return '棋盤外';
    if (s.pos.board[p] !== '.') return '這裡已經有棋子了';
    if (s.pos.phase === 'rif_place3') {
        const k = s.history.length;
        if (k === 0 && p !== centerOf(n)) return '黑 1 必須下在天元';
        if (k === 1 && !withinCenter(n, p, 1)) return '白 2 必須下在天元周圍一格內';
        if (k === 2 && !withinCenter(n, p, 2)) return '黑 3 必須下在天元周圍兩格內';
    }
    return null;
}

const emptyCount = (board: string) => {
    let k = 0;
    for (let i = 0; i < board.length; i++) if (board[i] === '.') k++;
    return k;
};

/**
 * 在 p 放一顆 color 的子，記錄並判定勝負。nextTurn 是下一個該動作的座位。
 * （開局擺子也走這裡：開局階段不可能連成五子，但仍照常判定。）
 */
function place(s: GmState, p: number, color: Stone, now: number, nextTurn: number, extra: Partial<GmPos> = {}): GmState {
    const { n, rule } = s.pos;
    const cells = cellsOf(s);
    const line = winningLines(cells, n, p, color, rule);
    const foul = !line && rule === 'renju' && color === BLACK ? forbiddenAt(cells, n, p) : null;
    cells[p] = color;
    const board = boardToString(cells);
    const side = s.turn;
    let ns: GmState = advanceTurn(
        { ...s, pos: { ...s.pos, ...extra, board, next: other(color), passes: 0 }, history: [...s.history, { p, c: color }] },
        now,
        nextTurn
    );
    const call = line ? (line.length >= 6 && rule !== 'standard' ? '長連' : '連五') : foul ? '禁手' : undefined;
    ns = pushEvent(ns, { type: 'move', side, ...(call ? { call } : {}) });
    const winnerSeat = (c: Stone) => (ns.pos.black < 0 ? side : seatOfColor(ns.pos, c));
    if (line) {
        ns = { ...ns, pos: { ...ns.pos, line } };
        // 長連（六子以上）算贏的規則：說明寫「長連」
        const long = !exactFive(rule, color) && DIRS.some(d => runAt(cells, n, p, d, color).len >= 6);
        return finish(ns, winnerSeat(color), 'five', now, `${COLOR_NAME[color]}${long ? '長連' : '連成五子'}`);
    }
    if (foul) {
        ns = { ...ns, pos: { ...ns.pos, foul: { p, type: foul } } };
        return finish(ns, winnerSeat(WHITE), 'forbidden', now, `黑方禁手（${FORBIDDEN_NAME[foul]}），白方勝`);
    }
    if (emptyCount(board) === 0) return finish(ns, null, 'board_full', now, '棋盤已下滿，和棋');
    return ns;
}

/** 落子（對弈中，或開局擺子的階段） */
export function playGomoku(s: GmState, side: number, p: number, now: number): GmState | null {
    if (s.status !== 'playing' || s.turn !== side) return null;
    if (isFlagged(s, now)) return timeout(s, now);
    const color = placingColor(s);
    if (!color || placementProblem(s, p)) return null;
    const { phase } = s.pos;
    const k = s.history.length + 1; // 這是第幾手
    if (phase === 'play') {
        const nextColor = other(color);
        // 五手兩打：白 4 下完，換黑方提出打點
        if (s.pos.opening === 'rif' && k === 4) return place(s, p, color, now, seatOfColor(s.pos, BLACK), { phase: 'rif_offer' });
        const ns = place(s, p, color, now, seatOfColor(s.pos, nextColor));
        return ns.status === 'playing' ? autoPass(ns, now) : ns;
    }
    if (phase === 'swap2_place3' || phase === 'rif_place3') {
        const done = k === 3;
        const next: Partial<GmPos> = done ? { phase: phase === 'swap2_place3' ? 'swap2_choose' : 'rif_swap' } : {};
        return place(s, p, color, now, done ? 1 : 0, next);
    }
    if (phase === 'swap2_place2') {
        const done = k === 5;
        return place(s, p, color, now, done ? 0 : 1, done ? { phase: 'swap2_pick' } : {});
    }
    return null;
}

/** 開局選擇：Swap2 應對方（執白／執黑／再擺兩子）、Swap2 開局方選色、五手兩打前的交換 */
export function chooseOpening(s: GmState, side: number, choice: 'black' | 'white' | 'place2', now: number): GmState | null {
    if (s.status !== 'playing' || s.turn !== side) return null;
    if (isFlagged(s, now)) return timeout(s, now);
    const { phase } = s.pos;
    const who = s.seats[side]?.name ?? '';
    const decide = (black: number, floor: number, text: string): GmState => {
        const pos: GmPos = { ...s.pos, black, phase: 'play', next: WHITE, floor, log: [...s.pos.log, text] };
        const white = black === 0 ? 1 : 0;
        return pushEvent(advanceTurn({ ...s, pos }, now, white), { type: 'pass', side, call: black === side ? '執黑' : '執白' });
    };
    if (phase === 'swap2_choose' && side === 1) {
        if (choice === 'white') return decide(0, 3, `${who} 選擇執白`);
        if (choice === 'black') return decide(1, 3, `${who} 選擇執黑`);
        const pos: GmPos = { ...s.pos, phase: 'swap2_place2', log: [...s.pos.log, `${who} 選擇再擺兩子`] };
        return pushEvent(advanceTurn({ ...s, pos }, now, 1), { type: 'pass', side, call: '再擺兩子' });
    }
    if (phase === 'swap2_pick' && side === 0 && choice !== 'place2') {
        return decide(choice === 'black' ? 0 : 1, 5, `${who} 選擇執${choice === 'black' ? '黑' : '白'}`);
    }
    if (phase === 'rif_swap' && side === 1 && choice !== 'place2') {
        return decide(choice === 'black' ? 1 : 0, 3, `${who} 選擇執${choice === 'black' ? '黑' : '白'}`);
    }
    return null;
}

/** 五手兩打：黑方提出兩個打點的問題（合法回傳 null） */
export function offerProblem(s: GmState, a: number, b: number): string | null {
    const { n } = s.pos;
    if (a === b) return '兩個打點不能相同';
    for (const p of [a, b]) if (p < 0 || p >= n * n || s.pos.board[p] !== '.') return '打點要下在空的交叉點';
    if (equivalentPoints(cellsOf(s), n, a, b)) return '這兩點在盤面上是對稱的，等於同一點，請換一點';
    return null;
}

export function offerFifth(s: GmState, side: number, a: number, b: number, now: number): GmState | null {
    if (s.status !== 'playing' || s.turn !== side || s.pos.phase !== 'rif_offer' || side !== seatOfColor(s.pos, BLACK)) return null;
    if (isFlagged(s, now)) return timeout(s, now);
    if (offerProblem(s, a, b)) return null;
    const pos: GmPos = { ...s.pos, phase: 'rif_select', offers: [a, b] };
    return pushEvent(advanceTurn({ ...s, pos }, now, seatOfColor(s.pos, WHITE)), { type: 'pass', side, call: '五手兩打' });
}

/** 五手兩打：白方選定一個打點當黑 5，接著由白方下第 6 手 */
export function selectFifth(s: GmState, side: number, p: number, now: number): GmState | null {
    if (s.status !== 'playing' || s.turn !== side || s.pos.phase !== 'rif_select' || side !== seatOfColor(s.pos, WHITE)) return null;
    if (isFlagged(s, now)) return timeout(s, now);
    if (!s.pos.offers.includes(p) || s.pos.board[p] !== '.') return null;
    return place({ ...s, pos: { ...s.pos, offers: [] } }, p, BLACK, now, side, { phase: 'play', floor: 5 });
}

/** 放棄一手：只限連珠、對弈中、第 4 手起；雙方連續放棄就和棋 */
export function canPass(s: GmState): boolean {
    return s.status === 'playing' && s.pos.rule === 'renju' && s.pos.phase === 'play' && s.history.length >= 3;
}

export function passGomoku(s: GmState, side: number, now: number): GmState | null {
    if (s.status !== 'playing' || s.turn !== side || !canPass(s)) return null;
    if (isFlagged(s, now)) return timeout(s, now);
    return doPass(s, now, '放棄一手');
}

function doPass(s: GmState, now: number, call: string): GmState {
    const color = s.pos.next;
    const passes = s.pos.passes + 1;
    let ns: GmState = advanceTurn(
        { ...s, pos: { ...s.pos, next: other(color), passes }, history: [...s.history, { p: -1, c: color }] },
        now,
        seatOfColor(s.pos, other(color))
    );
    ns = pushEvent(ns, { type: 'pass', side: s.turn, call });
    if (passes >= 2) return finish(ns, null, 'double_pass' as EndReason, now, '雙方連續放棄一手，和棋');
    return ns;
}

/** 連珠：輪到黑方而所有空點都是禁手時，系統代黑方放棄一手 */
function autoPass(s: GmState, now: number): GmState {
    if (s.pos.rule !== 'renju' || s.pos.next !== BLACK || s.pos.phase !== 'play') return s;
    if (emptyCount(s.pos.board) > 40) return s;
    const cells = cellsOf(s);
    for (let p = 0; p < cells.length; p++) {
        if (cells[p] !== EMPTY) continue;
        if (winningLines(cells, s.pos.n, p, BLACK, 'renju') || !forbiddenAt(cells, s.pos.n, p)) return s;
    }
    return doPass(s, now, '黑方無處可下，自動放棄');
}

/** 能不能悔棋（開局階段、退到開局之前都不行） */
export function canUndoGomoku(s: GmState, plies: number): boolean {
    return s.status === 'playing' && s.pos.phase === 'play' && s.history.length - plies >= s.pos.floor;
}

/** 悔棋：拿掉最後 plies 手，重建盤面 */
export function undoGomoku(s: GmState, plies: number): GmState | null {
    if (plies <= 0 || !canUndoGomoku(s, plies)) return null;
    const keep = s.history.slice(0, s.history.length - plies);
    const cells = new Uint8Array(s.pos.n * s.pos.n);
    for (const m of keep) if (m.p >= 0) cells[m.p] = m.c;
    const last = keep[keep.length - 1];
    let passes = 0;
    for (let i = keep.length - 1; i >= 0 && keep[i].p < 0; i--) passes++;
    const next: Stone = last ? other(last.c) : BLACK;
    return {
        ...s,
        pos: { ...s.pos, board: boardToString(cells), next, passes, line: [], foul: null },
        history: keep,
        ply: Math.max(0, s.ply - plies),
        turn: seatOfColor(s.pos, next),
    };
}

/** 棋譜文字：座標或「放棄」 */
export const moveText = (n: number, m: GmMove) => (m.p < 0 ? '放棄' : pointName(n, m.p));

/** 這一手是第幾手（顯示在棋子上的手順） */
export function moveNumbers(s: GmState): Map<number, number> {
    const out = new Map<number, number>();
    s.history.forEach((m, i) => {
        if (m.p >= 0) out.set(m.p, i + 1);
    });
    return out;
}

export const END_TEXT: Partial<Record<EndReason | 'double_pass', string>> = {
    five: '連成五子',
    forbidden: '黑方禁手',
    board_full: '棋盤下滿',
    resign: '認輸',
    timeout: '超時',
    abandon: '對手離線',
    agreed: '雙方同意和棋',
    double_pass: '雙方放棄',
};
