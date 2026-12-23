import { useEffect, useId, useRef, useState } from 'react';
import type { CatPeek } from './catPeek';
import './cat.css';

/*
 * 貓哥：每款遊戲角落的 Q 版吉祥物。有透視的遊戲傳入 peek（useCatPeek 的結果），
 * 人馬王點了開關透視；其他人、或沒有透視的遊戲，點了只會喵一聲。
 */

/**
 * Q 版貓哥：圓臉橘色虎斑貓，戴墨鏡、歪嘴笑。
 * 透視開著時鏡片變透明，露出發光的貓眼（只有人馬王自己看得到）。
 */
function CatFace({ peek, wiggle }: { peek: boolean; wiggle: boolean }) {
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const fur = `cat-fur-${uid}`;
    const lens = `cat-lens-${uid}`;
    return (
        <svg className={`cat-face ${wiggle ? 'is-wiggle' : ''}`} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
            <defs>
                <radialGradient id={fur} cx="50%" cy="38%" r="62%">
                    <stop offset="0" stopColor="#ffc46a" />
                    <stop offset=".7" stopColor="#f59a35" />
                    <stop offset="1" stopColor="#e0812a" />
                </radialGradient>
                <linearGradient id={lens} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={peek ? '#1d6f80' : '#3a3f4b'} />
                    <stop offset="1" stopColor={peek ? '#08323c' : '#0d0f14'} />
                </linearGradient>
            </defs>
            {/* 耳朵 */}
            <path d="M8.5 31 10.6 7.8Q11.2 4.6 14 6.4L29 16.5Z" fill={`url(#${fur})`} stroke="#6e3510" strokeWidth="2" strokeLinejoin="round" />
            <path d="M55.5 31 53.4 7.8Q52.8 4.6 50 6.4L35 16.5Z" fill={`url(#${fur})`} stroke="#6e3510" strokeWidth="2" strokeLinejoin="round" />
            <path d="M14.2 23.5 15 11.4 23.6 17.4Z" fill="#ffb0a0" />
            <path d="M49.8 23.5 49 11.4 40.4 17.4Z" fill="#ffb0a0" />
            {/* 頭 */}
            <ellipse cx="32" cy="37.5" rx="26.5" ry="22" fill={`url(#${fur})`} stroke="#6e3510" strokeWidth="2" />
            {/* 虎斑 */}
            <path d="M32 16.2v6.6M25.2 17.6l2.1 5.4M38.8 17.6l-2.1 5.4" stroke="#c4621a" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M6.8 38.4h5.6M7.6 43.6l5.2-1.4M57.2 38.4h-5.6M56.4 43.6l-5.2-1.4" stroke="#c4621a" strokeWidth="2.2" strokeLinecap="round" />
            {/* 嘴邊的白毛、腮紅 */}
            <path d="M19.5 48.5Q20 40.6 32 41.2Q44 40.6 44.5 48.5Q44 56.6 32 56.4Q20 56.6 19.5 48.5Z" fill="#fff4e3" />
            <ellipse cx="14.6" cy="47" rx="3.6" ry="2.2" fill="#ff6f6f" opacity=".42" />
            <ellipse cx="49.4" cy="47" rx="3.6" ry="2.2" fill="#ff6f6f" opacity=".42" />
            {/* 鼻子、歪嘴笑（右嘴角翹起） */}
            <path d="M29.4 43.2h5.2L32 46Z" fill="#e2566a" stroke="#6e3510" strokeWidth="1" strokeLinejoin="round" />
            <path d="M32 46v1.4M26.6 48.6Q29.2 51.4 32 47.4Q35 50.8 38.6 46.4" fill="none" stroke="#4f230a" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M37.6 45.4 39.6 46.2" stroke="#4f230a" strokeWidth="1.3" strokeLinecap="round" />
            {/* 鬍鬚 */}
            <path d="M20.4 46.6 11 45.2M20.6 49.4 11.6 51M43.6 46.6 53 45.2M43.4 49.4 52.4 51" stroke="#6e3510" strokeWidth="1.1" strokeLinecap="round" opacity=".7" />
            {/* 眉毛：一邊挑高 */}
            <path d="M14.6 24.6 26.4 25.6" stroke="#6e3510" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M37.6 24.4 48.8 21.4" stroke="#6e3510" strokeWidth="2.2" strokeLinecap="round" />
            {/* 墨鏡 */}
            <path d="M12.4 30.4 6.6 28.6M51.6 30.4 57.4 28.6" stroke="#15171c" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M28.8 30.6Q32 28.2 35.2 30.6" fill="none" stroke="#15171c" strokeWidth="2.4" strokeLinecap="round" />
            <rect x="11.6" y="26.6" width="17.8" height="11.6" rx="4.8" fill={`url(#${lens})`} fillOpacity={peek ? 0.4 : 1} stroke={peek ? '#7cf4ff' : '#15171c'} strokeWidth="1.8" />
            <rect x="34.6" y="26.6" width="17.8" height="11.6" rx="4.8" fill={`url(#${lens})`} fillOpacity={peek ? 0.4 : 1} stroke={peek ? '#7cf4ff' : '#15171c'} strokeWidth="1.8" />
            {/* 透視：鏡片變透明，露出發光的貓眼 */}
            {peek && (
                <g className="cat-eyes">
                    <circle cx="20.5" cy="32.4" r="6.2" fill="#39e6ff" opacity=".5" />
                    <circle cx="43.5" cy="32.4" r="6.2" fill="#39e6ff" opacity=".5" />
                    <circle cx="20.5" cy="32.4" r="3.8" fill="#dcffff" />
                    <circle cx="43.5" cy="32.4" r="3.8" fill="#dcffff" />
                    <ellipse cx="20.5" cy="32.4" rx="1" ry="2.8" fill="#063540" />
                    <ellipse cx="43.5" cy="32.4" rx="1" ry="2.8" fill="#063540" />
                </g>
            )}
            <path d="M14.6 29.6l3.6-1.4M37.6 29.6l3.6-1.4" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" opacity=".75" />
        </svg>
    );
}

