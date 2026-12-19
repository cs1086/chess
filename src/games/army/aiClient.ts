/*
 * 在 Web Worker 裡跑陸軍棋電腦，畫面才不會卡；不支援 Worker 的環境（Node 測試）直接在這裡算。
 */
import { think, type ArmyThinkRequest } from './brain';
import type { Move } from './moves';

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

/** 電腦想一步（傳入電腦那一方的視角）；想不出來或逾時 20 秒回傳 null */
export function thinkArmy(req: ArmyThinkRequest): Promise<Move | null> {
    const w = getWorker();
    if (!w) return Promise.resolve(think(req));
    return new Promise(resolve => {
        const id = ++seq;
        const timer = setTimeout(() => {
            if (pending.delete(id)) resolve(null);
        }, 20_000);
        pending.set(id, move => {
            clearTimeout(timer);
            resolve(move);
        });
        w.postMessage({ id, ...req });
    });
}
