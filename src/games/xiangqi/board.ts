/*
 * 象棋盤面與走法（純函式，電腦搜尋也用同一套，所以寫得比較講究效率）。
 *
 * 棋盤 9 路 × 10 列，格子編號 sq = 列 × 9 + 路；第 0 列在最上面（黑方底線），第 9 列是紅方底線。
 * 棋子代碼：紅方 1～7、黑方 9～15；代碼 & 7 是兵種，代碼 >> 3 是哪一方（0 紅、1 黑）。
 */

export const EMPTY = 0;
export const KING = 1; // 帥、將
export const ADVISOR = 2; // 仕、士
export const BISHOP = 3; // 相、象
export const KNIGHT = 4; // 傌、馬
export const ROOK = 5; // 俥、車
export const CANNON = 6; // 炮、砲
export const PAWN = 7; // 兵、卒

export const RED = 0;
export const BLACK = 1;

export const typeOf = (code: number) => code & 7;
export const colorOf = (code: number) => code >> 3;
export const pieceCode = (color: number, type: number) => (color << 3) | type;
export const fileOf = (sq: number) => sq % 9;
export const rankOf = (sq: number) => (sq / 9) | 0;
export const squareAt = (file: number, rank: number) => rank * 9 + file;

export interface Position {
    board: Int8Array;
    /** 輪到哪一方：0 紅、1 黑 */
    side: number;
}

export interface Move {
    from: number;
    to: number;
}

export const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w';

const LETTER_TYPE: Record<string, number> = { k: KING, a: ADVISOR, b: BISHOP, e: BISHOP, n: KNIGHT, h: KNIGHT, r: ROOK, c: CANNON, p: PAWN };
const TYPE_LETTER = ['', 'k', 'a', 'b', 'n', 'r', 'c', 'p'];

/** 讀 FEN（紅方大寫）；格式不對時丟出錯誤 */
export function parseFen(fen: string): Position {
    const [rows, side] = fen.trim().split(/\s+/);
    const board = new Int8Array(90);
    const ranks = (rows || '').split('/');
    if (ranks.length !== 10) throw new Error(`FEN 應該有 10 列：${fen}`);
    ranks.forEach((row, r) => {
        let f = 0;
        for (const ch of row) {
            if (ch >= '1' && ch <= '9') {
                f += Number(ch);
                continue;
            }
            const type = LETTER_TYPE[ch.toLowerCase()];
            if (!type || f > 8) throw new Error(`FEN 有看不懂的棋子：${fen}`);
            board[squareAt(f, r)] = pieceCode(ch === ch.toUpperCase() ? RED : BLACK, type);
            f++;
        }
        if (f !== 9) throw new Error(`FEN 第 ${r + 1} 列不是 9 格：${fen}`);
    });
    return { board, side: side === 'b' ? BLACK : RED };
}

export function toFen(p: Position): string {
    const rows: string[] = [];
    for (let r = 0; r < 10; r++) {
        let row = '';
        let gap = 0;
        for (let f = 0; f < 9; f++) {
            const code = p.board[squareAt(f, r)];
            if (!code) {
                gap++;
                continue;
            }
            if (gap) row += gap;
            gap = 0;
            const letter = TYPE_LETTER[typeOf(code)];
            row += colorOf(code) === RED ? letter.toUpperCase() : letter;
        }
        if (gap) row += gap;
        rows.push(row);
    }
    return `${rows.join('/')} ${p.side === RED ? 'w' : 'b'}`;
}

/** 只看棋子位置與輪到誰（重複局面比對用） */
export function positionKey(p: Position): string {
    return toFen(p);
}

// ---------- 預先算好的走法表 ----------

const inPalace = (f: number, r: number) => f >= 3 && f <= 5 && (r <= 2 || r >= 7);
/** 這一格在哪一方的地盤（過河前）：0 紅（第 5～9 列）、1 黑（第 0～4 列） */
export const homeSide = (sq: number) => (rankOf(sq) >= 5 ? RED : BLACK);

const KING_STEPS: number[][] = [];
const ADVISOR_STEPS: number[][] = [];
/** [目的地, 象眼] */
const BISHOP_STEPS: [number, number][][] = [];
/** [目的地, 馬腿] */
const KNIGHT_STEPS: [number, number][][] = [];
/** 從某格往上下左右四個方向依序經過的格子 */
const RAYS: number[][][] = [];
/** 會被哪些位置的馬攻擊：[馬的位置, 那隻馬的馬腿] */
const KNIGHT_ATTACKERS: [number, number][][] = [];

