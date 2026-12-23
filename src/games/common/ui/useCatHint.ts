import { useEffect, useEffectEvent, useState } from 'react';

/** 電腦逾時或沒有可走的棋，沒有建議時的說明 */
export const CAT_STUCK = '貓哥想不出來，這步自己下吧';

/**
 * 貓哥提示（沒有隱藏資訊的棋類）：人馬王開了貓哥、而且輪到自己時，請電腦用最高棋力想這一步。
 * key 換了（有人走棋、換一盤）舊的結果就不用；電腦在 Web Worker 裡想，不會卡住畫面。
 * 只在這台瀏覽器顯示，不寫進資料庫。
 */
export function useCatHint<T>(active: boolean, key: string, think: () => Promise<T | null>): { thinking: boolean; move: T | null } {
    const [result, setResult] = useState<{ key: string; move: T | null } | null>(null);
    const run = useEffectEvent(think);
    useEffect(() => {
        if (!active) return;
        let alive = true;
        run().then(
            move => { if (alive) setResult({ key, move }); },
            () => { if (alive) setResult({ key, move: null }); },
        );
        return () => { alive = false; };
    }, [active, key]);
    const ready = active && result?.key === key;
    return { thinking: active && !ready, move: ready ? result.move : null };
}
