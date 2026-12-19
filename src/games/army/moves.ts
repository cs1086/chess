/*
 * 陸軍棋的走法（純函式；裁判、畫面、電腦搜尋都用同一套，所以寫得比較講究效率）。
 *
 * 盤面是棋子代碼陣列（見 pieces.ts）。看不到的敵子（暗子）只要知道是哪一方就夠了：
 * 走法只跟「自己的子是什麼」和「每個點有沒有子、是哪一方的」有關，所以玩家的視角也能算出自己的合法走法。
 *
 * 規則（第 3 節）：
 * - 一步移動：沿任何連線走到相鄰點；終點是空點就移入，是不在行營裡的敵子就攻擊。
 * - 鐵路多步：起點在鐵路上，整步只走鐵路、中途的點都要是空的，終點是空點或沿路遇到的第一個敵子。
 *   台灣三步（預設）：非工兵最多 3 步、可轉彎；直線不限格：非工兵只能沿同一條直線走。工兵步數不限、可轉彎。
 * - 地雷、軍旗、任何大本營裡的子都不能動；行營裡的子不能被攻擊（炸彈也不行）。
 * 著法以 (起點, 終點) 唯一識別；電腦用的編碼是 from × 64 + to。
 */
import { ADJ, CAMP, HQ, IS_RAIL, KIND, RAIL_ADJ, RAYS, colOf, connected, onSameLine, pointAt, rowOf } from './board';
import { ENGINEER, FLAG, MINE, UNKNOWN, sideOf, typeOf, type RailRule } from './pieces';

export interface Move {
    from: number;
    to: number;
}

export const encodeMove = (from: number, to: number) => (from << 6) | to;
export const moveFrom = (m: number) => m >> 6;
export const moveTo = (m: number) => m & 63;

// 搜尋用的暫存（單執行緒，不會重入）
const mark = new Int32Array(60);
let markStamp = 0;
const seen = new Int32Array(60);
let seenStamp = 0;
const queue = new Int8Array(64);
const depth = new Int8Array(60);

/** 這個點上的棋子現在能不能動（地雷、軍旗、大本營裡的子、暗子都不能） */
export function isMovable(board: ArrayLike<number>, p: number): boolean {
    const code = board[p];
    if (!code) return false;
    const t = typeOf(code);
    return t !== MINE && t !== FLAG && t !== UNKNOWN && KIND[p] !== HQ;
}

/**
 * from 這顆棋子所有合法的終點（移動或攻擊），以 base + to 加進 out。
 * base 傳 0 得到終點；傳 from << 6 得到電腦用的著法編碼。
 */
export function pushTargets(board: ArrayLike<number>, from: number, rail: RailRule, out: number[], base = 0): number[] {
    if (!isMovable(board, from)) return out;
    const code = board[from];
    const side = sideOf(code);
    const type = typeOf(code);
    const stamp = ++markStamp;
    mark[from] = stamp;
    // 一步移動
    for (const to of ADJ[from]) {
        const c = board[to];
        if (c === 0 || (sideOf(c) !== side && KIND[to] !== CAMP)) {
            mark[to] = stamp;
            out.push(base + to);
        }
    }
    if (!IS_RAIL[from]) return out;
    if (type !== ENGINEER && rail === 'line') {
        // 直線不限格：沿每條直線往前，碰到子就停（敵子可以攻擊）
        for (const ray of RAYS[from]) {
            for (const to of ray) {
                const c = board[to];
                if (c !== 0 && sideOf(c) === side) break;
                if (mark[to] !== stamp) {
                    mark[to] = stamp;
                    out.push(base + to);
                }
                if (c !== 0) break;
            }
        }
        return out;
    }
    // 台灣三步或工兵：沿鐵路做 BFS，只穿過空點（最短路徑一定不重複經過同一點）
    const limit = type === ENGINEER ? 64 : 3;
    const vis = ++seenStamp;
    seen[from] = vis;
    depth[from] = 0;
    queue[0] = from;
    let head = 0;
    let tail = 1;
    while (head < tail) {
        const u = queue[head++];
        const d = depth[u] + 1;
        for (const v of RAIL_ADJ[u]) {
            if (seen[v] === vis) continue;
            seen[v] = vis;
            const c = board[v];
            if (c === 0) {
                if (mark[v] !== stamp) {
                    mark[v] = stamp;
                    out.push(base + v);
                }
                if (d < limit) {
                    depth[v] = d;
                    queue[tail++] = v;
                }
            } else if (sideOf(c) !== side && mark[v] !== stamp) {
                // 鐵路上沒有行營，沿路遇到的第一個敵子都可以攻擊
                mark[v] = stamp;
                out.push(base + v);
            }
        }
    }
    return out;
}

/** from 這顆棋子能到的點 */
export function targetsFrom(board: ArrayLike<number>, from: number, rail: RailRule): number[] {
    return pushTargets(board, from, rail, []);
}

/** 某一方所有合法著法（電腦用的編碼） */
export function genMoves(board: ArrayLike<number>, side: number, rail: RailRule, out: number[] = []): number[] {
    for (let p = 0; p < 60; p++) {
        const c = board[p];
        if (c && sideOf(c) === side) pushTargets(board, p, rail, out, p << 6);
    }
    return out;
}

