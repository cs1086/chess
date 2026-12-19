/*
 * 圍棋的一盤棋（純函式）：落子、提子、禁著點（不能自殺）、全局同形禁止（PSK）、虛手。
 *
 * 局面完全由「棋盤大小、讓子數、著手列表（加上恢復對局的時間點）」決定：replay() 從資料庫存的資料重建局面，
 * 斷線重連、悔棋、電腦都用同一套程式算出一樣的結果。著手列表裡的點是 y * n + x，虛手是 PASS（-1）；
 * 顏色由先後手輪流決定（讓 2 子以上白先），所以不用另外存。
 * 數子階段有爭議而恢復對局時（resume），要另外存「當時的著手數」，replay() 才知道連續虛手已經歸零。
 *
 * 落子流程（規格 §3.2）：輪到的一方、空點 → 放子 → 先提掉沒氣的對方棋串 → 自己沒氣就是自殺（禁著點）
 * → 新盤面不得與本局任何先前盤面相同（含開局局面；不論輪到誰）。虛手不改變盤面，也不加入歷史。
 */
import { BLACK, EMPTY, PASS, WHITE, boardFromString, boardToString, emptyBoard, firstColor, handicapPoints, neighbors, normalizeHandicap, other, type Stone } from './rules';
import { hashHi, hashLo, hashOfBoard, joinHash, zobrist } from './zobrist';

export interface GoPosition {
    readonly size: number;
    /** 0 分先、1 讓先、2–9 讓 N 子 */
    readonly handicap: number;
    /** 盤面：'.' 空、'b' 黑、'w' 白；索引 y * size + x */
    readonly board: string;
    /** 下一手的顏色 */
    readonly next: Stone;
    /** 開局到現在的著手（點；PASS 是虛手） */
    readonly moves: readonly number[];
    /** 結尾連續虛手的次數（恢復對局時歸零）：到 2 就該進入數子階段 */
    readonly passes: number;
    /** 恢復對局的時間點：當時的著手數（moves.length），由小到大。數子階段是第 resumes.length + 1 次 */
    readonly resumes: readonly number[];
    /** 黑方提掉的白子數 */
    readonly blackCaptures: number;
    /** 白方提掉的黑子數 */
    readonly whiteCaptures: number;
    /** 上一手提掉的子（畫面動畫用） */
    readonly lastCaptured: readonly number[];
    /**
     * 每一手之後的盤面與雜湊（第 0 個是開局局面，虛手重複前一個）：全局同形判定用。
     * 都能由 replay() 重建，不要存進資料庫。
     */
    readonly boards: readonly string[];
    readonly hashes: readonly number[];
}

export type IllegalCode = 'turn' | 'outside' | 'occupied' | 'suicide' | 'ko' | 'superko';

/** 不合法的原因（介面閃爍提示用；文字依規格 §3.4、§3.5） */
export const ILLEGAL_TEXT: Record<IllegalCode, string> = {
    turn: '還沒輪到這一方下',
    outside: '這裡不在棋盤上',
    occupied: '這裡已經有棋子了',
    suicide: '此處為禁著點（不能自殺）',
    ko: '打劫：需先在別處下一手（找劫材）才能提回',
    superko: '全局同形禁止：此手會重現先前的局面（如三劫循環）',
};

export interface Illegal {
    ok: false;
    code: IllegalCode;
    reason: string;
}

export interface Played {
    ok: true;
    pos: GoPosition;
    /** 這一手提掉的子 */
    captured: number[];
}

export type PlayResult = Played | Illegal;

const illegal = (code: IllegalCode): Illegal => ({ ok: false, code, reason: ILLEGAL_TEXT[code] });

/** 開局局面：空盤，或讓子已放在固定星位（讓 2 子以上白先） */
export function startPosition(size: number, handicap = 0): GoPosition {
    const h = normalizeHandicap(handicap);
    const cells = new Uint8Array(size * size);
    for (const p of handicapPoints(size, h)) cells[p] = BLACK;
    const board = h >= 2 ? boardToString(cells) : emptyBoard(size);
    return {
        size,
        handicap: h,
        board,
        next: firstColor(h),
        moves: [],
        passes: 0,
        resumes: [],
        blackCaptures: 0,
        whiteCaptures: 0,
        lastCaptured: [],
        boards: [board],
        hashes: [hashOfBoard(board, size)],
    };
}

