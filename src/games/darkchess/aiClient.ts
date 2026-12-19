/*
 * 在 Web Worker 裡跑暗棋電腦，畫面才不會卡；不支援 Worker 的環境（Node 測試）直接在這裡算。
 */
import type { AiView } from './ai';
import type { Action } from './board';
import { think } from './brain';

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const pending = new Map<number, (action: Action | null) => void>();

function getWorker(): Worker | null {
    if (broken || typeof Worker === 'undefined') return null;
    if (worker) return worker;
    try {
        worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e: MessageEvent<{ id: number; action: Action | null }>) => {
            pending.get(e.data.id)?.(e.data.action);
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

export function thinkDarkChess(view: AiView, level: number): Promise<Action | null> {
    const w = getWorker();
    if (!w) return Promise.resolve(think(view, level));
    return new Promise(resolve => {
        const id = ++seq;
        const timer = setTimeout(() => {
            if (pending.delete(id)) resolve(null);
        }, 20_000);
        pending.set(id, action => {
            clearTimeout(timer);
            resolve(action);
        });
        w.postMessage({ id, view, level });
    });
}
