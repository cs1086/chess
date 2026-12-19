import type { MoveInput } from './board';
import { think, type ClockInfo } from './brain';

interface Request {
    id: number;
    start: string;
    moves: MoveInput[];
    level: number;
    clock?: ClockInfo;
}

// 不引入 webworker 的型別定義（會和 DOM 的衝突），只用到這兩個
const scope = self as unknown as {
    onmessage: ((e: MessageEvent<Request>) => void) | null;
    postMessage: (message: unknown) => void;
};

scope.onmessage = e => {
    const { id, start, moves, level, clock } = e.data;
    let move = null;
    try {
        move = think(start, moves, level, Math.random, clock);
    } catch (err) {
        console.error('西洋棋電腦出錯', err);
    }
    scope.postMessage({ id, move });
};
