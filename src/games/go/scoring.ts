/*
 * 數子法計分（規格 §4.3）與數子階段的死子標記工具（純函式）。
 *
 * 死子標記 dead：被標為死子的每一顆子的點（順序不拘、可重複，計分時只看有子的點）。
 * 計分：把死子拿掉後，空點（含死子空出的點）上下左右連通成「區域」；只碰到黑活子的區域是黑空，
 * 只碰到白活子的是白空，兩方都碰到（或整盤沒有活子）的是公氣。
 *   黑地 B = 黑活子 + 黑空；白地 W = 白活子 + 白空；B + W + 公氣 = 盤面點數
 *   目差 = B − W − 總貼目（> 0 黑勝、< 0 白勝、= 0 和棋）
 *   台灣式數子：黑 B + 公氣/2 子，與勝負線 (盤面點數 + 總貼目)/2 比較；子差 = 目差 / 2
 */
import { BLACK, COLOR_SHORT, EMPTY, WHITE, boardFromString, chainAt, neighbors, other, type Stone } from './rules';
import { fnv1a } from './zobrist';

export interface AreaScore {
    size: number;
    /** 盤面點數（81／169／361） */
    total: number;
    /** 活子數 */
    blackStones: number;
    whiteStones: number;
    /** 空（含移除死子後空出的點） */
    blackTerritory: number;
    whiteTerritory: number;
    /** 公氣（單官）d：雙方都不計，數子時各得一半 */
    dame: number;
    /** 黑地 B、白地 W */
    black: number;
    white: number;
    /** 總貼目（目） */
    komi: number;
    /** 目差 B − W − 總貼目：正數黑勝 */
    margin: number;
    /** 勝方；null 是和棋 */
    winner: Stone | null;
    /** 台灣式數子：黑 B + d/2 子 */
    blackCount: number;
    /** 勝負線 (盤面點數 + 總貼目) / 2：黑子數大於它就勝 */
    line: number;
    /** 被移除的死子 */
    deadBlack: number;
    deadWhite: number;
    /** 每點的地域（畫小方塊用）：'b' 黑空、'w' 白空（含死子的點），'.' 活子或公氣 */
    territory: string;
}

/** 移除死子後每個點的歸屬：BLACK／WHITE（活子或空）、0（公氣）；也回傳移除了幾顆死子 */
export function areaOwners(board: string, size: number, dead: Iterable<number>): { owner: Uint8Array; cells: Uint8Array; deadBlack: number; deadWhite: number } {
    const n = size;
    const cells = boardFromString(board, n);
    let deadBlack = 0;
    let deadWhite = 0;
    for (const p of dead) {
        if (!Number.isInteger(p) || p < 0 || p >= n * n || cells[p] === EMPTY) continue;
        if (cells[p] === BLACK) deadBlack++;
        else deadWhite++;
        cells[p] = EMPTY;
    }
    const owner = new Uint8Array(n * n);
    const seen = new Uint8Array(n * n);
    for (let p = 0; p < n * n; p++) {
        if (cells[p] !== EMPTY) {
            owner[p] = cells[p];
            continue;
        }
        if (seen[p]) continue;
        const region = [p];
        seen[p] = 1;
        let touch = 0;
        for (let i = 0; i < region.length; i++) {
            for (const q of neighbors(n, region[i])) {
                if (cells[q] === EMPTY) {
                    if (!seen[q]) {
                        seen[q] = 1;
                        region.push(q);
                    }
                } else touch |= cells[q];
            }
        }
        const who = touch === BLACK || touch === WHITE ? touch : 0;
        for (const q of region) owner[q] = who;
    }
    return { owner, cells, deadBlack, deadWhite };
}

