/*
 * 陸軍棋電腦的入口：Web Worker 和 Node 測試都呼叫這裡。輸入全部是純資料：
 * 該方的視角（viewFor 產生，裡面沒有對方未公開的身份）、棋力、這一局的種子。
 * 同樣的視角加同樣的種子，一定想出同一步（重新整理、重連都不會變）。
 */
import { acceptsDraw, chooseMove } from './ai';
import { aiSetup } from './aiSetup';
import type { Move } from './moves';
import { mixSeed, seededRandom } from './rng';
import type { ArmyView } from './view';

export interface ArmyThinkRequest {
    /** 電腦那一方的視角（viewFor(game, side)） */
    view: ArmyView;
    /** 1 入門、2 普通、3 困難 */
    level: number;
    /** 這一局的種子（例如開局時間）；實際用的亂數再混入步數 */
    seed: number;
}

/** 想一步；不是電腦的回合、沒有棋可走回傳 null */
export function think(req: ArmyThinkRequest): Move | null {
    return chooseMove(req.view, req.level, seededRandom(mixSeed(req.seed, req.view.log.length, req.level)));
}

/** 電腦的佈陣（25 字元，見 setup.ts） */
export function thinkSetup(level: number, seed: number): string {
    return aiSetup(level, seededRandom(mixSeed(seed, 77)));
}

/** 電腦要不要接受和棋 */
export function botAcceptsDraw(view: ArmyView, seed: number): boolean {
    return acceptsDraw(view, seededRandom(mixSeed(seed, view.log.length, 99)));
}
