/*
 * 在 Web Worker 裡跑圍棋電腦（想棋、數子階段的死活估計），畫面才不會卡；
 * 不支援 Worker 的環境（Node 測試）直接在這裡算。
 */
import { thinkGo, type GoThinkRequest, type GoThinkResult } from './brain';
import { estimateDead, type DeadEstimate } from './estimate';

type Job = { kind: 'think'; req: GoThinkRequest } | { kind: 'estimate'; board: string; size: number };

let worker: Worker | null = null;
let broken = false;
let seq = 0;
const pending = new Map<number, (result: unknown) => void>();

function getWorker(): Worker | null {
    if (broken || typeof Worker === 'undefined') return null;
    if (worker) return worker;
    try {
        worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e: MessageEvent<{ id: number; result: unknown }>) => {
            pending.get(e.data.id)?.(e.data.result);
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

/** 沒有 Worker 時在主執行緒算；出錯回 null（和 Worker 一樣，不讓例外打斷呼叫端） */
function runHere(job: Job): Promise<unknown> {
    try {
        return Promise.resolve(job.kind === 'estimate' ? estimateDead(job.board, job.size) : thinkGo(job.req));
    } catch (err) {
        console.error('圍棋電腦出錯', err);
        return Promise.resolve(null);
    }
}

function run(job: Job): Promise<unknown> {
    const w = getWorker();
    if (!w) return runHere(job);
    return new Promise(resolve => {
        const id = ++seq;
        const timer = setTimeout(() => {
            if (pending.delete(id)) resolve(null);
        }, 20_000);
        pending.set(id, result => {
            clearTimeout(timer);
            resolve(result);
        });
        w.postMessage({ id, ...job });
    });
}

/** 電腦想一步；null 是想不出來（之後會重試） */
export function thinkGoAsync(req: GoThinkRequest): Promise<GoThinkResult | null> {
    return run({ kind: 'think', req }) as Promise<GoThinkResult | null>;
}

/** 數子階段的系統建議（死子、確定活棋、需封閉的點）；null 是算不出來 */
export function estimateDeadAsync(board: string, size: number): Promise<DeadEstimate | null> {
    return run({ kind: 'estimate', board, size }) as Promise<DeadEstimate | null>;
}
