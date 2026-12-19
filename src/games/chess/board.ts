/*
 * 西洋棋的盤面、走法與規則判定（純函式，不碰 DOM）。伺服器判定與電腦搜尋共用同一套走法產生程式，
 * 所以寫得比較講究效率。規則依 FIDE《西洋棋規則》2023 年版與本站的規格書。
 *
 * 格子編號 sq = 橫線 × 8 + 直線：a1 = 0、b1 = 1 … h1 = 7、a2 = 8 … h8 = 63。
 * 直線 a～h 是 0～7，第 1～8 橫線是 0～7；白方從第 1、2 橫線出發。f + r 為奇數是淺色格（h1 淺、a1 深）。
 * 棋子代碼：白方 1～6、黑方 9～14；代碼 & 7 是兵種，代碼 >> 3 是哪一方（0 白、1 黑）。
 * 走法 Move = { from, to, promo? }：入堡寫成國王走兩格（e1→g1、e1→c1），吃過路兵寫成兵斜進到被越過的那一格，
 * promo 是升變後的兵種（騎士 2、主教 3、城堡 4、皇后 5）：兵走到底線時一定要有，其他走法不能有。
 * 電腦搜尋用的內部走法是一個整數：from | to << 6 | promo << 12。
 */
import { Z_CASTLE_HI, Z_CASTLE_LO, Z_EP_HI, Z_EP_LO, Z_PIECE_HI, Z_PIECE_LO, Z_SIDE_HI, Z_SIDE_LO } from './zobrist';

export const EMPTY = 0;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export const WHITE = 0;
export const BLACK = 1;

/** 入堡權旗標：K 白方短易位、Q 白方長易位、k 黑方短易位、q 黑方長易位 */
export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

/** 五十步、七十五步規則的半步數（雙方各 50／75 步） */
export const FIFTY_MOVE_PLIES = 100;
export const SEVENTY_FIVE_MOVE_PLIES = 150;

/** 一個局面最多會產生幾步偽合法走法（合法走法最多 218 步，留一點餘裕） */
export const MAX_MOVES = 320;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const typeOf = (code: number) => code & 7;
export const colorOf = (code: number) => code >> 3;
export const pieceCode = (color: number, type: number) => (color << 3) | type;
export const fileOf = (sq: number) => sq & 7;
export const rankOf = (sq: number) => sq >> 3;
export const squareAt = (file: number, rank: number) => rank * 8 + file;
/** 格子名稱，例如 0 → a1、63 → h8 */
export const squareName = (sq: number) => 'abcdefgh'[sq & 7] + String((sq >> 3) + 1);
/** 淺色格（a1 深、h1 淺） */
export const isLightSquare = (sq: number) => ((sq & 7) + (sq >> 3)) % 2 === 1;

/** 格子名稱轉編號；看不懂回傳 -1 */
export function parseSquare(name: string): number {
    if (!/^[a-h][1-8]$/.test(name)) return -1;
    return squareAt(name.charCodeAt(0) - 97, name.charCodeAt(1) - 49);
}

export interface Position {
    /** 64 格的棋子代碼（0 是空格） */
    board: Int8Array;
    /** 輪到哪一方：0 白、1 黑 */
    side: number;
    /** 入堡權（CASTLE_* 的組合）：國王與該城堡都沒動過的永久權利，不管當下能不能真的入堡 */
    castling: number;
    /** 過路兵目標格（和 FEN 一樣，每次雙步之後都記錄，下一步就清除）；沒有是 -1 */
    ep: number;
    /** 輪走方此刻真的能合法吃過路兵時等於 ep，否則 -1（重複局面只看這個） */
    epCapture: number;
    /** 半步計數：上次動兵或吃子之後走了幾個半步（五十步、七十五步規則） */
    halfmove: number;
    /** 回合數：從 1 開始，黑方走完加 1 */
    fullmove: number;
    /** 兩個國王的位置 [白, 黑]（快取，走棋時自動更新） */
    kings: Int8Array;
    /** Zobrist 雜湊（快取，走棋時自動更新；電腦的置換表與重複偵測用） */
    hashLo: number;
    hashHi: number;
}

export interface Move {
    from: number;
    to: number;
    /** 升變後的兵種（KNIGHT、BISHOP、ROOK、QUEEN） */
    promo?: number;
}

/** 存進資料庫的走法（只有數字，Firebase 存起來最省事） */
export interface StoredMove {
    f: number;
    t: number;
    p?: number;
}

export type MoveInput = Move | StoredMove;

export function toMove(m: MoveInput): Move {
    if ('from' in m) return m.promo ? { from: m.from, to: m.to, promo: m.promo } : { from: m.from, to: m.to };
    return m.p ? { from: m.f, to: m.t, promo: m.p } : { from: m.f, to: m.t };
}

export function toStored(m: Move): StoredMove {
    return m.promo ? { f: m.from, t: m.to, p: m.promo } : { f: m.from, t: m.to };
}

export const encodeMove = (m: Move) => m.from | (m.to << 6) | ((m.promo ?? 0) << 12);
export function decodeMove(code: number): Move {
    const promo = code >> 12;
    return promo ? { from: code & 63, to: (code >> 6) & 63, promo } : { from: code & 63, to: (code >> 6) & 63 };
}
export const sameMove = (a: Move, b: Move) => a.from === b.from && a.to === b.to && (a.promo ?? 0) === (b.promo ?? 0);

// ---------- 預先算好的走法表 ----------

/** 八個方向：0～3 直線與橫線（城堡），4～7 斜線（主教） */
const DIR_FILE = [0, 0, 1, -1, 1, -1, 1, -1];
const DIR_RANK = [1, -1, 0, 0, 1, 1, -1, -1];

/** 騎士從 sq 能到的格子 */
export const KNIGHT_STEPS: number[][] = [];
/** 國王從 sq 能到的格子 */
export const KING_STEPS: number[][] = [];
/** RAYS[sq * 8 + d]：從 sq 往方向 d 依序經過的格子 */
export const RAYS: number[][] = [];
/** PAWN_ATTACKS[color * 64 + sq]：color 的兵在 sq 時攻擊的格子 */
export const PAWN_ATTACKS: number[][] = [];
/** PAWN_ATTACKERS[color * 64 + sq]：color 的兵站在哪些格子會攻擊 sq */
export const PAWN_ATTACKERS: number[][] = [];