/** 從 cells 的 p 開始數棋串的氣（找到 limit 口就停）；stones 有給就收集整串的子 */
function libertiesOf(cells: Uint8Array, n: number, p: number, limit: number, stones?: number[]): number {
    const color = cells[p];
    const seen = new Set<number>([p]);
    const stack = [p];
    let libs = 0;
    stones?.push(p);
    while (stack.length) {
        const s = stack.pop() as number;
        for (const q of neighbors(n, s)) {
            if (seen.has(q)) continue;
            seen.add(q);
            if (cells[q] === EMPTY) {
                if (++libs >= limit && !stones) return libs;
            } else if (cells[q] === color) {
                stack.push(q);
                stones?.push(q);
            }
        }
    }
    return libs;
}

interface Placement {
    board: string;
    hash: number;
    captured: number[];
}

/** 試下一手：合法回傳新盤面與提掉的子，不合法回傳原因（不改動 pos） */
function attempt(pos: GoPosition, p: number, color: Stone): Placement | Illegal {
    const n = pos.size;
    if (color !== pos.next) return illegal('turn');
    if (!Number.isInteger(p) || p < 0 || p >= n * n) return illegal('outside');
    if (pos.board[p] !== '.') return illegal('occupied');
    const cells = boardFromString(pos.board, n);
    cells[p] = color;
    const opp = other(color);
    const captured: number[] = [];
    for (const q of neighbors(n, p)) {
        if (cells[q] !== opp) continue;
        const chain: number[] = [];
        if (libertiesOf(cells, n, q, Infinity, chain) > 0) continue;
        for (const s of chain) {
            cells[s] = EMPTY;
            captured.push(s);
        }
    }
    // 有提子時，被提的子就在旁邊，自己一定有氣
    if (captured.length === 0 && libertiesOf(cells, n, p, 1) === 0) return illegal('suicide');
    const z = zobrist(n);
    const prev = pos.hashes[pos.hashes.length - 1];
    let hi = hashHi(prev) ^ z.hi[p * 2 + color - 1];
    let lo = hashLo(prev) ^ z.lo[p * 2 + color - 1];
    for (const s of captured) {
        hi ^= z.hi[s * 2 + opp - 1];
        lo ^= z.lo[s * 2 + opp - 1];
    }
    const hash = joinHash(hi, lo);
    const board = boardToString(cells);
    if (pos.hashes.includes(hash)) {
        // 雜湊相同時再比對整個盤面，排除碰撞
        if (pos.boards[pos.boards.length - 2] === board) return illegal('ko');
        if (pos.boards.includes(board)) return illegal('superko');
    }
    return { board, hash, captured: captured.sort((a, b) => a - b) };
}

/**
 * 落子。color 省略時用 pos.next；不是輪到的顏色、棋盤外、有子、自殺、打劫、全局同形都回傳不合法的原因。
 */
export function play(pos: GoPosition, p: number, color: Stone = pos.next): PlayResult {
    const r = attempt(pos, p, color);
    if ('ok' in r) return r;
    const caps = r.captured.length;
    return {
        ok: true,
        captured: r.captured,
        pos: {
            size: pos.size,
            handicap: pos.handicap,
            board: r.board,
            next: other(color),
            moves: [...pos.moves, p],
            passes: 0,
            resumes: pos.resumes,
            blackCaptures: pos.blackCaptures + (color === BLACK ? caps : 0),
            whiteCaptures: pos.whiteCaptures + (color === WHITE ? caps : 0),
            lastCaptured: r.captured,
            boards: [...pos.boards, r.board],
            hashes: [...pos.hashes, r.hash],
        },
    };
}

/** 虛手（永遠合法，由輪到的一方虛手）：盤面不變，連續虛手數加 1 */
export function pass(pos: GoPosition): GoPosition {
    return {
        ...pos,
        next: other(pos.next),
        moves: [...pos.moves, PASS],
        passes: pos.passes + 1,
        lastCaptured: [],
        boards: [...pos.boards, pos.board],
        hashes: [...pos.hashes, pos.hashes[pos.hashes.length - 1]],
    };
}

/** 落子或虛手 */
export const applyMove = (pos: GoPosition, move: number): PlayResult =>
    move === PASS ? { ok: true, pos: pass(pos), captured: [] } : play(pos, move);

