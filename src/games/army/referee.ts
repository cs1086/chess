/*
 * 陸軍棋的裁判（純函式）：開局、走棋與戰鬥結算、司令陣亡亮旗、逾時跳過、勝負與和局判定、重播。
 *
 * 裁判持有完整盤面（ArmyGame）；玩家、觀戰者、電腦只能看到 view.ts 過濾後的視角。
 * ArmyGame 全部是字串、數字、布林與小物件，可以直接存進資料庫。
 *
 * 每一步的結算順序（第 4.6 節）：驗證 → 移動或戰鬥 → 奪旗就結束 → 司令陣亡亮旗 → 無碰子計數
 * → 輪到的一方沒有棋可走就判負（雙方都沒有就和）→ 連續 60 步無碰子判和。
 */
import { SETUP_POINTS, isValidSetup, setupToBoard } from './setup';
import { hasLegalMove, isLegalMove } from './moves';
import {
    BOTH, CAPTURE, CAPTURE_BOMB, DEFAULT_RULES, FLAG, LOSE, MARSHAL, MAX_TIMEOUTS, MOVED, QUIET_LIMIT, QUIET_WARN, SIDE_NAME, WIN,
    battle, boardToString, codeOf, normalizeRules, parseBoard, typeOf, type ArmyRules,
} from './pieces';

/** 公開戰報的一筆（每一步一筆，第 i 筆是 i % 2 那一方走的：紅方先走） */
export interface ArmyRecord {
    /** 起點；逾時被跳過是 -1 */
    f: number;
    /** 終點；逾時被跳過是 -1 */
    t: number;
    /** 結果：0 移動、1 攻方勝、2 守方勝、3 同歸於盡、4 奪旗、5 炸彈炸旗（見 pieces.ts） */
    r: number;
    /** 這一步之後公開的紅方軍旗位置（紅方司令剛陣亡） */
    v0?: number;
    /** 這一步之後公開的黑方軍旗位置（黑方司令剛陣亡） */
    v1?: number;
    /** 交戰亮子模式：攻方、守方的棋子種類 */
    a?: number;
    d?: number;
}

export type ArmyEndReason = 'flag' | 'no_moves' | 'move_limit' | 'timeout';

export interface ArmyEnd {
    /** 勝方；null 是和局 */
    winner: number | null;
    reason: ArmyEndReason;
    /** 給玩家看的說明 */
    detail: string;
}

export interface ArmyGame {
    rules: ArmyRules;
    /** 雙方佈陣（各 25 字元，見 setup.ts）：[紅, 黑] */
    setups: string[];
    /** 現在的完整盤面（60 字元，見 pieces.ts） */
    board: string;
    /** 輪到哪一方：0 紅、1 黑 */
    turn: number;
    /** 雙方合計連續沒有碰子的步數（逾時跳過的步也算） */
    quiet: number;
    /** 各方累計逾時幾次 */
    timeouts: number[];
    /** 公開戰報 */
    log: ArmyRecord[];
    end: ArmyEnd | null;
}

/** 雙方佈陣完成後開戰；佈陣不合法回傳 null */
export function newGame(setups: string[], rules: ArmyRules = DEFAULT_RULES): ArmyGame | null {
    if (setups.length !== 2 || !setups.every(isValidSetup)) return null;
    const b = new Int8Array(60);
    setupToBoard(setups[0], 0, b);
    setupToBoard(setups[1], 1, b);
    return { rules: { ...rules }, setups: [...setups], board: boardToString(b), turn: 0, quiet: 0, timeouts: [0, 0], log: [], end: null };
}

/** 某一方軍旗所在的點（軍旗不會動，從佈陣就知道）；已被奪走回傳 -1 */
export function flagPoint(g: ArmyGame, side: number): number {
    const k = g.setups[side].indexOf('F');
    const p = SETUP_POINTS[side][k];
    const b = parseBoard(g.board);
    return b[p] === codeOf(side, FLAG) ? p : -1;
}

