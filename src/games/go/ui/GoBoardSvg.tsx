import React from 'react';
import { COLUMNS, starPoints } from '../rules';
import { BOARD, gridOf, pointXY } from './geometry';

const INK = '#2f2110';

/** 榧木色的棋盤（不會變的部分）：格線、星位、座標（橫 A～T 跳過 I，縱由上往下 n～1） */
export const GoBoardSvg = React.memo(function GoBoardSvg({ n }: { n: number }) {
    const g = gridOf(n);
    const lo = g.margin;
    const hi = BOARD - g.margin;
    const lines: string[] = [];
    for (let i = 0; i < n; i++) {
        const v = lo + i * g.cell;
        lines.push(`M${lo},${v} H${hi}`, `M${v},${lo} V${hi}`);
    }
    const font = n === 19 ? 11 : n === 13 ? 13 : 15;
    // 座標離最外圈的線：棋子半徑再往外一點
    const gap = g.stone / 2 + (n === 19 ? 9 : 11);
    return (
        <svg className="go-board-svg" viewBox={`0 0 ${BOARD} ${BOARD}`} width={BOARD} height={BOARD} aria-hidden="true">
            <defs>
                <linearGradient id="gob-frame" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#8a5a2b" />
                    <stop offset="0.5" stopColor="#6a4019" />
                    <stop offset="1" stopColor="#47280c" />
                </linearGradient>
                <linearGradient id="gob-wood" x1="0" y1="0" x2="0.35" y2="1">
                    <stop offset="0" stopColor="#f0cf8e" />
                    <stop offset="0.55" stopColor="#e5bb72" />
                    <stop offset="1" stopColor="#d6a65c" />
                </linearGradient>
                <radialGradient id="gob-vignette" cx="0.5" cy="0.45" r="0.78">
                    <stop offset="0.62" stopColor="#000" stopOpacity="0" />
                    <stop offset="1" stopColor="#5a2c08" stopOpacity="0.26" />
                </radialGradient>
                <filter id="gob-grain" x="0" y="0" width="100%" height="100%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.004 0.16" numOctaves="3" seed="11" />
                    <feColorMatrix type="matrix" values="0 0 0 0 0.45  0 0 0 0 0.26  0 0 0 0 0.09  0 0 0 0.8 -0.26" />
                </filter>
            </defs>

            <rect x="2" y="2" width={BOARD - 4} height={BOARD - 4} rx="16" fill="url(#gob-frame)" />
            <rect x="7" y="7" width={BOARD - 14} height={BOARD - 14} rx="12" fill="none" stroke="rgba(255,220,160,.2)" strokeWidth="1.5" />
            <rect x="11" y="11" width={BOARD - 22} height={BOARD - 22} rx="7" fill="url(#gob-wood)" />
            <rect x="11" y="11" width={BOARD - 22} height={BOARD - 22} rx="7" filter="url(#gob-grain)" opacity="0.48" />
            <rect x="11" y="11" width={BOARD - 22} height={BOARD - 22} rx="7" fill="url(#gob-vignette)" />

            <path d={lines.join(' ')} fill="none" stroke={INK} strokeWidth={n === 19 ? 1 : 1.2} strokeLinecap="square" opacity="0.9" />
            <rect x={lo} y={lo} width={hi - lo} height={hi - lo} fill="none" stroke={INK} strokeWidth="2.2" />
            {starPoints(n).map(p => {
                const [x, y] = pointXY(g, p);
                return <circle key={p} cx={x} cy={y} r={n === 19 ? 3.3 : 4} fill={INK} />;
            })}

            <g fill="#5f3b17" fontSize={font} fontWeight="800" textAnchor="middle" dominantBaseline="central">
                {Array.from({ length: n }, (_, i) => {
                    const v = lo + i * g.cell;
                    return (
                        <React.Fragment key={i}>
                            <text x={v} y={lo - gap}>{COLUMNS[i]}</text>
                            <text x={v} y={hi + gap}>{COLUMNS[i]}</text>
                            <text x={lo - gap} y={v}>{n - i}</text>
                            <text x={hi + gap} y={v}>{n - i}</text>
                        </React.Fragment>
                    );
                })}
            </g>
        </svg>
    );
});
