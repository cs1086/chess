/*
 * 暗棋（台灣暗棋、半盤象棋）的盤面、棋子與走法。純函式，Node 測試也能用。
 * 規則依中研院「Rules for Chinese Dark Chess」（台灣電腦對局比賽採用的 2019 年版）：
 * 4×8 方格，32 顆棋子全部蓋著隨機排；每一手翻開一顆暗子，或把自己的一顆明子上下左右走一格（可以吃子），
 * 炮隔一子跳吃。先走的人第一手翻出的顏色就是他的。
 *
 * 盤面是 32 個字元的字串：'.' 空格、'?' 暗子，其他是翻開的棋子
 * （紅方大寫 K 帥 G 仕 M 相 R 俥 N 傌 C 炮 P 兵，黑方小寫 k 將 g 士 m 象 r 車 n 馬 c 包 p 卒）。
 * 棋盤直放：8 列 × 4 行，格子編號 row*4+col，row 0 在最上面、col 0 在最左邊。
 * 座標名稱照比賽棋譜：行 a～d（左到右）、列 1～8（下到上），例如左上角是 a8。
 */

export const ROWS = 8;
export const COLS = 4;
export const SQUARES = 32;
export const EMPTY = '.';
export const HIDDEN = '?';
export const RED = 0;
export const BLACK = 1;

/** 一方的 16 顆棋子（大寫是紅方；黑方是小寫） */
export const PIECE_SET = 'KGGMMRRNNCCPPPPP';
/** 兵種，由大到小 */
export const PIECE_TYPES = ['K', 'G', 'M', 'R', 'N', 'C', 'P'] as const;
export type PieceType = (typeof PIECE_TYPES)[number];
/** 每個兵種一方有幾顆 */
export const PIECE_COUNT: Record<PieceType, number> = { K: 1, G: 2, M: 2, R: 2, N: 2, C: 2, P: 5 };

/** 子力大小：帥 7 > 仕 6 > 相 5 > 俥 4 > 傌 3 > 炮 2 > 兵 1 */
const RANK: Record<string, number> = { K: 7, G: 6, M: 5, R: 4, N: 3, C: 2, P: 1 };

const NAMES: Record<string, string> = {
    K: '帥', G: '仕', M: '相', R: '俥', N: '傌', C: '炮', P: '兵',
    k: '將', g: '士', m: '象', r: '車', n: '馬', c: '包', p: '卒',
};
export const COLOR_NAME = ['紅', '黑'];

/** 這一格是翻開的棋子（不是空格也不是暗子） */
export const isPiece = (c: string | undefined): c is string => !!c && c !== EMPTY && c !== HIDDEN;
/** 棋子的顏色（只對翻開的棋子有意義） */
export const colorOf = (c: string) => (c >= 'a' && c <= 'z' ? BLACK : RED);
export const typeOf = (c: string) => c.toUpperCase() as PieceType;
export const rankOf = (c: string) => RANK[typeOf(c)] ?? 0;
export const pieceName = (c: string) => NAMES[c] ?? '';
/** 某一色的某個兵種的代碼 */
export const pieceCode = (color: number, type: PieceType) => (color === RED ? type : type.toLowerCase());
/** 帶顏色的稱呼，例如「紅傌」「黑車」 */
export const coloredName = (c: string) => `${COLOR_NAME[colorOf(c)]}${pieceName(c)}`;

export const rowOf = (sq: number) => (sq / COLS) | 0;
export const colOf = (sq: number) => sq % COLS;
export const squareAt = (row: number, col: number) => row * COLS + col;
/** 格子的座標名稱，例如 a8、d1 */
export const squareName = (sq: number) => `${'abcd'[colOf(sq)]}${ROWS - rowOf(sq)}`;
export const distance = (a: number, b: number) => Math.abs(rowOf(a) - rowOf(b)) + Math.abs(colOf(a) - colOf(b));

/** 每一格上下左右相鄰的格子 */
export const NEIGHBORS: number[][] = [];
/** 每一格往上下左右四個方向的一整排格子（由近到遠，炮跳吃用） */
export const RAYS: number[][][] = [];
for (let sq = 0; sq < SQUARES; sq++) {
    const r = rowOf(sq);
    const c = colOf(sq);
    const near: number[] = [];
    const rays: number[][] = [];
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ray: number[] = [];
        for (let rr = r + dr, cc = c + dc; rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS; rr += dr, cc += dc) ray.push(squareAt(rr, cc));
        if (ray.length) {
            near.push(ray[0]);
            rays.push(ray);
        }
    }
    NEIGHBORS.push(near);
    RAYS.push(rays);
}

/**
 * a 走一步能不能吃 b（兩顆都是翻開的棋子）：大吃小、同等互吃；
 * 例外是帥不能吃兵、兵可以吃帥、炮不能走步吃子（只能隔子跳吃）。
 */
export function canStepCapture(a: string, b: string): boolean {
    if (colorOf(a) === colorOf(b)) return false;
    const ta = typeOf(a);
    const tb = typeOf(b);
    if (ta === 'C') return false;
    if (ta === 'K' && tb === 'P') return false;
    if (ta === 'P' && tb === 'K') return true;
    return RANK[ta] >= RANK[tb];
}

