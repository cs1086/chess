import { thinkGo, type GoThinkRequest } from './brain';
import { estimateDead } from './estimate';

type Request =
    | { id: number; kind: 'think'; req: GoThinkRequest }
    | { id: number; kind: 'estimate'; board: string; size: number };

// 不引入 webworker 的型別定義（會和 DOM 的衝突），只用到這兩個
const scope = self as unknown as {
    onmessage: ((e: MessageEvent<Request>) => void) | null;
    postMessage: (message: unknown) => void;
};

scope.onmessage = e => {
    const msg = e.data;
    let result: unknown = null;
    try {
        result = msg.kind === 'estimate' ? estimateDead(msg.board, msg.size) : thinkGo(msg.req);
    } catch (err) {
        console.error('圍棋電腦出錯', err);
    }
    scope.postMessage({ id: msg.id, result });
};