/** 某一方所有合法著法 */
export function legalMoves(board: ArrayLike<number>, side: number, rail: RailRule): Move[] {
    return genMoves(board, side, rail).map(m => ({ from: moveFrom(m), to: moveTo(m) }));
}

export function isLegalMove(board: ArrayLike<number>, side: number, from: number, to: number, rail: RailRule): boolean {
    if (from < 0 || from >= 60 || to < 0 || to >= 60) return false;
    const c = board[from];
    if (!c || sideOf(c) !== side) return false;
    return targetsFrom(board, from, rail).includes(to);
}

/**
 * 某一方還有沒有合法著法。鐵路多步的第一步一定是走到相鄰的鐵路點（空點或敵子），
 * 那本身就是一步合法的移動或攻擊，所以只要檢查一步移動。
 */
export function hasLegalMove(board: ArrayLike<number>, side: number): boolean {
    for (let p = 0; p < 60; p++) {
        const code = board[p];
        if (!code || sideOf(code) !== side || !isMovable(board, p)) continue;
        for (const to of ADJ[p]) {
            const c = board[to];
            if (c === 0 || (sideOf(c) !== side && KIND[to] !== CAMP)) return true;
        }
    }
    return false;
}

/** 某一方能動的子有幾枚（不管有沒有路走） */
export function mobileCount(board: ArrayLike<number>, side: number): number {
    let n = 0;
    for (let p = 0; p < 60; p++) if (board[p] && sideOf(board[p]) === side && isMovable(board, p)) n++;
    return n;
}

/** 只穿過空的鐵路點，from 到 to 最少要走幾步；到不了回傳 -1 */
export function railDistance(board: ArrayLike<number>, from: number, to: number): number {
    if (!IS_RAIL[from] || !IS_RAIL[to]) return -1;
    const vis = ++seenStamp;
    seen[from] = vis;
    depth[from] = 0;
    queue[0] = from;
    let head = 0;
    let tail = 1;
    while (head < tail) {
        const u = queue[head++];
        for (const v of RAIL_ADJ[u]) {
            if (seen[v] === vis) continue;
            seen[v] = vis;
            if (v === to) return depth[u] + 1;
            if (board[v] !== 0) continue;
            depth[v] = depth[u] + 1;
            queue[tail++] = v;
        }
    }
    return -1;
}

const EMPTY_BOARD = new Int8Array(60);

const MOUNTAIN_PAIRS = [[pointAt(2, 6), pointAt(2, 7)], [pointAt(4, 6), pointAt(4, 7)]];

/**
 * 某個走法為什麼不合法（給玩家看的說明）；合法回傳 null。
 * board 可以是裁判的完整盤面，也可以是玩家自己的視角（敵子是暗子）。
 */
export function whyIllegal(board: ArrayLike<number>, side: number, from: number, to: number, rail: RailRule): string | null {
    if (from < 0 || from >= 60 || to < 0 || to >= 60) return '沒有這個位置';
    const code = board[from];
    if (!code) return '請先選擇自己的棋子';
    if (sideOf(code) !== side) return '不能移動對方的棋子';
    const type = typeOf(code);
    if (type === MINE) return '地雷不能移動';
    if (type === FLAG) return '軍旗不能移動';
    if (KIND[from] === HQ) return '大本營裡的棋子不能移動';
    if (from === to) return '請選擇要走到的位置';
    const target = board[to];
    if (target && sideOf(target) === side) return '不能走到自己的棋子上';
    if (target && KIND[to] === CAMP) return '行營裡的棋子不能被攻擊';
    if (targetsFrom(board, from, rail).includes(to)) return null;
    // 走不到：找出最貼切的原因
    if (MOUNTAIN_PAIRS.some(([a, b]) => (a === from && b === to) || (a === to && b === from))) {
        return '山界不能通過，只能從第 1、3、5 欄過界';
    }
    const dc = Math.abs(colOf(from) - colOf(to));
    const dr = Math.abs(rowOf(from) - rowOf(to));
    const sameHalf = (from < 30) === (to < 30);
    if (dc === 1 && dr === 1 && sameHalf && !connected(from, to)) return '斜線只在行營周圍，這裡不能斜走';
    if (!IS_RAIL[from]) return '這顆棋子不在鐵路上，一次只能走一步';
    if (!IS_RAIL[to]) return '鐵路多步只能停在鐵路上的點；離開鐵路一次只能走一步';
    if (type === ENGINEER) return '鐵路上有棋子擋住，不能越過';
    if (rail === 'line') {
        return onSameLine(from, to) ? '鐵路上有棋子擋住，不能越過' : '非工兵在鐵路上只能走直線，只有工兵可以轉彎';
    }
    // 不管擋路的子也要超過 3 步才說步數；3 步內本來到得了，就是被擋住
    return railDistance(EMPTY_BOARD, from, to) > 3 ? '非工兵在鐵路上最多走 3 步' : '鐵路上有棋子擋住，不能越過';
}