/** 數子（規格 §4.3）。komi 是總貼目（讓子棋已含補償，見 rules.komiTotal） */
export function scoreArea(board: string, size: number, dead: Iterable<number>, komi: number): AreaScore {
    const n = size;
    const { owner, cells, deadBlack, deadWhite } = areaOwners(board, size, dead);
    let blackStones = 0;
    let whiteStones = 0;
    let blackTerritory = 0;
    let whiteTerritory = 0;
    let dame = 0;
    const terr: string[] = [];
    for (let p = 0; p < n * n; p++) {
        if (cells[p] === BLACK) blackStones++;
        else if (cells[p] === WHITE) whiteStones++;
        else if (owner[p] === BLACK) blackTerritory++;
        else if (owner[p] === WHITE) whiteTerritory++;
        else dame++;
        terr.push(cells[p] !== EMPTY ? '.' : owner[p] === BLACK ? 'b' : owner[p] === WHITE ? 'w' : '.');
    }
    const black = blackStones + blackTerritory;
    const white = whiteStones + whiteTerritory;
    const margin = black - white - komi;
    return {
        size: n,
        total: n * n,
        blackStones,
        whiteStones,
        blackTerritory,
        whiteTerritory,
        dame,
        black,
        white,
        komi,
        margin,
        winner: margin > 0 ? BLACK : margin < 0 ? WHITE : null,
        blackCount: black + dame / 2,
        line: (n * n + komi) / 2,
        deadBlack,
        deadWhite,
        territory: terr.join(''),
    };
}

// ---------------------------------------------------------------------------
// 結果文字
// ---------------------------------------------------------------------------

/** 一般數字：45、45.5、7.5 */
export const numberText = (v: number) => String(Math.abs(v) < 1e-9 ? 0 : v);

/** 四分之一的寫法：44¼、¾、1½、185 */
export function quarterText(v: number): string {
    const whole = Math.floor(v + 1e-9);
    const frac = Math.round((v - whole) * 4) % 4;
    const glyph = ['', '¼', '½', '¾'][frac];
    return whole === 0 && frac > 0 ? glyph : `${whole}${glyph}`;
}

export interface GoResult {
    /** 勝方；null 是和棋 */
    winner: Stone | null;
    /** 目差（勝方贏幾目；和棋 0） */
    points: number;
    /** 主要：「黑勝 2.5 目」「白勝 3.5 目」「和棋」 */
    text: string;
    /** 次要（台灣式數子）：「數子：黑 45.5 子（勝負線 44¼，黑勝 1¼ 子）」 */
    countText: string;
    /** 讓子棋另加一行：「含讓子補償 4 目、貼 0.5 目」；讓先「讓先：貼 0.5 目」；分先 null */
    note: string | null;
    /** SGF 的 RE：B+2.5、W+3.5、0 */
    sgf: string;
}

/** 主要結果文字：黑勝 2.5 目／白勝 0.5 目／和棋 */
export function marginText(margin: number): string {
    if (margin === 0) return '和棋';
    return `${margin > 0 ? '黑' : '白'}勝 ${numberText(Math.abs(margin))} 目`;
}

/** 計分結果的文字（規格 §4.3「結果顯示」） */
export function resultOf(score: AreaScore, handicap = 0): GoResult {
    const { margin, winner } = score;
    const points = Math.abs(margin);
    const verdict = winner ? `${COLOR_SHORT[winner]}勝 ${quarterText(points / 2)} 子` : '和棋';
    const note = handicap >= 2 ? `含讓子補償 ${handicap} 目、貼 0.5 目` : handicap === 1 ? '讓先：貼 0.5 目' : null;
    return {
        winner,
        points,
        text: marginText(margin),
        countText: `數子：黑 ${numberText(score.blackCount)} 子（勝負線 ${quarterText(score.line)}，${verdict}）`,
        note,
        sgf: winner === BLACK ? `B+${numberText(points)}` : winner === WHITE ? `W+${numberText(points)}` : '0',
    };
}

/** 數子階段的即時計分欄（規格 §7.4），一行一個項目 */
export function scoreLines(score: AreaScore): string[] {
    return [
        `黑：活子 ${score.blackStones} + 空 ${score.blackTerritory} = ${score.black}`,
        `白：活子 ${score.whiteStones} + 空 ${score.whiteTerritory} = ${score.white}`,
        `公氣 ${score.dame}（各計 ½）`,
        `貼目 ${numberText(score.komi)}`,
        `黑 ${numberText(score.blackCount)} 子／勝負線 ${quarterText(score.line)}`,
        `目前：${marginText(score.margin)}`,
    ];
}

