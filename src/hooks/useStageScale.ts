import { useEffect, useState } from 'react';

function measure(width: number, height: number) {
    return {
        scale: Math.min(window.innerWidth / width, window.innerHeight / height),
        portrait: window.innerHeight > window.innerWidth * 1.05,
    };
}

/** 牌桌固定大小（預設 1280×720），依視窗大小等比例縮放；portrait：手機直拿 */
export function useStageScale(width = 1280, height = 720) {
    const [size, setSize] = useState(() => measure(width, height));
    useEffect(() => {
        const update = () => setSize(measure(width, height));
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, [width, height]);
    return size;
}
