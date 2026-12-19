/*
 * 重複局面與禁止著法：依《中華民國象棋規則（113 年修訂版）》，由電腦自動當裁判。
 *
 *   - 只有「長將」與「長捉」是犯例，長將比長捉嚴重。長殺、一將一捉、一將一閒、長兌、長獻等都允許。
 *   - 同一局面（輪到同一方）第 4 次出現時判定，也就是完成了三個循環；第 3 次出現時先提醒。
 *   - 判定範圍：這個局面最近 4 次出現中最早的一次，到現在這一著。
 *   - 雙方程度相同（都沒犯例，或犯同樣的例）→ 和。
 *   - 犯例較重的一方必須變著：會造成第 4 次出現的那一著不准走；所有合法著法都不准走 → 判負（不變作負）。
 *
 * 「捉」（規格 §5.3）：走完這一著後，新出現的「有效捉對」(攻擊子 a, 被攻擊子 v)：
 *   - a 能吃 v，而且吃了之後自己的帥(將)沒有新增被攻擊（被牽制的子不算）；v 不是帥(將)。
 *   - 帥(將)、兵(卒)攻擊不算捉。
 *   - 同種的子而且 v 也能吃回 a：是「兌」，不算捉（v 被牽制、拐腳吃不回來時，照下面判斷）。
 *   - 傌、炮、仕、相攻擊俥：一律算捉。
 *   - 其他：v 沒有「真根」（對方不能合法吃回來）才算捉。未過河的兵卒也一樣（台灣規則）。
 *   - 同一著又將又捉，只算將。被捉的子對方應著後仍被攻擊（沒有解捉），這一著不算捉。
 *   - 長捉：這段範圍裡這一方每一著都在捉「同一顆子」（依棋子身分，不看位置）。
 */
import { KING, PAWN, ROOK, applyMove, colorOf, doMove, inCheck, legalMoves, parseFen, pieceMoves, positionKey, typeOf, undoMove, type Move, type Position } from './board';
import { pieceName } from './notation';

/** 第幾次出現時判定、第幾次出現時提醒 */
export const REPETITION_LIMIT = 4;
export const REPETITION_WARN = 3;

/** 犯例程度：2 長將、1 長捉、0 未犯例 */
export type Severity = 0 | 1 | 2;

export interface SideStatus {
    severity: Severity;
    /** 長捉時一直被捉的對方棋子（現在所在的格子） */
    chased: number[];
}

type Mv = { f: number; t: number };

/** 一盤棋從開局到現在的所有局面（判定只看這份資料，所以斷線重連、悔棋後都能重算出一樣的結果） */
export interface RepContext {
    positions: Position[];
    moves: Mv[];
    keys: string[];
}

export function repetitionContext(start: string, moves: Mv[]): RepContext {
    const positions: Position[] = [parseFen(start)];
    for (const m of moves) positions.push(applyMove(positions[positions.length - 1], { from: m.f, to: m.t }));
    return { positions, moves, keys: positions.map(positionKey) };
}

// ---------- 攻擊、保護、有效捉對 ----------

/** 兩王照面時當作「被對方的王攻擊」 */
const KING_FACE = -1;

function kingSquare(board: Int8Array, color: number): number {
    for (let sq = 0; sq < 90; sq++) {
        const c = board[sq];
        if (c && typeOf(c) === KING && colorOf(c) === color) return sq;
    }
    return -1;
}

function kingsFace(board: Int8Array, a: number, b: number): boolean {
    if (a % 9 !== b % 9) return false;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    for (let sq = lo + 9; sq < hi; sq += 9) if (board[sq]) return false;
    return true;
}

/** color 方的帥(將)正被哪些對方棋子攻擊（格子；兩王照面記為 KING_FACE） */
function kingAttackers(board: Int8Array, color: number): number[] {
    const k = kingSquare(board, color);
    if (k < 0) return [];
    const out: number[] = [];
    for (let sq = 0; sq < 90; sq++) {
        const c = board[sq];
        if (!c || colorOf(c) === color) continue;
        if (typeOf(c) === KING) {
            if (kingsFace(board, sq, k)) out.push(KING_FACE);
            continue;
        }
        if (pieceMoves(board, sq, [], true).some(m => m.to === k)) out.push(sq);
    }
    return out;
}

const reaches = (board: Int8Array, from: number, to: number) => pieceMoves(board, from, [], true).some(m => m.to === to);

/** 定義 B：from 上的子吃 to 上的子之後，自己的帥(將)沒有新增被攻擊（before 是吃之前被哪些子攻擊） */
function safeCapture(board: Int8Array, from: number, to: number, before: number[]): boolean {
    const color = colorOf(board[from]);
    const m = { from, to };
    const cap = doMove(board, m);
    const after = kingAttackers(board, color);
    undoMove(board, m, cap);
    return after.every(sq => before.includes(sq));
}

