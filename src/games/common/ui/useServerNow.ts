import { useEffect, useState } from 'react';

/** 伺服器時間（每 intervalMs 更新一次）；active 為 false 時不更新，省得一直重畫 */
export function useServerNow(serverOffset: number, active: boolean, intervalMs = 250): number {
    const [now, setNow] = useState(() => Date.now() + serverOffset);
    useEffect(() => {
        if (!active) return;
        const tick = () => setNow(Date.now() + serverOffset);
        const first = setTimeout(tick, 0);
        const id = setInterval(tick, intervalMs);
        return () => {
            clearTimeout(first);
            clearInterval(id);
        };
    }, [serverOffset, active, intervalMs]);
    return now;
}