function hasMarshal(b: Int8Array, side: number): boolean {
    const code = codeOf(side, MARSHAL);
    for (let p = 0; p < 60; p++) if (b[p] === code) return true;
    return false;
}

function findFlag(b: Int8Array, side: number): number {
    const code = codeOf(side, FLAG);
    for (let p = 0; p < 60; p++) if (b[p] === code) return p;
    return -1;
}

/** 走完一步（或跳過一步）之後的勝負與和局判定：輪到的一方沒有棋可走 → 和或負；連續無碰子 → 和 */
function judge(b: Int8Array, next: number, quiet: number): ArmyEnd | null {
    const nextCan = hasLegalMove(b, next);
    if (!nextCan) {
        if (!hasLegalMove(b, 1 - next)) return { winner: null, reason: 'no_moves', detail: '雙方都無棋可走，和局' };
        return { winner: 1 - next, reason: 'no_moves', detail: `${SIDE_NAME[next]}無棋可走，${SIDE_NAME[1 - next]}勝` };
    }
    if (quiet >= QUIET_LIMIT) return { winner: null, reason: 'move_limit', detail: `雙方連續 ${QUIET_LIMIT} 步沒有碰子，和局` };
    return null;
}

/**
 * 輪到的一方走一步（from → to）。不合法、不是他的回合、對局已結束都回傳 null。
 * 回傳的新牌局裡，log 最後一筆就是這一步的公開戰報。
 */
export function playMove(g: ArmyGame, from: number, to: number): ArmyGame | null {
    if (g.end) return null;
    const side = g.turn;
    const b = parseBoard(g.board);
    if (!isLegalMove(b, side, from, to, g.rules.rail)) return null;
    const att = b[from];
    const def = b[to];
    const r = def ? battle(typeOf(att), typeOf(def), g.rules.mine === 'both') : MOVED;
    b[from] = 0;
    if (r === MOVED || r === WIN || r === CAPTURE) b[to] = att;
    else if (r === BOTH || r === CAPTURE_BOMB) b[to] = 0;
    const record: ArmyRecord = { f: from, t: to, r };
    if (def && g.rules.mode === 'reveal') {
        record.a = typeOf(att);
        record.d = typeOf(def);
    }
    const quiet = def ? 0 : g.quiet + 1;
    let end: ArmyEnd | null = null;
    if (r === CAPTURE || r === CAPTURE_BOMB) {
        const draw = g.rules.marshalDraw && !hasMarshal(b, side) && hasMarshal(b, 1 - side);
        end = draw
            ? { winner: null, reason: 'flag', detail: `${SIDE_NAME[side]}奪旗，但司令已先陣亡，只算和局` }
            : { winner: side, reason: 'flag', detail: `奪旗！${SIDE_NAME[side]}勝` };
    } else {
        // 司令陣亡（任何原因）→ 公開該方軍旗
        const attDied = r === LOSE || r === BOTH;
        const defDied = r === WIN || r === BOTH;
        // 先記紅方再記黑方（欄位順序固定，存進資料庫再讀回來完全一樣）
        const reveal = [-1, -1];
        if (attDied && typeOf(att) === MARSHAL) reveal[side] = findFlag(b, side);
        if (defDied && typeOf(def) === MARSHAL) reveal[1 - side] = findFlag(b, 1 - side);
        setReveal(record, 0, reveal[0]);
        setReveal(record, 1, reveal[1]);
        end = judge(b, 1 - side, quiet);
    }
    return { ...g, board: boardToString(b), turn: 1 - side, quiet, log: [...g.log, record], end };
}

function setReveal(record: ArmyRecord, side: number, p: number) {
    if (p < 0) return;
    if (side === 0) record.v0 = p;
    else record.v1 = p;
}

