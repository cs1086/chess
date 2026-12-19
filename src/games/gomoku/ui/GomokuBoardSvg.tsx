import React from 'react';
import { LETTERS } from '../rules';
import { BOARD, MARGIN, gridOf, pointXY, starPoints } from './geometry';

const INK = '#3e2a14';

/** 木頭棋盤（不會變的部分）：格線、星位、座標 */
export const GomokuBoardSvg = React.memo(function GomokuBoardSvg({ n }: { n: number }) {
    const g = gridOf(n);
    const end = BOARD - MARGIN;
    const lines: string[] = [];
    for (let i = 0; i < n; i++) {
        const v = MARGIN + i * g.cell;
        lines.push(`M${MARGIN},${v} H${end}`, `M${v},${MARGIN} V${end}`);
    }
    const font = n === 19 ? 11.5 : 13.5;
    const labelGap = 24;
    return (
        <svg className="gm-board-svg" viewBox={`0 0 ${BOARD} ${BOARD}`} width={BOARD} height={BOARD} aria-hidden="true">
            <defs>
                <linearGradient id="gmb-frame" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#7a4a22" />
                    <stop offset="0.5" stopColor="#5b3417" />
                    <stop offset="1" stopColor="#3f220d" />
                </linearGradient>
                <linearGradient id="gmb-wood" x1="0" y1="0" x2="0.4" y2="1">
                    <stop offset="0" stopColor="#f2d197" />
                    <stop offset="0.5" stopColor="#e6bd78" />
                    <stop offset="1" stopColor="#d5a55e" />
                </linearGradient>
                <radialGradient id="gmb-vignette" cx="0.5" cy="0.5" r="0.75">
                    <stop offset="0.6" stopColor="#000" stopOpacity="0" />
                    <stop offset="1" stopColor="#5a2c08" stopOpacity="0.28" />
                </radialGradient>
                <filter id="gmb-grain" x="0" y="0" width="100%" height="100%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.005 0.14" numOctaves="3" seed="7" />
                    <feColorMatrix type="matrix" values="0 0 0 0 0.42  0 0 0 0 0.24  0 0 0 0 0.08  0 0 0 0.85 -0.27" />
                </filter>
            </defs>

            <rect x="2" y="2" width={BOARD - 4} height={BOARD - 4} rx="18" fill="url(#gmb-frame)" />
            <rect x="7" y="7" width={BOARD - 14} height={BOARD - 14} rx="14" fill="none" stroke="rgba(255,220,160,.22)" strokeWidth="1.5" />
            <rect x="12" y="12" width={BOARD - 24} height={BOARD - 24} rx="8" fill="url(#gmb-wood)" />
            <rect x="12" y="12" width={BOARD - 24} height={BOARD - 24} rx="8" filter="url(#gmb-grain)" opacity="0.5" />
            <rect x="12" y="12" width={BOARD - 24} height={BOARD - 24} rx="8" fill="url(#gmb-vignette)" />

            <path d={lines.join(' ')} fill="none" stroke={INK} strokeWidth="1.15" strokeLinecap="square" opacity="0.92" />
            <rect x={MARGIN} y={MARGIN} width={end - MARGIN} height={end - MARGIN} fill="none" stroke={INK} strokeWidth="2.2" />
            {starPoints(n).map(p => {
                const [x, y] = pointXY(g, p);
                return <circle key={p} cx={x} cy={y} r={n === 19 ? 3.2 : 3.8} fill={INK} />;
            })}

            <g fill="#6b4420" fontSize={font} fontWeight="800" textAnchor="middle" dominantBaseline="central">
                {Array.from({ length: n }, (_, i) => {
                    const v = MARGIN + i * g.cell;
                    return (
                        <React.Fragment key={i}>
                            <text x={v} y={MARGIN - labelGap}>{LETTERS[i]}</text>
                            <text x={v} y={end + labelGap}>{LETTERS[i]}</text>
                            <text x={MARGIN - labelGap} y={end - i * g.cell}>{i + 1}</text>
                            <text x={end + labelGap} y={end - i * g.cell}>{i + 1}</text>
                        </React.Fragment>
                    );
                })}
            </g>
        </svg>
    );
});