{
    const on = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
    for (let sq = 0; sq < 64; sq++) {
        const f = fileOf(sq);
        const r = rankOf(sq);
        KNIGHT_STEPS[sq] = [];
        for (const [df, dr] of [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]) {
            if (on(f + df, r + dr)) KNIGHT_STEPS[sq].push(squareAt(f + df, r + dr));
        }
        KING_STEPS[sq] = [];
        for (let d = 0; d < 8; d++) {
            if (on(f + DIR_FILE[d], r + DIR_RANK[d])) KING_STEPS[sq].push(squareAt(f + DIR_FILE[d], r + DIR_RANK[d]));
            const ray: number[] = [];
            for (let ff = f + DIR_FILE[d], rr = r + DIR_RANK[d]; on(ff, rr); ff += DIR_FILE[d], rr += DIR_RANK[d]) ray.push(squareAt(ff, rr));
            RAYS[sq * 8 + d] = ray;
        }
        for (let color = 0; color < 2; color++) {
            const rr = r + (color === WHITE ? 1 : -1);
            const out: number[] = [];
            if (on(f - 1, rr)) out.push(squareAt(f - 1, rr));
            if (on(f + 1, rr)) out.push(squareAt(f + 1, rr));
            PAWN_ATTACKS[color * 64 + sq] = out;
        }
    }
    for (let i = 0; i < 128; i++) PAWN_ATTACKERS[i] = [];
    for (let color = 0; color < 2; color++) {
        for (let sq = 0; sq < 64; sq++) for (const to of PAWN_ATTACKS[color * 64 + sq]) PAWN_ATTACKERS[color * 64 + to].push(sq);
    }
}

/** 有棋子從這一格走開或被吃時，還留得住的入堡權 */
const CASTLE_KEEP = new Int8Array(64).fill(15);
CASTLE_KEEP[4] = 15 & ~(CASTLE_WK | CASTLE_WQ); // e1
CASTLE_KEEP[0] = 15 & ~CASTLE_WQ; // a1
CASTLE_KEEP[7] = 15 & ~CASTLE_WK; // h1
CASTLE_KEEP[60] = 15 & ~(CASTLE_BK | CASTLE_BQ); // e8
CASTLE_KEEP[56] = 15 & ~CASTLE_BQ; // a8
CASTLE_KEEP[63] = 15 & ~CASTLE_BK; // h8

// ---------- 攻擊與將軍 ----------

/**
 * sq 是否受到 byColor 攻擊。被牽制的棋子照樣算攻擊（FIDE 3.1.3）。
 * 判斷國王能不能走到某格時，呼叫前要先把國王從原格拿走（X 光）；走完再檢查的做法自然會處理。
 */
export function isAttacked(board: Int8Array, sq: number, byColor: number): boolean {
    const pawn = (byColor << 3) | PAWN;
    const pawns = PAWN_ATTACKERS[byColor * 64 + sq];
    for (let i = 0; i < pawns.length; i++) if (board[pawns[i]] === pawn) return true;
    const knight = (byColor << 3) | KNIGHT;
    const knights = KNIGHT_STEPS[sq];
    for (let i = 0; i < knights.length; i++) if (board[knights[i]] === knight) return true;
    const king = (byColor << 3) | KING;
    const kings = KING_STEPS[sq];
    for (let i = 0; i < kings.length; i++) if (board[kings[i]] === king) return true;
    const queen = (byColor << 3) | QUEEN;
    const rook = (byColor << 3) | ROOK;
    const bishop = (byColor << 3) | BISHOP;
    for (let d = 0; d < 8; d++) {
        const ray = RAYS[sq * 8 + d];
        const slider = d < 4 ? rook : bishop;
        for (let i = 0; i < ray.length; i++) {
            const c = board[ray[i]];
            if (!c) continue;
            if (c === slider || c === queen) return true;
            break;
        }
    }
    return false;
}

/** 輪走方正被將軍 */
export const inCheck = (p: Position) => isAttacked(p.board, p.kings[p.side], p.side ^ 1);

/** 剛走完的那一方（side ^ 1）國王受攻擊：上一步不合法 */
export const leftInCheck = (p: Position) => isAttacked(p.board, p.kings[p.side ^ 1], p.side);

/** 正在將軍輪走方國王的棋子所在的格子（雙將時有兩個） */
export function checkers(p: Position): number[] {
    const out: number[] = [];
    const k = p.kings[p.side];
    const them = p.side ^ 1;
    for (let sq = 0; sq < 64; sq++) {
        const c = p.board[sq];
        if (c && colorOf(c) === them && attacksSquare(p.board, sq, k)) out.push(sq);
    }
    return out;
}

/** sq 上的棋子是否攻擊 target（依走法幾何與中間有沒有擋子） */
function attacksSquare(b: Int8Array, sq: number, target: number): boolean {
    const code = b[sq];
    const type = typeOf(code);
    if (type === PAWN) return PAWN_ATTACKS[colorOf(code) * 64 + sq].includes(target);
    if (type === KNIGHT) return KNIGHT_STEPS[sq].includes(target);
    if (type === KING) return KING_STEPS[sq].includes(target);
    for (let d = type === BISHOP ? 4 : 0; d < (type === ROOK ? 4 : 8); d++) {
        for (const s of RAYS[sq * 8 + d]) {
            if (s === target) return true;
            if (b[s]) break;
        }
    }
    return false;
}

// ---------- 走法產生 ----------

function slide(b: Int8Array, from: number, us: number, d0: number, d1: number, out: Int32Array, n: number, capturesOnly: boolean): number {
    for (let d = d0; d < d1; d++) {
        const ray = RAYS[from * 8 + d];
        for (let i = 0; i < ray.length; i++) {
            const to = ray[i];
            const t = b[to];
            if (!t) {
                if (!capturesOnly) out[n++] = from | (to << 6);
                continue;
            }
            if (t >> 3 !== us) out[n++] = from | (to << 6);
            break;
        }
    }
    return n;
}