/** 不看位置，a 這個兵種有沒有辦法吃到 b（炮可以吃任何棋子，但要有炮架） */
export function canEverCapture(a: string, b: string): boolean {
    if (colorOf(a) === colorOf(b)) return false;
    return typeOf(a) === 'C' || canStepCapture(a, b);
}

/** 炮在 from 能隔一子跳吃到的格子：同一行或同一列，中間恰好隔一顆棋子（明暗、顏色都可以），吃翻開的對方棋子 */
export function cannonTargets(board: string, from: number): number[] {
    const piece = board[from];
    const out: number[] = [];
    for (const ray of RAYS[from]) {
        let screen = false;
        for (const sq of ray) {
            const c = board[sq];
            if (c === EMPTY) continue;
            if (!screen) {
                screen = true;
                continue;
            }
            if (isPiece(c) && colorOf(c) !== colorOf(piece)) out.push(sq);
            break;
        }
    }
    return out;
}

/** 一顆翻開的棋子能走到的格子（含吃子） */
export function pieceTargets(board: string, from: number): number[] {
    const piece = board[from];
    if (!isPiece(piece)) return [];
    const out: number[] = [];
    for (const sq of NEIGHBORS[from]) {
        const c = board[sq];
        if (c === EMPTY) out.push(sq);
        else if (isPiece(c) && canStepCapture(piece, c)) out.push(sq);
    }
    if (typeOf(piece) === 'C') out.push(...cannonTargets(board, from));
    return out;
}

/** 一手棋：翻子時 to 等於 from */
export interface Action {
    from: number;
    to: number;
}
export const isFlip = (a: Action) => a.from === a.to;

/** 某一色可以走的棋（color 是 -1 表示還沒決定顏色，只能翻棋） */
export function legalActions(board: string, color: number): Action[] {
    const out: Action[] = [];
    for (let sq = 0; sq < SQUARES; sq++) {
        const c = board[sq];
        if (c === HIDDEN) out.push({ from: sq, to: sq });
        else if (color >= 0 && isPiece(c) && colorOf(c) === color) for (const to of pieceTargets(board, sq)) out.push({ from: sq, to });
    }
    return out;
}

/** 還有沒有任何一步可以走（比 legalActions 快） */
export function hasLegalAction(board: string, color: number): boolean {
    for (let sq = 0; sq < SQUARES; sq++) {
        const c = board[sq];
        if (c === HIDDEN) return true;
        if (color >= 0 && isPiece(c) && colorOf(c) === color && pieceTargets(board, sq).length) return true;
    }
    return false;
}

const setAt = (board: string, sq: number, c: string) => board.slice(0, sq) + c + board.slice(sq + 1);

/** 套用一手棋；翻子要給翻出來的棋子 */
export function applyAction(board: string, a: Action, revealed?: string): string {
    if (isFlip(a)) return setAt(board, a.from, revealed ?? HIDDEN);
    return setAt(setAt(board, a.to, board[a.from]), a.from, EMPTY);
}

/** 為什麼不能這樣走（給畫面閃一下提示）；可以走、或只是換選別的棋子時回傳空字串 */
export function whyIllegal(board: string, color: number, from: number, to: number): string {
    const piece = board[from];
    if (!isPiece(piece) || colorOf(piece) !== color || from === to) return '';
    if (pieceTargets(board, from).includes(to)) return '';
    const target = board[to];
    if (isPiece(target) && colorOf(target) === color) return '';
    const name = pieceName(piece);
    const isCannon = typeOf(piece) === 'C';
    const near = NEIGHBORS[from].includes(to);
    const sameLine = rowOf(from) === rowOf(to) || colOf(from) === colOf(to);
    if (target === HIDDEN) return '還沒翻開的棋子不能吃';
    if (isCannon && isPiece(target)) {
        if (near) return `${name}不能直接吃，要隔一顆棋子跳吃`;
        if (sameLine) return `${name}要剛好隔一顆棋子才能跳吃`;
        return `${name}只能在同一行或同一列跳吃`;
    }
    if (!near) return sameLine && target === EMPTY ? '一次只能走一格' : '只能上下左右走一格';
    if (isPiece(target)) {
        const t = pieceName(target);
        if (typeOf(piece) === 'K' && typeOf(target) === 'P') return `${name}不能吃${t}`;
        return `${name}不能吃比自己大的${t}`;
    }
    return '';
}

/** 洗牌：32 顆棋子隨機蓋在棋盤上 */
export function shuffleDeal(random: () => number = Math.random): string {
    const pieces = (PIECE_SET + PIECE_SET.toLowerCase()).split('');
    for (let i = pieces.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
    }
    return pieces.join('');
}

export const ALL_HIDDEN = HIDDEN.repeat(SQUARES);

/** 一副完整暗棋的每種棋子數量（14 種，紅黑各 7 種） */
export function fullCounts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const t of PIECE_TYPES) {
        out[t] = PIECE_COUNT[t];
        out[t.toLowerCase()] = PIECE_COUNT[t];
    }
    return out;
}

/**
 * 還沒翻開的棋子各剩幾顆（公開資訊：整副棋減掉翻開在盤上的、減掉被吃掉的）。
 * captured 是被吃掉的棋子代碼串。
 */
export function hiddenCounts(board: string, captured: string): Record<string, number> {
    const out = fullCounts();
    for (const c of board) if (isPiece(c)) out[c]--;
    for (const c of captured) if (isPiece(c)) out[c]--;
    return out;
}
