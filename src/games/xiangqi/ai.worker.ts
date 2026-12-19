import { think } from './brain';

interface Request {
    id: number;
    start: string;
    moves: [number, number][];
    level: number;
}

// 不引入 webworker 的型別定義（會和 DOM 的衝突），只用到這兩個
const scope = self as unknown as {
    onmessage: ((e: MessageEvent<Request>) => void) | null;
    postMessage: (message: unknown) => void;
};

scope.onmessage = e => {
    const { id, start, moves, level } = e.data;
    let move = null;
    try {
        move = think(start, moves, level);
    } catch (err) {
        console.error('象棋電腦出錯', err);
    }
    scope.postMessage({ id, move });
};
