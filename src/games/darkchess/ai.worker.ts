import type { AiView } from './ai';
import { think } from './brain';

interface Request {
    id: number;
    view: AiView;
    level: number;
}

// 不引入 webworker 的型別定義（會和 DOM 的衝突），只用到這兩個
const scope = self as unknown as {
    onmessage: ((e: MessageEvent<Request>) => void) | null;
    postMessage: (message: unknown) => void;
};

scope.onmessage = e => {
    const { id, view, level } = e.data;
    let action = null;
    try {
        action = think(view, level);
    } catch (err) {
        console.error('暗棋電腦出錯', err);
    }
    scope.postMessage({ id, action });
};
