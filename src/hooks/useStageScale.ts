import { useEffect, useState } from 'react';

function measure(width: number, height: number) {
    const portrait = window.innerHeight > window.innerWidth * 1.05;
    const scale = portrait
        ? Math.min(window.innerHeight / width, window.innerWidth / height)
        : Math.min(window.innerWidth / width, window.innerHeight / height);
    // 細長螢幕多出來的高度留一點邊距，其餘分給按鈕、手牌與牌桌。
    const space = portrait && scale > 0 ? Math.max(0, Math.min(216, window.innerHeight / scale - width - 80)) : 0;
    return {
        portrait,
        stageStyle: {
            transform: `translate(-50%, -50%) scale(${scale})`,
            '--table-space': `${space}px`,
        },
    };
}

/** 牌桌固定大小（預設 1280×720），依視窗大小等比例縮放；直向時重排成 720×1280 的牌桌 */
export function useStageScale(width = 1280, height = 720) {
    const [size, setSize] = useState(() => measure(width, height));
    useEffect(() => {
        const update = () => setSize(measure(width, height));
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, [width, height]);
    return size;
}