/**
 * 貓哥按鈕。傳入 peek（useCatPeek 的結果）的遊戲，人馬王點了開關作弊：
 * 有隱藏資訊的遊戲是透視（mode 'peek'），其他遊戲是電腦提示最佳走法（mode 'hint'）。
 * 沒有 peek、或不是人馬王，點了只會喵一聲、搖一下。
 */
export function CatBadge({ peek, mode = 'peek', className = '' }: { peek?: CatPeek; mode?: 'peek' | 'hint'; className?: string }) {
    const [taps, setTaps] = useState(0);
    const [say, setSay] = useState<string | null>(null);
    const timer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(timer.current), []);
    const allowed = !!peek?.allowed;
    const on = !!peek?.on;

    const tap = () => {
        let text = '喵～';
        if (peek?.allowed) {
            peek.toggle();
            text = `${mode === 'hint' ? '提示' : '透視'}${on ? '關閉' : '開啟'}`;
        }
        setTaps(n => n + 1);
        setSay(text);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setSay(null), 1600);
    };

    return (
        <button
            type="button"
            className={`cat-badge ${on ? 'is-peek' : ''} ${className}`}
            onClick={tap}
            title="貓哥"
            aria-label="貓哥"
            aria-pressed={allowed ? on : undefined}
            data-cat={allowed ? (on ? 'on' : 'off') : 'idle'}
            data-cat-mode={allowed ? mode : undefined}
        >
            <CatFace key={`face-${taps}`} peek={on} wiggle={taps > 0} />
            {say && <span key={`say-${taps}`} className="cat-say" role="status">{say}</span>}
        </button>
    );
}