/** 逾時：系統跳過輪到的一方這一步（不替他走），記逾時一次；累計 5 次判負。跳過的步也算無碰子。 */
export function skipTurn(g: ArmyGame): ArmyGame | null {
    if (g.end) return null;
    const side = g.turn;
    const timeouts = [...g.timeouts];
    timeouts[side] = (timeouts[side] ?? 0) + 1;
    const log = [...g.log, { f: -1, t: -1, r: MOVED }];
    const quiet = g.quiet + 1;
    let end: ArmyEnd | null;
    if (timeouts[side] >= MAX_TIMEOUTS) {
        end = { winner: 1 - side, reason: 'timeout', detail: `${SIDE_NAME[side]}累計逾時 ${MAX_TIMEOUTS} 次，判負` };
    } else {
        end = judge(parseBoard(g.board), 1 - side, quiet);
    }
    return { ...g, turn: 1 - side, quiet, timeouts, log, end };
}

/** 無碰子提示：達到 50 步起回傳「再 n 步無碰子將判和」，否則 null */
export function quietWarning(quiet: number): string | null {
    if (quiet < QUIET_WARN || quiet >= QUIET_LIMIT) return null;
    return `再 ${QUIET_LIMIT - quiet} 步無碰子將判和`;
}

/** 從佈陣與戰報重走一遍（資料庫讀回來時重建盤面、複盤用）；戰報和規則對不上回傳 null */
export function replayGame(setups: string[], log: ArmyRecord[], rules: ArmyRules = DEFAULT_RULES): ArmyGame | null {
    let g = newGame(setups, rules);
    if (!g) return null;
    for (const rec of log) {
        if (!g || g.end) return null;
        const next: ArmyGame | null = rec.f < 0 ? skipTurn(g) : playMove(g, rec.f, rec.t);
        if (!next) return null;
        const last = next.log[next.log.length - 1];
        if (last.r !== rec.r) return null;
        g = next;
    }
    return g;
}

/** 複盤：每一步之後的完整盤面（第 0 個是開局） */
export function boardsOf(setups: string[], log: ArmyRecord[], rules: ArmyRules = DEFAULT_RULES): string[] {
    const out: string[] = [];
    let g = newGame(setups, rules);
    if (!g) return out;
    out.push(g.board);
    for (const rec of log) {
        const next: ArmyGame | null = rec.f < 0 ? skipTurn(g) : playMove(g, rec.f, rec.t);
        if (!next) break;
        g = next;
        out.push(g.board);
    }
    return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';
const toList = (v: unknown): unknown[] => (Array.isArray(v) ? v : isRecord(v) ? Object.values(v) : []).filter(x => x !== null && x !== undefined);
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** 一筆戰報從資料庫讀回來（資料庫會把陣列變成物件、刪掉空值） */
export function normalizeRecord(raw: unknown): ArmyRecord {
    const m = isRecord(raw) ? raw : {};
    // 欄位順序跟 playMove 寫出來的一樣（a、d 在前，v0、v1 在後），讀回來的戰報和原本完全相同
    const rec: ArmyRecord = { f: num(m.f, -1), t: num(m.t, -1), r: num(m.r, 0) };
    if (typeof m.a === 'number') rec.a = m.a;
    if (typeof m.d === 'number') rec.d = m.d;
    if (typeof m.v0 === 'number') rec.v0 = m.v0;
    if (typeof m.v1 === 'number') rec.v1 = m.v1;
    return rec;
}

/**
 * 從資料庫讀回來的牌局：以佈陣與戰報重走一遍（盤面、輪到誰、無碰子計數、逾時次數都由戰報重算）。
 * 資料壞掉（佈陣不合法、戰報對不上）回傳 null。
 */
export function restoreGame(raw: unknown): ArmyGame | null {
    const r = isRecord(raw) ? raw : {};
    const setups = toList(r.setups).map(s => (typeof s === 'string' ? s : ''));
    const log = toList(r.log).map(normalizeRecord);
    return replayGame(setups, log, normalizeRules(r.rules));
}
