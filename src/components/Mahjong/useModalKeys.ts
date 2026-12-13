import { useEffect } from 'react';

/**
 * 對話框開著的時候：Esc 關閉；其他按鍵都不傳給牌桌，
 * 避免想關視窗時按到 Esc／空白鍵卻變成「過」，或用方向鍵、Enter 打出牌。
 */
export function useModalKeys(onClose: () => void) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            e.stopPropagation();
            if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
            }
        };
        // capture：比牌桌在 window 上的快捷鍵先收到
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [onClose]);
}