/** 兵走到底線：升后在前（排序用），只要吃子時不產生低升變 */
function promotions(from: number, to: number, out: Int32Array, n: number, capturesOnly: boolean): number {
    const base = from | (to << 6);
    out[n++] = base | (QUEEN << 12);
    if (!capturesOnly) {
        out[n++] = base | (KNIGHT << 12);
        out[n++] = base | (ROOK << 12);
        out[n++] = base | (BISHOP << 12);
    }
    return n;
}

/**
 * 輪走方的偽合法走法（還沒檢查走完會不會讓自己的國王被攻擊），寫進 out[start…]，回傳寫完的位置。
 * 入堡在這裡就完整檢查（被將軍、經過或落點受攻擊都不產生）。
 * capturesOnly：只要吃子與升后（電腦的靜態搜尋用）。
 */
export function pseudoMoves(p: Position, out: Int32Array, start = 0, capturesOnly = false): number {
    const b = p.board;
    const us = p.side;
    const them = us ^ 1;
    let n = start;
    const fwd = us === WHITE ? 8 : -8;
    const startRank = us === WHITE ? 1 : 6;
    const lastRank = us === WHITE ? 6 : 1; // 兵在這條橫線，下一步就升變
    for (let from = 0; from < 64; from++) {
        const code = b[from];
        if (!code || code >> 3 !== us) continue;
        switch (code & 7) {
            case PAWN: {
                const r = from >> 3;
                const to1 = from + fwd;
                if (!b[to1]) {
                    if (r === lastRank) n = promotions(from, to1, out, n, capturesOnly);
                    else if (!capturesOnly) {
                        out[n++] = from | (to1 << 6);
                        if (r === startRank && !b[to1 + fwd]) out[n++] = from | ((to1 + fwd) << 6);
                    }
                }
                const caps = PAWN_ATTACKS[us * 64 + from];
                for (let i = 0; i < caps.length; i++) {
                    const to = caps[i];
                    const t = b[to];
                    if (t ? t >> 3 === them : to === p.ep) {
                        if (r === lastRank) n = promotions(from, to, out, n, capturesOnly);
                        else out[n++] = from | (to << 6);
                    }
                }
                break;
            }
            case KNIGHT: {
                const steps = KNIGHT_STEPS[from];
                for (let i = 0; i < steps.length; i++) {
                    const t = b[steps[i]];
                    if (t ? t >> 3 === them : !capturesOnly) out[n++] = from | (steps[i] << 6);
                }
                break;
            }
            case BISHOP:
                n = slide(b, from, us, 4, 8, out, n, capturesOnly);
                break;
            case ROOK:
                n = slide(b, from, us, 0, 4, out, n, capturesOnly);
                break;
            case QUEEN:
                n = slide(b, from, us, 0, 8, out, n, capturesOnly);
                break;
            case KING: {
                const steps = KING_STEPS[from];
                for (let i = 0; i < steps.length; i++) {
                    const t = b[steps[i]];
                    if (t ? t >> 3 === them : !capturesOnly) out[n++] = from | (steps[i] << 6);
                }
                if (!capturesOnly && p.castling) n = castlingMoves(p, from, out, n);
                break;
            }
        }
    }
    return n;
}

/** 入堡：權利還在、中間全空、國王沒被將軍、經過與落點都沒被攻擊 */
function castlingMoves(p: Position, from: number, out: Int32Array, n: number): number {
    const b = p.board;
    const us = p.side;
    const home = us === WHITE ? 4 : 60;
    if (from !== home) return n;
    const them = us ^ 1;
    const short = us === WHITE ? CASTLE_WK : CASTLE_BK;
    const long = us === WHITE ? CASTLE_WQ : CASTLE_BQ;
    if (!(p.castling & (short | long)) || isAttacked(b, home, them)) return n;
    if (p.castling & short && !b[home + 1] && !b[home + 2] && !isAttacked(b, home + 1, them) && !isAttacked(b, home + 2, them)) {
        out[n++] = home | ((home + 2) << 6);
    }
    // 長易位：b 線要空，但國王不經過 b 線，所以不用檢查 b 線有沒有被攻擊
    if (p.castling & long && !b[home - 1] && !b[home - 2] && !b[home - 3] && !isAttacked(b, home - 1, them) && !isAttacked(b, home - 2, them)) {
        out[n++] = home | ((home - 2) << 6);
    }
    return n;
}

// ---------- 走一步、退一步 ----------

/** 輪走方此刻能不能合法吃過路兵（吃了不會讓自己的國王被攻擊，包含橫線牽制） */
function canCaptureEnPassant(p: Position): boolean {
    const ep = p.ep;
    if (ep < 0) return false;
    const b = p.board;
    const us = p.side;
    const pawn = (us << 3) | PAWN;
    const victimSq = ep + (us === WHITE ? -8 : 8);
    const victim = b[victimSq];
    const from = PAWN_ATTACKERS[us * 64 + ep];
    for (let i = 0; i < from.length; i++) {
        const s = from[i];
        if (b[s] !== pawn) continue;
        b[s] = EMPTY;
        b[victimSq] = EMPTY;
        b[ep] = pawn;
        const ok = !isAttacked(b, p.kings[us], us ^ 1);
        b[s] = pawn;
        b[victimSq] = victim;
        b[ep] = EMPTY;
        if (ok) return true;
    }
    return false;
}

/**
 * 走一步（直接改 p，含雜湊、入堡權、過路兵、半步計數、回合數），回傳 unmakeMove 要用的資料。
 * 不檢查合不合法：偽合法走法走完後用 leftInCheck 檢查。
 */