/** 定義 C：from 上的子吃掉 to 上的子之後，對方有沒有「合法」的著法能吃回來（真根） */
function hasTrueRoot(board: Int8Array, from: number, to: number): boolean {
    const defender = colorOf(board[to]);
    const m = { from, to };
    const cap = doMove(board, m);
    let rooted = false;
    for (let sq = 0; sq < 90 && !rooted; sq++) {
        const c = board[sq];
        if (!c || colorOf(c) !== defender) continue;
        for (const r of pieceMoves(board, sq, [], true)) {
            if (r.to !== to) continue;
            const cap2 = doMove(board, r);
            const legal = !inCheck(board, defender);
            undoMove(board, r, cap2);
            if (legal) {
                rooted = true;
                break;
            }
        }
    }
    undoMove(board, m, cap);
    return rooted;
}

/** color 方在這個盤面上所有的「有效捉對」[攻擊子格子, 被攻擊子格子]（定義 D） */
export function chasePairs(board: Int8Array, color: number): [number, number][] {
    const work = new Int8Array(board);
    const out: [number, number][] = [];
    const mine = kingAttackers(work, color);
    let theirs: number[] | null = null;
    for (let a = 0; a < 90; a++) {
        const ac = work[a];
        if (!ac || colorOf(ac) !== color) continue;
        const at = typeOf(ac);
        if (at === KING || at === PAWN) continue; // 帥、兵攻擊是「閒」
        for (const m of pieceMoves(work, a, [], true)) {
            const v = m.to;
            const vc = work[v];
            if (!vc || colorOf(vc) === color) continue;
            const vt = typeOf(vc);
            if (vt === KING) continue;
            if (!safeCapture(work, a, v, mine)) continue; // 被牽制、吃了會被將：不能吃
            if (vt === at) {
                // 同種的子互相能吃：是「兌」
                theirs ??= kingAttackers(work, 1 - color);
                if (reaches(work, v, a) && safeCapture(work, v, a, theirs)) continue;
            }
            if (vt === ROOK && at !== ROOK) {
                out.push([a, v]); // 傌、炮、仕、相攻擊俥：不論有沒有根都算捉
                continue;
            }
            if (!hasTrueRoot(work, a, v)) out.push([a, v]);
        }
    }
    return out;
}

// ---------- 一著的分類、一方在範圍內的狀態 ----------

/** 每顆棋子的身分：從範圍開頭的盤面編號，跟著著法移動（範圍內不會有吃子） */
function trackIds(positions: Position[], moves: Mv[], from: number, to: number): Int16Array[] {
    const ids: Int16Array[] = [];
    let board = new Int16Array(90);
    let next = 1;
    for (let sq = 0; sq < 90; sq++) if (positions[from].board[sq]) board[sq] = next++;
    ids[from] = board;
    for (let i = from + 1; i <= to; i++) {
        const m = moves[i - 1];
        board = new Int16Array(board);
        board[m.t] = board[m.f];
        board[m.f] = 0;
        ids[i] = board;
    }
    return ids;
}

/** 範圍 positions[from..to] 裡，color 方的犯例狀態 */
function sideStatus(positions: Position[], from: number, to: number, color: number, ids: Int16Array[]): SideStatus {
    let moved = false;
    let allCheck = true;
    let common = new Set<number>();
    for (let i = from + 1; i <= to; i++) {
        if (positions[i - 1].side !== color) continue;
        const after = positions[i].board;
        let chased = new Set<number>();
        if (inCheck(after, 1 - color)) {
            // 將軍優先：又將又捉只算將
        } else {
            allCheck = false;
            const before = new Set(chasePairs(positions[i - 1].board, color).map(([a, v]) => `${ids[i - 1][a]}:${ids[i - 1][v]}`));
            for (const [a, v] of chasePairs(after, color)) if (!before.has(`${ids[i][a]}:${ids[i][v]}`)) chased.add(ids[i][v]);
            // 解捉過濾：對方應著之後那顆子仍被捉，這一著不算捉
            if (i + 1 <= to && chased.size) {
                const still = new Set(chasePairs(positions[i + 1].board, color).map(([, v]) => ids[i + 1][v]));
                chased = new Set([...chased].filter(id => !still.has(id)));
            }
        }
        common = moved ? new Set([...common].filter(id => chased.has(id))) : chased;
        moved = true;
    }
    if (!moved) return { severity: 0, chased: [] };
    if (allCheck) return { severity: 2, chased: [] };
    if (common.size) {
        const last = ids[to];
        const squares = [...common].map(id => last.indexOf(id)).filter(sq => sq >= 0);
        return { severity: 1, chased: squares };
    }
    return { severity: 0, chased: [] };
}

function statusPair(positions: Position[], moves: Mv[], from: number, to: number): [SideStatus, SideStatus] {
    const ids = trackIds(positions, moves, from, to);
    return [sideStatus(positions, from, to, 0, ids), sideStatus(positions, from, to, 1, ids)];
}

/** key 在 keys 裡出現的位置（由近到遠） */
function occurrences(keys: string[], key: string): number[] {
    const out: number[] = [];
    for (let i = keys.length - 1; i >= 0; i--) if (keys[i] === key) out.push(i);
    return out;
}

