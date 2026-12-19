import { thinkGomoku, type GmThinkRequest } from './brain';

interface Request extends GmThinkRequest {
    id: number;
}

// 不引入 webworker 的型別定義（會和 DOM 的衝突），只用到這兩個
const scope = self as unknown as {
    onmessage: ((e: MessageEvent<Request>) => void) | null;
    postMessage: (message: unknown) => void;
};

scope.onmessage = e => {
    const { id, ...req } = e.data;
    let point: number | null = null;
    try {
        point = thinkGomoku(req);
    } catch (err) {
        console.error('五子棋電腦出錯', err);
    }
    scope.postMessage({ id, point });
};