export function makeMove(p: Position, move: number): number {
    const b = p.board;
    const from = move & 63;
    const to = (move >> 6) & 63;
    const promo = move >> 12;
    const piece = b[from];
    const type = piece & 7;
    const us = p.side;
    let captured = b[to];
    const undo = (p.castling << 4) | ((p.ep + 1) << 8) | (p.epCapture >= 0 ? 1 << 15 : 0) | (p.halfmove << 16);
    let lo = p.hashLo ^ Z_SIDE_LO ^ Z_CASTLE_LO[p.castling];
    let hi = p.hashHi ^ Z_SIDE_HI ^ Z_CASTLE_HI[p.castling];
    if (p.epCapture >= 0) {
        lo ^= Z_EP_LO[p.epCapture & 7];
        hi ^= Z_EP_HI[p.epCapture & 7];
    }
    lo ^= Z_PIECE_LO[piece * 64 + from];
    hi ^= Z_PIECE_HI[piece * 64 + from];
    b[from] = EMPTY;
    if (captured) {
        lo ^= Z_PIECE_LO[captured * 64 + to];
        hi ^= Z_PIECE_HI[captured * 64 + to];
    } else if (type === PAWN && to === p.ep) {
        // 吃過路兵：被吃的兵不在落點上，在落點後面一格
        const capSq = to + (us === WHITE ? -8 : 8);
        captured = b[capSq];
        b[capSq] = EMPTY;
        lo ^= Z_PIECE_LO[captured * 64 + capSq];
        hi ^= Z_PIECE_HI[captured * 64 + capSq];
    }
    const placed = promo ? (us << 3) | promo : piece;
    b[to] = placed;
    lo ^= Z_PIECE_LO[placed * 64 + to];
    hi ^= Z_PIECE_HI[placed * 64 + to];
    if (type === KING) {
        p.kings[us] = to;
        if (to - from === 2 || from - to === 2) {
            // 入堡：城堡越過國王，停在國王經過的那一格
            const rookFrom = to > from ? from + 3 : from - 4;
            const rookTo = to > from ? from + 1 : from - 1;
            const rook = b[rookFrom];
            b[rookFrom] = EMPTY;
            b[rookTo] = rook;
            lo ^= Z_PIECE_LO[rook * 64 + rookFrom] ^ Z_PIECE_LO[rook * 64 + rookTo];
            hi ^= Z_PIECE_HI[rook * 64 + rookFrom] ^ Z_PIECE_HI[rook * 64 + rookTo];
        }
    }
    p.castling &= CASTLE_KEEP[from] & CASTLE_KEEP[to];
    lo ^= Z_CASTLE_LO[p.castling];
    hi ^= Z_CASTLE_HI[p.castling];
    p.ep = type === PAWN && (to - from === 16 || from - to === 16) ? (from + to) >> 1 : -1;
    p.epCapture = -1;
    p.halfmove = type === PAWN || captured ? 0 : p.halfmove + 1;
    if (us === BLACK) p.fullmove++;
    p.side = us ^ 1;
    if (p.ep >= 0 && canCaptureEnPassant(p)) {
        p.epCapture = p.ep;
        lo ^= Z_EP_LO[p.ep & 7];
        hi ^= Z_EP_HI[p.ep & 7];
    }
    p.hashLo = lo;
    p.hashHi = hi;
    return undo | captured;
}

/** 退回 makeMove 走的那一步 */
export function unmakeMove(p: Position, move: number, undo: number): void {
    const b = p.board;
    const from = move & 63;
    const to = (move >> 6) & 63;
    const promo = move >> 12;
    const us = p.side ^ 1;
    const captured = undo & 15;
    const castling = (undo >> 4) & 15;
    const ep = ((undo >> 8) & 127) - 1;
    const epCapture = undo & (1 << 15) ? ep : -1;
    let lo = p.hashLo ^ Z_SIDE_LO ^ Z_CASTLE_LO[p.castling] ^ Z_CASTLE_LO[castling];
    let hi = p.hashHi ^ Z_SIDE_HI ^ Z_CASTLE_HI[p.castling] ^ Z_CASTLE_HI[castling];
    if (p.epCapture >= 0) {
        lo ^= Z_EP_LO[p.epCapture & 7];
        hi ^= Z_EP_HI[p.epCapture & 7];
    }
    if (epCapture >= 0) {
        lo ^= Z_EP_LO[epCapture & 7];
        hi ^= Z_EP_HI[epCapture & 7];
    }
    const placed = b[to];
    const piece = promo ? (us << 3) | PAWN : placed;
    lo ^= Z_PIECE_LO[placed * 64 + to] ^ Z_PIECE_LO[piece * 64 + from];
    hi ^= Z_PIECE_HI[placed * 64 + to] ^ Z_PIECE_HI[piece * 64 + from];
    b[from] = piece;
    b[to] = EMPTY;
    if (captured) {
        const capSq = (piece & 7) === PAWN && to === ep ? to + (us === WHITE ? -8 : 8) : to;
        b[capSq] = captured;
        lo ^= Z_PIECE_LO[captured * 64 + capSq];
        hi ^= Z_PIECE_HI[captured * 64 + capSq];
    }
    if ((piece & 7) === KING) {
        p.kings[us] = from;
        if (to - from === 2 || from - to === 2) {
            const rookFrom = to > from ? from + 3 : from - 4;
            const rookTo = to > from ? from + 1 : from - 1;
            const rook = b[rookTo];
            b[rookTo] = EMPTY;
            b[rookFrom] = rook;
            lo ^= Z_PIECE_LO[rook * 64 + rookFrom] ^ Z_PIECE_LO[rook * 64 + rookTo];
            hi ^= Z_PIECE_HI[rook * 64 + rookFrom] ^ Z_PIECE_HI[rook * 64 + rookTo];
        }
    }
    p.castling = castling;
    p.ep = ep;
    p.epCapture = epCapture;
    p.halfmove = undo >>> 16;
    if (us === BLACK) p.fullmove--;
    p.side = us;
    p.hashLo = lo;
    p.hashHi = hi;
}

/** 空著（電腦搜尋的空著裁剪用）：只換輪走方、清掉過路兵；半步計數暫時歸零，重複局面不會往空著之前比 */
export function makeNullMove(p: Position): number {
    const undo = (p.ep + 1) | (p.epCapture >= 0 ? 128 : 0) | (p.halfmove << 8);
    p.hashLo ^= Z_SIDE_LO;
    p.hashHi ^= Z_SIDE_HI;
    if (p.epCapture >= 0) {
        p.hashLo ^= Z_EP_LO[p.epCapture & 7];
        p.hashHi ^= Z_EP_HI[p.epCapture & 7];
    }
    p.ep = -1;
    p.epCapture = -1;
    p.halfmove = 0;
    p.side ^= 1;
    return undo;
}