/**
 * 從開局重播整個著手列表（斷線重連、悔棋、電腦都用這個）。resumes 是恢復對局時的著手數（見 resume）。
 * 有任何一手不合法就回傳 null（資料毀損）。
 */
export function replay(size: number, handicap: number, moves: readonly number[], resumes: readonly number[] = []): GoPosition | null {
    const marks = [...new Set(resumes)].filter(i => Number.isInteger(i) && i >= 0 && i <= moves.length).sort((a, b) => a - b);
    let pos = startPosition(size, handicap);
    let k = 0;
    for (let i = 0; i <= moves.length; i++) {
        while (k < marks.length && marks[k] === i) {
            pos = resume(pos);
            k++;
        }
        if (i === moves.length) break;
        const r = applyMove(pos, moves[i]);
        if (!r.ok) return null;
        pos = r.pos;
    }
    return pos;
}

/** 悔棋：退回 plies 手（重播剩下的著手；退到恢復對局之前就連恢復一起取消） */
export function undoMoves(pos: GoPosition, plies: number): GoPosition | null {
    if (plies <= 0 || plies > pos.moves.length) return null;
    const keep = pos.moves.length - plies;
    return replay(pos.size, pos.handicap, pos.moves.slice(0, keep), pos.resumes.filter(i => i <= keep));
}

/** 這一手能不能下；合法回傳 null */
export function moveProblem(pos: GoPosition, p: number, color: Stone = pos.next): Illegal | null {
    const r = attempt(pos, p, color);
    return 'ok' in r ? r : null;
}

export const isLegal = (pos: GoPosition, p: number, color: Stone = pos.next) => moveProblem(pos, p, color) === null;

/** 所有合法的落子點（不含虛手）；由小到大 */
export function legalPoints(pos: GoPosition): number[] {
    const out: number[] = [];
    for (let p = 0; p < pos.size * pos.size; p++) {
        if (pos.board[p] === '.' && !('ok' in attempt(pos, p, pos.next))) out.push(p);
    }
    return out;
}

/** 輪到的一方現在因為打劫不能立刻提回的點（介面標示用）；沒有回傳 -1 */
export function koPoint(pos: GoPosition): number {
    if (pos.lastCaptured.length !== 1) return -1;
    const p = pos.lastCaptured[0];
    return moveProblem(pos, p)?.code === 'ko' ? p : -1;
}

/**
 * 數子階段有爭議、恢復對局（規格 §4.2(4)）：由最後虛手者的對手先下，也就是 pos.next 不變；
 * 連續虛手數歸零，歷史局面沿用。resumes 記下當時的著手數，資料庫要一起存（replay 的第四個參數）。
 */
export function resume(pos: GoPosition): GoPosition {
    return { ...pos, passes: 0, resumes: [...pos.resumes, pos.moves.length] };
}

/** 現在（或下一次）的數子階段是第幾次（k，1 起算；規格 §4.2(4)） */
export const scoringRound = (pos: GoPosition) => pos.resumes.length + 1;

/** 已經落了幾子（不含虛手）；雙方都還沒落子就連續虛手時視同取消（規格 §2.7） */
export const stonesPlayed = (pos: GoPosition) => pos.moves.reduce((k, m) => (m === PASS ? k : k + 1), 0);

/** 最後一手（點或 PASS）；還沒有著手時回傳 null */
export const lastMove = (pos: GoPosition): number | null => (pos.moves.length ? pos.moves[pos.moves.length - 1] : null);

/** 第 i 手（0 起算）是哪一方下的 */
export const colorOfMove = (handicap: number, i: number): Stone => (i % 2 === 0 ? firstColor(handicap) : other(firstColor(handicap)));

/** 盤上每顆子是第幾手下的（顯示手順用；1 起算，讓子不編號） */
export function moveNumbers(pos: GoPosition): Map<number, number> {
    // 同一點被提掉後又有人下：後面的手數蓋掉前面的；現在是空點（被提掉）就不顯示
    const out = new Map<number, number>();
    pos.moves.forEach((m, i) => {
        if (m !== PASS) out.set(m, i + 1);
    });
    for (const p of [...out.keys()]) if (pos.board[p] === '.') out.delete(p);
    return out;
}
