import React, { useEffect } from 'react';
import { Info } from 'lucide-react';

interface ToastProps {
    text: string;
    onDone: () => void;
    durationMs?: number;
}

/** 畫面上方的短暫提示（被請出房間、密碼錯誤等），幾秒後自己消失，點一下也會關掉 */
export const Toast: React.FC<ToastProps> = ({ text, onDone, durationMs = 4500 }) => {
    useEffect(() => {
        const timer = setTimeout(onDone, durationMs);
        return () => clearTimeout(timer);
    }, [onDone, durationMs]);
    return (
        <div className="fixed top-4 inset-x-0 z-[1000] flex justify-center px-4 pointer-events-none">
            <div
                role="status"
                aria-live="polite"
                onClick={onDone}
                className="pointer-events-auto flex items-center gap-2 max-w-md px-5 py-3 rounded-2xl bg-[#12312e]/95 text-[#fff8f0] shadow-2xl border border-[#d5b575]/60 text-sm font-bold app-toast-in cursor-pointer"
            >
                <Info size={18} className="shrink-0 text-amber-300" />
                <span>{text}</span>
            </div>
        </div>
    );
};