export function unmakeNullMove(p: Position, undo: number): void {
    p.side ^= 1;
    p.ep = (undo & 127) - 1;
    p.epCapture = undo & 128 ? p.ep : -1;
    p.halfmove = undo >> 8;
    p.hashLo ^= Z_SIDE_LO;
    p.hashHi ^= Z_SIDE_HI;
    if (p.epCapture >= 0) {
        p.hashLo ^= Z_EP_LO[p.epCapture & 7];
        p.hashHi ^= Z_EP_HI[p.epCapture & 7];
    }
}

/** 從頭算雜湊（讀 FEN 時用；測試也用來核對逐步更新的結果） */
export function computeHash(p: Position): [number, number] {
    let lo = 0;
    let hi = 0;
    for (let sq = 0; sq < 64; sq++) {
        const c = p.board[sq];
        if (c) {
            lo ^= Z_PIECE_LO[c * 64 + sq];
            hi ^= Z_PIECE_HI[c * 64 + sq];
        }
    }
    lo ^= Z_CASTLE_LO[p.castling];
    hi ^= Z_CASTLE_HI[p.castling];
    if (p.epCapture >= 0) {
        lo ^= Z_EP_LO[p.epCapture & 7];
        hi ^= Z_EP_HI[p.epCapture & 7];
    }
    if (p.side === BLACK) {
        lo ^= Z_SIDE_LO;
        hi ^= Z_SIDE_HI;
    }
    return [lo, hi];
}

export function clonePosition(p: Position): Position {
    return { ...p, board: new Int8Array(p.board), kings: new Int8Array(p.kings) };
}

// ---------- FEN ----------

const LETTER_TYPE: Record<string, number> = { p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING };
const TYPE_LETTER = ['', 'p', 'n', 'b', 'r', 'q', 'k'];

/**
 * 讀 FEN（白方大寫）。後兩欄可以省略（預設 0 1）。格式不對、少了國王、兵在底線、
 * 不是輪走方的國王正被將軍時丟出錯誤；和棋子位置對不上的入堡權與過路兵格直接忽略。
 */
export function parseFen(fen: string): Position {
    const [placement = '', sideText = 'w', castleText = '-', epText = '-', halfText = '0', fullText = '1'] = fen.trim().split(/\s+/);
    const rows = placement.split('/');
    if (rows.length !== 8) throw new Error(`FEN 應該有 8 條橫線：${fen}`);
    const board = new Int8Array(64);
    const kings = new Int8Array([-1, -1]);
    rows.forEach((row, i) => {
        const rank = 7 - i;
        let file = 0;
        for (const ch of row) {
            if (ch >= '1' && ch <= '8') {
                file += Number(ch);
                continue;
            }
            const type = LETTER_TYPE[ch.toLowerCase()];
            if (!type || file > 7) throw new Error(`FEN 有看不懂的棋子：${fen}`);
            const color = ch === ch.toLowerCase() ? BLACK : WHITE;
            if (type === PAWN && (rank === 0 || rank === 7)) throw new Error(`兵不能在第 1 或第 8 橫線：${fen}`);
            if (type === KING) {
                if (kings[color] >= 0) throw new Error(`FEN 有兩個同色的國王：${fen}`);
                kings[color] = squareAt(file, rank);
            }
            board[squareAt(file, rank)] = pieceCode(color, type);
            file++;
        }
        if (file !== 8) throw new Error(`FEN 第 ${rank + 1} 橫線不是 8 格：${fen}`);
    });
    if (kings[WHITE] < 0 || kings[BLACK] < 0) throw new Error(`FEN 缺少國王：${fen}`);
    if (sideText !== 'w' && sideText !== 'b') throw new Error(`FEN 的輪走方應該是 w 或 b：${fen}`);
    const side = sideText === 'b' ? BLACK : WHITE;

    let castling = 0;
    if (castleText !== '-') {
        for (const ch of castleText) {
            const bit = 'KQkq'.indexOf(ch);
            if (bit < 0) throw new Error(`FEN 的入堡權看不懂：${fen}`);
            castling |= 1 << bit;
        }
    }
    const has = (sq: number, color: number, type: number) => board[sq] === pieceCode(color, type);
    if (!has(4, WHITE, KING) || !has(7, WHITE, ROOK)) castling &= ~CASTLE_WK;
    if (!has(4, WHITE, KING) || !has(0, WHITE, ROOK)) castling &= ~CASTLE_WQ;
    if (!has(60, BLACK, KING) || !has(63, BLACK, ROOK)) castling &= ~CASTLE_BK;
    if (!has(60, BLACK, KING) || !has(56, BLACK, ROOK)) castling &= ~CASTLE_BQ;

    let ep = -1;
    if (epText !== '-') {
        const sq = parseSquare(epText);
        if (sq < 0) throw new Error(`FEN 的過路兵格看不懂：${fen}`);
        const behind = side === WHITE ? -8 : 8; // 剛走雙步的兵在過路兵格後面一格
        if (rankOf(sq) === (side === WHITE ? 5 : 2) && !board[sq] && !board[sq - behind] && has(sq + behind, side ^ 1, PAWN)) ep = sq;
    }
    const halfmove = Math.min(9999, Math.max(0, parseInt(halfText, 10) || 0));
    const fullmove = Math.min(99999, Math.max(1, parseInt(fullText, 10) || 1));
    const p: Position = { board, side, castling, ep, epCapture: -1, halfmove, fullmove, kings, hashLo: 0, hashHi: 0 };
    if (isAttacked(board, kings[side ^ 1], side)) throw new Error(`不是輪走方的國王正被將軍，局面不合法：${fen}`);
    if (canCaptureEnPassant(p)) p.epCapture = ep;
    [p.hashLo, p.hashHi] = computeHash(p);
    return p;
}