for (let sq = 0; sq < 90; sq++) {
    const f = fileOf(sq);
    const r = rankOf(sq);
    const on = (ff: number, rr: number) => ff >= 0 && ff < 9 && rr >= 0 && rr < 10;
    KING_STEPS[sq] = [];
    ADVISOR_STEPS[sq] = [];
    BISHOP_STEPS[sq] = [];
    KNIGHT_STEPS[sq] = [];
    KNIGHT_ATTACKERS[sq] = KNIGHT_ATTACKERS[sq] || [];
    if (inPalace(f, r)) {
        for (const [df, dr] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
            const ff = f + df;
            const rr = r + dr;
            // 不能走出九宮（也不會走到對方的九宮）
            if (on(ff, rr) && inPalace(ff, rr) && (rr <= 2) === (r <= 2)) KING_STEPS[sq].push(squareAt(ff, rr));
        }
        for (const [df, dr] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const ff = f + df;
            const rr = r + dr;
            if (on(ff, rr) && inPalace(ff, rr) && (rr <= 2) === (r <= 2)) ADVISOR_STEPS[sq].push(squareAt(ff, rr));
        }
    }
    for (const [df, dr] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) {
        const ff = f + df;
        const rr = r + dr;
        // 象不能過河
        if (on(ff, rr) && (rr >= 5) === (r >= 5)) BISHOP_STEPS[sq].push([squareAt(ff, rr), squareAt(f + df / 2, r + dr / 2)]);
    }
    for (const [lf, lr] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        if (!on(f + lf, r + lr)) continue;
        const leg = squareAt(f + lf, r + lr);
        // 先直走一格（馬腿），再往外斜走一格
        const outs = lf === 0 ? [[-1, lr * 2], [1, lr * 2]] : [[lf * 2, -1], [lf * 2, 1]];
        for (const [df, dr] of outs) {
            const ff = f + df;
            const rr = r + dr;
            if (!on(ff, rr)) continue;
            const to = squareAt(ff, rr);
            KNIGHT_STEPS[sq].push([to, leg]);
        }
    }
    RAYS[sq] = [[], [], [], []];
    for (let rr = r - 1; rr >= 0; rr--) RAYS[sq][0].push(squareAt(f, rr));
    for (let rr = r + 1; rr < 10; rr++) RAYS[sq][1].push(squareAt(f, rr));
    for (let ff = f - 1; ff >= 0; ff--) RAYS[sq][2].push(squareAt(ff, r));
    for (let ff = f + 1; ff < 9; ff++) RAYS[sq][3].push(squareAt(ff, r));
}
for (let sq = 0; sq < 90; sq++) {
    for (const [to, leg] of KNIGHT_STEPS[sq]) KNIGHT_ATTACKERS[to].push([sq, leg]);
}

export { KING_STEPS, ADVISOR_STEPS, BISHOP_STEPS, KNIGHT_STEPS, RAYS, KNIGHT_ATTACKERS };

/** 兵卒的前進方向（格子編號的差）：紅兵往上走 */
export const pawnForward = (color: number) => (color === RED ? -9 : 9);
/** 兵卒已經過河 */
export const pawnCrossed = (color: number, sq: number) => homeSide(sq) !== color;

// ---------- 走法 ----------

/** 某一方所有「不考慮自己會不會被將」的走法 */
export function pseudoMoves(board: Int8Array, color: number, out: Move[] = [], capturesOnly = false): Move[] {
    for (let from = 0; from < 90; from++) {
        const code = board[from];
        if (!code || colorOf(code) !== color) continue;
        pieceMoves(board, from, out, capturesOnly);
    }
    return out;
}

/** 某一格棋子的走法（不檢查自己會不會被將） */
export function pieceMoves(board: Int8Array, from: number, out: Move[], capturesOnly = false): Move[] {
    const code = board[from];
    const color = colorOf(code);
    const push = (to: number) => {
        const target = board[to];
        if (target && colorOf(target) === color) return;
        if (capturesOnly && !target) return;
        out.push({ from, to });
    };
    switch (typeOf(code)) {
        case KING:
            for (const to of KING_STEPS[from]) push(to);
            break;
        case ADVISOR:
            for (const to of ADVISOR_STEPS[from]) push(to);
            break;
        case BISHOP:
            for (const [to, eye] of BISHOP_STEPS[from]) if (!board[eye]) push(to);
            break;
        case KNIGHT:
            for (const [to, leg] of KNIGHT_STEPS[from]) if (!board[leg]) push(to);
            break;
        case ROOK:
            for (const ray of RAYS[from]) {
                for (const to of ray) {
                    if (!board[to]) {
                        if (!capturesOnly) out.push({ from, to });
                        continue;
                    }
                    if (colorOf(board[to]) !== color) out.push({ from, to });
                    break;
                }
            }
            break;
        case CANNON:
            for (const ray of RAYS[from]) {
                let screen = false;
                for (const to of ray) {
                    if (!screen) {
                        if (!board[to]) {
                            if (!capturesOnly) out.push({ from, to });
                        } else screen = true;
                        continue;
                    }
                    if (board[to]) {
                        if (colorOf(board[to]) !== color) out.push({ from, to });
                        break;
                    }
                }
            }
            break;
        case PAWN: {
            const fwd = from + pawnForward(color);
            if (fwd >= 0 && fwd < 90) push(fwd);
            if (pawnCrossed(color, from)) {
                const f = fileOf(from);
                if (f > 0) push(from - 1);
                if (f < 8) push(from + 1);
            }
            break;
        }
    }
    return out;
}