// ---------------------------------------------------------------------------
// 死子標記
// ---------------------------------------------------------------------------

/** 整理死子標記：只留有子的點，由小到大、不重複 */
export function normalizeDead(board: string, size: number, dead: Iterable<number>): number[] {
    const out = new Set<number>();
    for (const p of dead) if (Number.isInteger(p) && p >= 0 && p < size * size && board[p] !== '.') out.add(p);
    return [...out].sort((a, b) => a - b);
}

/** 標記的雜湊鍵：雙方的「同意」綁定這個值，標記一變就失效（規格 §4.2(3)） */
export function deadKey(dead: Iterable<number>): string {
    const list = [...new Set(dead)].sort((a, b) => a - b);
    return `${list.length}-${fnv1a(list.join(',')).toString(36)}`;
}

/** 點的狀態被保護（確定活棋）時的提示 */
export const PROTECTED_TEXT = '系統判定這塊棋確定是活棋；要標成死子請長按（或 Shift＋點擊）';

export interface ToggleOptions {
    /** 確定活棋的子（estimate 的 safe）：一般點擊不能標成死子 */
    safe?: Iterable<number>;
    /** 長按或 Shift＋點擊：可以覆寫確定活棋 */
    force?: boolean;
}

/**
 * 點一下切換整個棋串的死／活（規格 §4.2(2)）：整串都已是死子就改回活棋，否則整串標成死子。
 * p 是空點、或想把確定活棋標成死子卻沒有 force 時回傳 null（畫面不變，可提示 PROTECTED_TEXT）。
 */
export function toggleDead(board: string, size: number, dead: Iterable<number>, p: number, opts: ToggleOptions = {}): number[] | null {
    const chain = chainAt(board, size, p);
    if (!chain) return null;
    const set = new Set(normalizeDead(board, size, dead));
    const allDead = chain.stones.every(s => set.has(s));
    if (allDead) {
        for (const s of chain.stones) set.delete(s);
    } else {
        if (!opts.force && opts.safe) {
            const safe = new Set(opts.safe);
            if (chain.stones.some(s => safe.has(s))) return null;
        }
        for (const s of chain.stones) set.add(s);
    }
    return [...set].sort((a, b) => a - b);
}

/** c 下在空點 p 之後（不管全局同形）自己那串的氣數；自殺回傳 0。提子後的氣也算進去 */
export function libertiesAfter(cells: Uint8Array, n: number, p: number, c: Stone): number {
    const work = Uint8Array.from(cells);
    work[p] = c;
    const opp = other(c);
    for (const q of neighbors(n, p)) {
        if (work[q] !== opp) continue;
        const chain = chainAt(work, n, q);
        if (chain && chain.liberties.length === 0) for (const s of chain.stones) work[s] = EMPTY;
    }
    return chainAt(work, n, p)?.liberties.length ?? 0;
}

/**
 * 還沒收的單官：拿掉死子後屬於公氣的空點中，至少有一方下了不會變成自叫吃（下完還有兩口氣以上）的點。
 * 雙活的公氣（誰下誰被吃）不算。介面顯示「尚有 N 個單官未收」用（規格 §5 第 2 條）。
 */
export function fillableDame(board: string, size: number, dead: Iterable<number>): number[] {
    const n = size;
    const { owner } = areaOwners(board, size, dead);
    const cells = boardFromString(board, n);
    const out: number[] = [];
    for (let p = 0; p < n * n; p++) {
        if (cells[p] !== EMPTY || owner[p] !== 0) continue;
        if (libertiesAfter(cells, n, p, BLACK) >= 2 || libertiesAfter(cells, n, p, WHITE) >= 2) out.push(p);
    }
    return out;
}