function placementOf(board: Int8Array): string {
    const rows: string[] = [];
    for (let r = 7; r >= 0; r--) {
        let row = '';
        let gap = 0;
        for (let f = 0; f < 8; f++) {
            const code = board[squareAt(f, r)];
            if (!code) {
                gap++;
                continue;
            }
            if (gap) row += gap;
            gap = 0;
            const letter = TYPE_LETTER[typeOf(code)];
            row += colorOf(code) === WHITE ? letter.toUpperCase() : letter;
        }
        if (gap) row += gap;
        rows.push(row);
    }
    return rows.join('/');
}

function castlingText(castling: number): string {
    let s = '';
    if (castling & CASTLE_WK) s += 'K';
    if (castling & CASTLE_WQ) s += 'Q';
    if (castling & CASTLE_BK) s += 'k';
    if (castling & CASTLE_BQ) s += 'q';
    return s || '-';
}

/** 標準 FEN（過路兵格在每次雙步之後都寫，和 PGN 規範一樣） */
export function toFen(p: Position): string {
    return `${placementOf(p.board)} ${p.side === WHITE ? 'w' : 'b'} ${castlingText(p.castling)} ${p.ep >= 0 ? squareName(p.ep) : '-'} ${p.halfmove} ${p.fullmove}`;
}

/**
 * 重複局面比對用的局面鍵（FIDE 9.2.3）：棋子配置＋輪走方＋四項入堡權＋過路兵格。
 * 過路兵格只有在輪走方此刻真的能合法吃過路兵時才算；半步計數、回合數不算。
 */
export function repetitionKey(p: Position): string {
    return `${placementOf(p.board)} ${p.side === WHITE ? 'w' : 'b'} ${castlingText(p.castling)} ${p.epCapture >= 0 ? squareName(p.epCapture) : '-'}`;
}

// ---------- 合法走法 ----------

/** 所有合法走法 */
export function legalMoves(p: Position): Move[] {
    const q = clonePosition(p);
    const buf = new Int32Array(MAX_MOVES);
    const n = pseudoMoves(q, buf);
    const out: Move[] = [];
    for (let i = 0; i < n; i++) {
        const undo = makeMove(q, buf[i]);
        if (!leftInCheck(q)) out.push(decodeMove(buf[i]));
        unmakeMove(q, buf[i], undo);
    }
    return out;
}

/** 某一格棋子的合法走法（不是輪走方的棋子回傳空陣列） */
export function legalMovesFrom(p: Position, from: number): Move[] {
    const code = p.board[from];
    if (!code || colorOf(code) !== p.side) return [];
    return legalMoves(p).filter(m => m.from === from);
}

/** 輪走方至少有一步合法走法 */
export function hasLegalMove(p: Position): boolean {
    const q = clonePosition(p);
    const buf = new Int32Array(MAX_MOVES);
    const n = pseudoMoves(q, buf);
    for (let i = 0; i < n; i++) {
        const undo = makeMove(q, buf[i]);
        const ok = !leftInCheck(q);
        unmakeMove(q, buf[i], undo);
        if (ok) return true;
    }
    return false;
}

/** 這一步完全合法（升變一定要指定棋子，不是升變就不能帶 promo） */
export function isLegal(p: Position, m: Move): boolean {
    if (!validSquare(m.from) || !validSquare(m.to)) return false;
    return legalMoves(p).some(x => sameMove(x, m));
}

const validSquare = (sq: number) => Number.isInteger(sq) && sq >= 0 && sq < 64;

/** 走一步，回傳新的局面（原局面不變）。不檢查合不合法，呼叫前先用 isLegal 或 whyIllegal 確認 */
export function applyMove(p: Position, m: Move): Position {
    const q = clonePosition(p);
    makeMove(q, encodeMove(m));
    return q;
}

/** 這一步吃掉的棋子代碼（含吃過路兵）；沒有吃子回傳 0 */
export function capturedPiece(p: Position, m: Move): number {
    const target = p.board[m.to];
    if (target) return target;
    if (typeOf(p.board[m.from]) === PAWN && m.to === p.ep) return pieceCode(p.side ^ 1, PAWN);
    return EMPTY;
}

/** 兵走到底線：介面要先讓玩家選升變的棋子 */
export function isPromotion(p: Position, from: number, to: number): boolean {
    const code = p.board[from];
    return typeOf(code) === PAWN && rankOf(to) === (colorOf(code) === WHITE ? 7 : 0);
}

/** 入堡的走法（國王走兩格） */
export function isCastling(p: Position, m: Move): boolean {
    return typeOf(p.board[m.from]) === KING && Math.abs(m.to - m.from) === 2;
}

/** 吃過路兵的走法 */
export function isEnPassant(p: Position, m: Move): boolean {
    return typeOf(p.board[m.from]) === PAWN && m.to === p.ep && fileOf(m.from) !== fileOf(m.to);
}

/**
 * 把玩家在介面上的操作轉成走法：國王拖到自己原位的城堡上，解讀成往那一側入堡（國王走兩格）。
 * 其他情況照原樣。回傳的走法還要再檢查合不合法。
 */
export function userMove(p: Position, from: number, to: number, promo?: number): Move {
    const code = p.board[from];
    const home = p.side === WHITE ? 4 : 60;
    if (code === pieceCode(p.side, KING) && from === home && p.board[to] === pieceCode(p.side, ROOK)) {
        if (to === home + 3) return { from, to: home + 2 };
        if (to === home - 4) return { from, to: home - 2 };
    }
    return promo ? { from, to, promo } : { from, to };
}

/**
 * 預走：輪到對方時，from 上自己的棋子在「對方某一種可能的回應之後」能合法走到的格子。
 * 實際送出前，對方走完還要在新局面重新檢查一次。
 */
export function premoveTargets(p: Position, from: number): number[] {
    const code = p.board[from];
    if (!code || colorOf(code) === p.side) return [];
    const targets = new Set<number>();
    for (const reply of legalMoves(p)) {
        const q = applyMove(p, reply);
        if (q.board[from] !== code) continue;
        for (const m of legalMovesFrom(q, from)) targets.add(m.to);
    }
    return [...targets].sort((a, b) => a - b);
}

// ---------- 不合法的原因（給玩家看） ----------