export function findKing(board: Int8Array, color: number): number {
    const king = pieceCode(color, KING);
    // 將帥只會在九宮裡
    const rows = color === RED ? [7, 8, 9] : [0, 1, 2];
    for (const r of rows) for (let f = 3; f <= 5; f++) if (board[squareAt(f, r)] === king) return squareAt(f, r);
    return -1;
}

/**
 * sq 這一格是否被 byColor 攻擊（用來判斷將軍；包含「王不見王」：兩個將帥中間沒有棋子也算被攻擊）。
 * 仕、象永遠到不了對方九宮，所以不檢查。
 */
export function isAttacked(board: Int8Array, sq: number, byColor: number): boolean {
    const rook = pieceCode(byColor, ROOK);
    const cannon = pieceCode(byColor, CANNON);
    const king = pieceCode(byColor, KING);
    for (let d = 0; d < 4; d++) {
        const ray = RAYS[sq][d];
        let i = 0;
        for (; i < ray.length; i++) {
            const c = board[ray[i]];
            if (!c) continue;
            if (c === rook || (c === king && d < 2)) return true;
            break;
        }
        for (i++; i < ray.length; i++) {
            const c = board[ray[i]];
            if (!c) continue;
            if (c === cannon) return true;
            break;
        }
    }
    const knight = pieceCode(byColor, KNIGHT);
    for (const [from, leg] of KNIGHT_ATTACKERS[sq]) if (board[from] === knight && !board[leg]) return true;
    const pawn = pieceCode(byColor, PAWN);
    const behind = sq - pawnForward(byColor); // 兵從這裡往前一步就吃到 sq
    if (behind >= 0 && behind < 90 && board[behind] === pawn) return true;
    if (pawnCrossed(byColor, sq)) {
        const f = fileOf(sq);
        if (f > 0 && board[sq - 1] === pawn) return true;
        if (f < 8 && board[sq + 1] === pawn) return true;
    }
    return false;
}

export function inCheck(board: Int8Array, color: number): boolean {
    const k = findKing(board, color);
    return k < 0 || isAttacked(board, k, 1 - color);
}

/** 走一步（直接改 board），回傳被吃掉的棋子，用來 unmake */
export function doMove(board: Int8Array, m: Move): number {
    const captured = board[m.to];
    board[m.to] = board[m.from];
    board[m.from] = EMPTY;
    return captured;
}

export function undoMove(board: Int8Array, m: Move, captured: number) {
    board[m.from] = board[m.to];
    board[m.to] = captured;
}

/** 走完不會讓自己的將帥被吃（含王不見王） */
export function isSafe(board: Int8Array, m: Move, color: number): boolean {
    const captured = doMove(board, m);
    const ok = !inCheck(board, color);
    undoMove(board, m, captured);
    return ok;
}

export function legalMoves(p: Position): Move[] {
    const board = p.board;
    return pseudoMoves(board, p.side).filter(m => isSafe(board, m, p.side));
}

/** 某一格棋子能走的合法步 */
export function legalMovesFrom(p: Position, from: number): Move[] {
    const code = p.board[from];
    if (!code || colorOf(code) !== p.side) return [];
    return pieceMoves(p.board, from, []).filter(m => isSafe(p.board, m, p.side));
}

export function applyMove(p: Position, m: Move): Position {
    const board = new Int8Array(p.board);
    doMove(board, m);
    return { board, side: 1 - p.side };
}

export function sameMove(a: Move, b: Move) {
    return a.from === b.from && a.to === b.to;
}

/** 某個走法為什麼不合法（給玩家看的說明）；合法回傳 null */
export function whyIllegal(p: Position, m: Move): string | null {
    const code = p.board[m.from];
    if (!code || colorOf(code) !== p.side) return '這不是你的棋子';
    const pseudo = pieceMoves(p.board, m.from, []);
    if (!pseudo.some(x => x.to === m.to)) return '這顆棋子不能這樣走';
    if (isSafe(p.board, m, p.side)) return null;
    const board = new Int8Array(p.board);
    doMove(board, m);
    const k = findKing(board, p.side);
    const other = findKing(board, 1 - p.side);
    if (k >= 0 && other >= 0 && fileOf(k) === fileOf(other)) {
        const lo = Math.min(k, other);
        const hi = Math.max(k, other);
        let blocked = false;
        for (let s = lo + 9; s < hi; s += 9) if (board[s]) blocked = true;
        if (!blocked) return '王不見王：兩個將帥不能在同一條直線上直接對面';
    }
    return inCheck(p.board, p.side) ? '正在被將軍，這步沒有解將' : '這步走完會被將軍';
}

// ---------- 子力判斷 ----------

/** 能過河攻擊的棋子（俥傌炮、過河或還沒過河的兵） */
export function attackers(board: Int8Array, color: number): number {
    let n = 0;
    for (let sq = 0; sq < 90; sq++) {
        const c = board[sq];
        if (!c || colorOf(c) !== color) continue;
        const t = typeOf(c);
        if (t === ROOK || t === KNIGHT || t === CANNON || t === PAWN) n++;
    }
    return n;
}
