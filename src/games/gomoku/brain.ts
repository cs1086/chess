/*
 * 五子棋電腦想一步：Web Worker 和 Node 測試都呼叫這裡。
 * 有電腦的房間不使用開局規則，電腦只會在一般對弈階段出手。
 * 回傳落子點（n*n 的索引）；-1 表示沒有地方可下（連珠的黑方全是禁手時由規則自動放棄一手）。
 */
import { chooseMove } from './ai';
import type { Rule, Stone } from './rules';

export interface GmThinkRequest {
    n: number;
    rule: Rule;
    /** '.' 空、'b' 黑、'w' 白 */
    board: string;
    next: Stone;
    level: number;
}

export function thinkGomoku(req: GmThinkRequest, random: () => number = Math.random): number {
    return chooseMove({ n: req.n, rule: req.rule, board: req.board, next: req.next, level: req.level }, random);
}