const FULL_NAMES = ['', '兵', '騎士', '主教', '城堡', '皇后', '國王'];

/** 為什麼不能這樣走（介面閃一下的短句）；合法回傳 null */
export function whyIllegal(p: Position, m: Move): string | null {
    if (!validSquare(m.from) || !validSquare(m.to) || m.from === m.to) return '不能這樣走';
    const b = p.board;
    const code = b[m.from];
    if (!code) return '那一格沒有棋子';
    if (colorOf(code) !== p.side) return '這不是你的棋子';
    const type = typeOf(code);
    const us = p.side;
    const promoting = isPromotion(p, m.from, m.to);
    if (m.promo !== undefined && m.promo !== null) {
        if (!promoting) return '只有走到底線的兵才能升變';
        if (m.promo !== QUEEN && m.promo !== ROOK && m.promo !== BISHOP && m.promo !== KNIGHT) return '只能升變為皇后、城堡、主教或騎士';
    }
    const backRank = us === WHITE ? 0 : 7;
    if (type === KING && rankOf(m.from) === backRank && rankOf(m.to) === backRank && Math.abs(m.to - m.from) === 2) {
        const reason = castlingProblem(p, m.from, m.to);
        if (reason !== null) return reason || null;
    }
    const target = b[m.to];
    if (target && colorOf(target) === us) return '不能吃自己的棋子';
    const buf = new Int32Array(MAX_MOVES);
    const n = pseudoMoves(p, buf);
    let found = false;
    for (let i = 0; i < n && !found; i++) found = (buf[i] & 63) === m.from && ((buf[i] >> 6) & 63) === m.to;
    if (!found) return shapeProblem(p, m.from, m.to);
    if (promoting && !m.promo) return '兵走到底線，要選擇升變的棋子';
    const q = applyMove(p, promoting ? m : { from: m.from, to: m.to });
    if (!leftInCheck(q)) return null;
    if (type === KING) {
        const other = p.kings[us ^ 1];
        if (Math.max(Math.abs(fileOf(other) - fileOf(m.to)), Math.abs(rankOf(other) - rankOf(m.to))) <= 1) return '兩個國王不能相鄰';
        return '國王不能走到被攻擊的格子';
    }
    const attackers = checkers(p).length;
    if (attackers >= 2) return '雙將時只能移動國王';
    if (attackers === 1) return '正被將軍，這步沒有解除將軍';
    return '這步走完國王會被將軍（這顆棋子被牽制）';
}

/**
 * 國王在原位往旁邊走兩格（入堡）的問題；回傳 '' 表示入堡合法，null 表示這不是入堡的形狀。
 */
function castlingProblem(p: Position, from: number, to: number): string | null {
    const us = p.side;
    const home = us === WHITE ? 4 : 60;
    if (from !== home) return '國王已經動過，不能入堡';
    const short = to > from;
    const right = us === WHITE ? (short ? CASTLE_WK : CASTLE_WQ) : short ? CASTLE_BK : CASTLE_BQ;
    if (!(p.castling & right)) {
        const corner = short ? home + 3 : home - 4;
        if (p.board[corner] !== pieceCode(us, ROOK)) return '城堡不在原位，不能入堡';
        return '國王或城堡已經動過，不能入堡';
    }
    const between = short ? [home + 1, home + 2] : [home - 1, home - 2, home - 3];
    if (between.some(sq => p.board[sq])) return '國王和城堡之間有棋子，不能入堡';
    const them = us ^ 1;
    if (isAttacked(p.board, home, them)) return '被將軍時不能入堡';
    if (isAttacked(p.board, short ? home + 1 : home - 1, them)) return '入堡的路徑被攻擊';
    if (isAttacked(p.board, to, them)) return '入堡後國王會被將軍';
    return '';
}

/** 棋子走法的形狀不對（或被擋住）的說明 */
function shapeProblem(p: Position, from: number, to: number): string {
    const b = p.board;
    const code = b[from];
    const type = typeOf(code);
    const us = colorOf(code);
    const df = fileOf(to) - fileOf(from);
    const dr = rankOf(to) - rankOf(from);
    const name = FULL_NAMES[type];
    switch (type) {
        case PAWN: {
            const ahead = us === WHITE ? dr : -dr;
            if (ahead <= 0) return '兵只能往前走';
            if (df === 0) {
                if (b[to]) return '兵不能直走吃子';
                if (ahead === 2) return rankOf(from) === (us === WHITE ? 1 : 6) ? '中間有棋子擋住' : '兵只有第一步可以走兩格';
                return '兵不能這樣走';
            }
            if (Math.abs(df) === 1 && ahead === 1) {
                const beside = b[from + df];
                if (beside === pieceCode(us ^ 1, PAWN) && rankOf(from) === (us === WHITE ? 4 : 3)) return '吃過路兵只能在對方的兵剛走兩格之後立刻進行';
                return '兵只能斜吃對方的棋子';
            }
            return '兵不能這樣走';
        }
        case KNIGHT:
            return '騎士只能走「日」字';
        case KING:
            return '國王一次只能走一格';
        default: {
            const straight = df === 0 || dr === 0;
            const diagonal = Math.abs(df) === Math.abs(dr);
            const shapeOk = type === ROOK ? straight : type === BISHOP ? diagonal : straight || diagonal;
            return shapeOk ? '中間有棋子擋住' : `${name}不能這樣走`;
        }
    }
}

// ---------- 勝負與和棋 ----------

/** 被將死：正被將軍，而且沒有任何合法走法 */
export const isCheckmate = (p: Position) => inCheck(p) && !hasLegalMove(p);
/** 逼和：沒有被將軍，但沒有任何合法走法 */
export const isStalemate = (p: Position) => !inCheck(p) && !hasLegalMove(p);

/**
 * 死局自動判和（規格 §4.6）：
 * 1. 除了兩個國王，全盤最多只有一個主教或一個騎士；
 * 2. 全盤只有國王與主教（數量不限、哪一方都可以），而且所有主教都在同一種顏色的格上。
 */
