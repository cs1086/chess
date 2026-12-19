/*
 * 在 Web Worker 裡跑西洋棋電腦，畫面才不會卡；不支援 Worker 的環境（Node 測試）直接在這裡算。
 */
import type { Move, MoveInput } from './board';
import { think, type ClockInfo } from './brain';

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const pending = new Map<number, (move: Move | null) => void>();

function getWorker(): Worker | null {
    if (broken || typeof Worker === 'undefined') return null;
    if (worker) return worker;
    try {
        worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e: MessageEvent<{ id: number; move: Move | null }>) => {
            pending.get(e.data.id)?.(e.data.move);
            pending.delete(e.data.id);
        };
        worker.onerror = () => {
            // Worker 載入失敗：之後改在主執行緒算，等著的請求先回 null（控制器會重試）
            broken = true;
            worker = null;
            for (const resolve of pending.values()) resolve(null);
            pending.clear();
        };
    } catch {
        broken = true;
        worker = null;
    }
    return worker;
}

/**
 * 電腦想一步。startFen 是開局局面，moves 是之後的完整棋譜（Move 或 { f, t, p } 都可以），
 * level 1 入門、2 普通、3 困難；clock 是電腦自己的剩餘時間與加秒（不計時就不用傳）。
 */
export function thinkChess(startFen: string, moves: MoveInput[], level: number, clock?: ClockInfo): Promise<Move | null> {
    const w = getWorker();
    if (!w) return Promise.resolve(think(startFen, moves, level, Math.random, clock));
    return new Promise(resolve => {
        const id = ++seq;
        const timer = setTimeout(() => {
            if (pending.delete(id)) resolve(null);
        }, 20_000);
        pending.set(id, move => {
            clearTimeout(timer);
            resolve(move);
        });
        w.postMessage({ id, start: startFen, moves, level, clock });
    });
}