// ---------- 判定 ----------

export type RepVerdict =
    | { kind: 'none' }
    /** 走這一著的人犯例較重：不准走 */
    | { kind: 'banned'; status: SideStatus }
    /** 雙方程度相同：照走，然後判和 */
    | { kind: 'draw' }
    /** 對方犯例較重：照走，之後對方必須變著 */
    | { kind: 'guilty'; side: number; status: SideStatus };

/** 在目前的局面走 m 會怎樣 */
export function judgeMove(ctx: RepContext, m: Move): RepVerdict {
    const last = ctx.positions[ctx.positions.length - 1];
    const next = applyMove(last, m);
    const occ = occurrences(ctx.keys, positionKey(next));
    if (occ.length + 1 < REPETITION_LIMIT) return { kind: 'none' };
    const positions = [...ctx.positions, next];
    const moves = [...ctx.moves, { f: m.from, t: m.to }];
    const n = positions.length - 1;
    const st = statusPair(positions, moves, occ[REPETITION_LIMIT - 2], n);
    if (st[0].severity === st[1].severity) {
        // 範圍開頭混進了循環之前的著法時，可能讓犯例的一方被判和逃掉：只看最近一個循環有一方較重，就先不判
        const recent = statusPair(positions, moves, occ[0], n);
        if (recent[0].severity !== recent[1].severity) return { kind: 'none' };
        return { kind: 'draw' };
    }
    const guilty = st[0].severity > st[1].severity ? 0 : 1;
    if (guilty === last.side) return { kind: 'banned', status: st[guilty] };
    return { kind: 'guilty', side: guilty, status: st[guilty] };
}

/** 輪到的一方因為循環規則不准走的著法：from*90+to → 犯例狀態 */
export function bannedMoves(ctx: RepContext, legal?: Move[]): Map<number, SideStatus> {
    const out = new Map<number, SideStatus>();
    const last = ctx.positions[ctx.positions.length - 1];
    for (const m of legal ?? legalMoves(last)) {
        const v = judgeMove(ctx, m);
        if (v.kind === 'banned') out.set(m.from * 90 + m.to, v.status);
    }
    return out;
}

/**
 * 電腦用：走了會重複局面，而且在「上一次出現到現在」這段循環裡自己犯例較重。
 * 規則第 4 次才禁止，電腦提早避開，免得被迫變著或白白浪費步數。
 */
export function wouldViolate(ctx: RepContext, m: Move): boolean {
    const last = ctx.positions[ctx.positions.length - 1];
    const next = applyMove(last, m);
    const occ = occurrences(ctx.keys, positionKey(next));
    if (!occ.length) return false;
    const positions = [...ctx.positions, next];
    const moves = [...ctx.moves, { f: m.from, t: m.to }];
    const st = statusPair(positions, moves, occ[0], positions.length - 1);
    return st[last.side].severity > st[1 - last.side].severity;
}

const SIDE_NAME = ['紅方', '黑方'];

/** 犯例的說法，例如「長將」「長捉黑包」 */
export function describeStatus(status: SideStatus, board: Int8Array): string {
    if (status.severity === 2) return '長將';
    if (status.severity === 1) {
        const names = status.chased.map(sq => (board[sq] ? `${SIDE_NAME[colorOf(board[sq])].slice(0, 1)}${pieceName(board[sq])}` : '')).filter(Boolean);
        return `長捉${names.join('、')}`;
    }
    return '';
}

/** 不准走的著法被點到時的說明 */
export function bannedReason(status: SideStatus): string {
    return `此著會形成${status.severity === 2 ? '長將' : '長捉'}（同一局面第 4 次出現），依棋規必須變著`;
}

/** 畫面上的循環提醒（同一局面第 3 次出現，或已經有一方必須變著）；沒有時回傳 null */
export function repetitionNotice(ctx: RepContext): string | null {
    const n = ctx.positions.length - 1;
    const occ = occurrences(ctx.keys, ctx.keys[n]);
    if (occ.length < REPETITION_WARN) return null;
    const from = occ[Math.min(occ.length, REPETITION_LIMIT) - 1];
    const st = statusPair(ctx.positions, ctx.moves, from, n);
    const board = ctx.positions[n].board;
    if (st[0].severity === st[1].severity) {
        return occ.length >= REPETITION_LIMIT ? null : '循環提醒：同一局面已出現 3 次，再循環一次將判和';
    }
    const guilty = st[0].severity > st[1].severity ? 0 : 1;
    const what = describeStatus(st[guilty], board);
    if (occ.length >= REPETITION_LIMIT) return `${SIDE_NAME[guilty]}${what}，必須變著`;
    return `循環提醒：${SIDE_NAME[guilty]}目前為${what}，再循環一次，${SIDE_NAME[guilty]}必須變著`;
}

/** 長將、長捉不變作負的說明 */
export function perpetualLossText(side: number, status: SideStatus, board: Int8Array): string {
    return `${SIDE_NAME[side]}${describeStatus(status, board)}，無法變著，判負`;
}
