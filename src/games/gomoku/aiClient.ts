/*
 * 在 Web Worker 裡跑五子棋電腦，畫面才不會卡；不支援 Worker 的環境（Node 測試）直接在這裡算。
 */
import { thinkGomoku, type GmThinkRequest } from './brain';

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const pending = new Map<number, (point: number | null) => void>();

function getWorker(): Worker | null {
    if (broken || typeof Worker === 'undefined') return null;
    if (worker) return worker;
    try {
        worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e: MessageEvent<{ id: number; point: number | null }>) => {
            pending.get(e.data.id)?.(e.data.point);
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

/** 回傳落子點；-1 沒有地方可下；null 想不出來（之後會重試） */
export function thinkGomokuAsync(req: GmThinkRequest): Promise<number | null> {
    const w = getWorker();
    if (!w) return Promise.resolve(thinkGomoku(req));
    return new Promise(resolve => {
        const id = ++seq;
        const timer = setTimeout(() => {
            if (pending.delete(id)) resolve(null);
        }, 20_000);
        pending.set(id, point => {
            clearTimeout(timer);
            resolve(point);
        });
        w.postMessage({ id, ...req });
    });
}