export function insufficientMaterial(board: Int8Array): boolean {
    let minors = 0;
    let knights = 0;
    let light = 0;
    let dark = 0;
    for (let sq = 0; sq < 64; sq++) {
        const c = board[sq];
        if (!c) continue;
        const t = typeOf(c);
        if (t === KING) continue;
        if (t === KNIGHT) {
            knights++;
            minors++;
        } else if (t === BISHOP) {
            minors++;
            if (isLightSquare(sq)) light++;
            else dark++;
        } else return false; // 兵、城堡、皇后
    }
    if (minors <= 1) return true;
    return knights === 0 && (light === 0 || dark === 0);
}

/**
 * color 這一方的子力有沒有可能將死對方（規格 §4.5 的子力規則，同 Lichess）。沒有將死能力 ⇔ 下列任一成立：
 * (a) 只剩國王；
 * (b) 只剩國王加恰好一個騎士，而且對方只有國王與皇后（皇后 0 個或任意多個）；
 * (c) 只剩國王加主教（一個或多個），全盤（雙方合計）的主教都在同一種顏色的格上，而且對方沒有騎士也沒有兵。
 */
export function hasMatingMaterial(board: Int8Array, color: number): boolean {
    let knights = 0;
    let bishops = 0;
    let others = 0;
    let oppKnights = 0;
    let oppPawns = 0;
    let oppNotQueen = 0;
    let light = 0;
    let dark = 0;
    for (let sq = 0; sq < 64; sq++) {
        const c = board[sq];
        if (!c) continue;
        const t = typeOf(c);
        if (t === KING) continue;
        if (t === BISHOP) {
            if (isLightSquare(sq)) light++;
            else dark++;
        }
        if (colorOf(c) === color) {
            if (t === KNIGHT) knights++;
            else if (t === BISHOP) bishops++;
            else others++;
        } else {
            if (t === KNIGHT) oppKnights++;
            if (t === PAWN) oppPawns++;
            if (t !== QUEEN) oppNotQueen++;
        }
    }
    if (knights + bishops + others === 0) return false;
    if (others === 0 && bishops === 0 && knights === 1 && oppNotQueen === 0) return false;
    if (others === 0 && knights === 0 && (light === 0 || dark === 0) && oppKnights === 0 && oppPawns === 0) return false;
    return true;
}

/**
 * 超時、認輸、棄賽時，winner 這一方還有沒有可能將死對方（規格 §4.5）：
 * 先看子力規則；如果正輪到輸的一方走，再做一步前瞻：輸方的每一步合法走法走完後，
 * 都是「將死了 winner」「winner 被逼和」或「winner 依子力規則沒有將死能力」其中之一，就判和。
 * 回傳 true → winner 勝；false → 和棋。
 */
export function canMate(p: Position, winner: number): boolean {
    if (!hasMatingMaterial(p.board, winner)) return false;
    if (p.side === winner) return true;
    const moves = legalMoves(p);
    if (moves.length === 0) return true;
    for (const m of moves) {
        const q = applyMove(p, m);
        if (!hasLegalMove(q)) continue; // winner 被將死或被逼和
        if (hasMatingMaterial(q.board, winner)) return true;
    }
    return false;
}

/** 原因代碼與規格 §3.12 相同 */
export type ChessEndReason = 'checkmate' | 'stalemate' | 'insufficient' | 'threefold' | 'fifty' | 'fivefold' | 'seventyfive';

export interface ChessEnd {
    reason: ChessEndReason;
    /** 勝方（只有將死才有）；和棋是 null */
    winner: number | null;
}

/** 現在這個局面（positions 的最後一個）在整盤棋裡出現第幾次；開局局面算第 1 次 */
export function repetitionCount(positions: Position[]): number {
    const last = positions.length - 1;
    if (last < 0) return 0;
    const p = positions[last];
    const key = repetitionKey(p);
    let n = 0;
    // 動兵或吃子之前的局面不可能再出現，只要往回比半步計數那麼多
    const first = Math.max(0, last - p.halfmove);
    for (let i = last; i >= first; i--) if (positions[i].side === p.side && repetitionKey(positions[i]) === key) n++;
    return n;
}

/**
 * 走完一步之後，依規格 §4.4 的順序判定對局是否自動結束：
 * 將死 → 逼和 → 死局 → 三次重複 → 五十步 →（五次重複 → 七十五步）。
 * positions：開局到現在的每個局面（第 0 個是開局，最後一個是現在），用 replayGame 取得。
 * autoDraw = false 是選配的「宣告模式」：三次重複與五十步不自動結束，只檢查五次重複與七十五步。
 */
export function gameEnd(positions: Position[], autoDraw = true): ChessEnd | null {
    const p = positions[positions.length - 1];
    if (!hasLegalMove(p)) return inCheck(p) ? { reason: 'checkmate', winner: p.side ^ 1 } : { reason: 'stalemate', winner: null };
    if (insufficientMaterial(p.board)) return { reason: 'insufficient', winner: null };
    const reps = repetitionCount(positions);
    if (autoDraw && reps >= 3) return { reason: 'threefold', winner: null };
    if (autoDraw && p.halfmove >= FIFTY_MOVE_PLIES) return { reason: 'fifty', winner: null };
    if (reps >= 5) return { reason: 'fivefold', winner: null };
    if (p.halfmove >= SEVENTY_FIVE_MOVE_PLIES) return { reason: 'seventyfive', winner: null };
    return null;
}

/**
 * 從開局局面依序走完棋譜，回傳每一步之後的局面（第 0 個是開局）。
 * 棋譜裡有不合法的走法時丟出錯誤（資料壞掉了）。
 */
export function replayGame(startFen: string, moves: MoveInput[]): Position[] {
    const out = [parseFen(startFen)];
    moves.forEach((input, i) => {
        const m = toMove(input);
        const p = out[out.length - 1];
        if (!isLegal(p, m)) throw new Error(`棋譜第 ${i + 1} 個半步不合法：${squareName(m.from)}${squareName(m.to)}`);
        out.push(applyMove(p, m));
    });
    return out;
}

/** 正被將軍的國王所在的格子（介面標紅用）；沒有被將軍回傳 -1 */
export const checkedKing = (p: Position) => (inCheck(p) ? p.kings[p.side] : -1);
