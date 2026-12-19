import React from 'react';
import { BOARD_H, BOARD_W, CELL, X0, Y0 } from './geometry';

const RED_FILES = ['九', '八', '七', '六', '五', '四', '三', '二', '一'];
const BLACK_FILES = ['１', '２', '３', '４', '５', '６', '７', '８', '９'];
const INK = '#5a3518';

const xs = (f: number) => X0 + f * CELL;
const ys = (r: number) => Y0 + r * CELL;

/** 炮位、兵位的記號（交叉點四角的折線），在棋盤邊上只畫內側 */
function marker(f: number, r: number) {
    const g = 5;
    const l = 11;
    const x = xs(f);
    const y = ys(r);
    const parts: string[] = [];
    for (const dx of [-1, 1]) {
        if (f + dx < 0 || f + dx > 8) continue;
        for (const dy of [-1, 1]) {
            parts.push(`M${x + dx * g},${y + dy * (g + l)} L${x + dx * g},${y + dy * g} L${x + dx * (g + l)},${y + dy * g}`);
        }
    }
    return parts.join(' ');
}

/** 木頭棋盤（不會變的部分，只在翻轉時重畫） */
export const BoardSvg = React.memo(function BoardSvg({ flipped }: { flipped: boolean }) {
    const grid: string[] = [];
    for (let r = 0; r <= 9; r++) grid.push(`M${xs(0)},${ys(r)} H${xs(8)}`);
    for (let f = 0; f <= 8; f++) {
        if (f === 0 || f === 8) grid.push(`M${xs(f)},${ys(0)} V${ys(9)}`);
        else grid.push(`M${xs(f)},${ys(0)} V${ys(4)} M${xs(f)},${ys(5)} V${ys(9)}`);
    }
    // 九宮的斜線
    grid.push(`M${xs(3)},${ys(0)} L${xs(5)},${ys(2)} M${xs(5)},${ys(0)} L${xs(3)},${ys(2)}`);
    grid.push(`M${xs(3)},${ys(7)} L${xs(5)},${ys(9)} M${xs(5)},${ys(7)} L${xs(3)},${ys(9)}`);
    const marks = [
        [1, 2], [7, 2], [1, 7], [7, 7],
        [0, 3], [2, 3], [4, 3], [6, 3], [8, 3],
        [0, 6], [2, 6], [4, 6], [6, 6], [8, 6],
    ].map(([f, r]) => marker(f, r)).join(' ');
    const riverY = (ys(4) + ys(5)) / 2;
    // 上下的路數：下方是自己這一方的編號
    const bottom = flipped ? [...BLACK_FILES].reverse() : RED_FILES;
    const top = flipped ? [...RED_FILES].reverse() : BLACK_FILES;
    return (
        <svg className="xq-board-svg" viewBox={`0 0 ${BOARD_W} ${BOARD_H}`} width={BOARD_W} height={BOARD_H} aria-hidden="true">
            <defs>
                <linearGradient id="xqb-frame" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#7a4a22" />
                    <stop offset="0.5" stopColor="#5b3417" />
                    <stop offset="1" stopColor="#3f220d" />
                </linearGradient>
                <linearGradient id="xqb-wood" x1="0" y1="0" x2="0.35" y2="1">
                    <stop offset="0" stopColor="#f3d9a4" />
                    <stop offset="0.45" stopColor="#e8c58a" />
                    <stop offset="1" stopColor="#d8ad6b" />
                </linearGradient>
                <radialGradient id="xqb-vignette" cx="0.5" cy="0.5" r="0.72">
                    <stop offset="0.55" stopColor="#000" stopOpacity="0" />
                    <stop offset="1" stopColor="#5a2c08" stopOpacity="0.3" />
                </radialGradient>
                <filter id="xqb-grain" x="0" y="0" width="100%" height="100%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.006 0.16" numOctaves="3" seed="11" />
                    <feColorMatrix type="matrix" values="0 0 0 0 0.42  0 0 0 0 0.24  0 0 0 0 0.08  0 0 0 0.9 -0.28" />
                </filter>
                <filter id="xqb-ink" x="-5%" y="-5%" width="110%" height="110%">
                    <feGaussianBlur stdDeviation="0.25" />
                </filter>
            </defs>

            <rect x="2" y="2" width={BOARD_W - 4} height={BOARD_H - 4} rx="20" fill="url(#xqb-frame)" />
            <rect x="7" y="7" width={BOARD_W - 14} height={BOARD_H - 14} rx="16" fill="none" stroke="rgba(255,220,160,.22)" strokeWidth="1.5" />
            <rect x="16" y="16" width={BOARD_W - 32} height={BOARD_H - 32} rx="9" fill="url(#xqb-wood)" />
            <rect x="16" y="16" width={BOARD_W - 32} height={BOARD_H - 32} rx="9" filter="url(#xqb-grain)" opacity="0.55" />
            <rect x="16" y="16" width={BOARD_W - 32} height={BOARD_H - 32} rx="9" fill="url(#xqb-vignette)" />
            <rect x="16.5" y="16.5" width={BOARD_W - 33} height={BOARD_H - 33} rx="9" fill="none" stroke="rgba(60,30,8,.55)" strokeWidth="2" />

            <g filter="url(#xqb-ink)">
                <rect x={xs(0) - 6} y={ys(0) - 6} width={8 * CELL + 12} height={9 * CELL + 12} fill="none" stroke={INK} strokeWidth="3.2" />
                <path d={grid.join(' ')} fill="none" stroke={INK} strokeWidth="1.7" strokeLinecap="square" />
                <path d={marks} fill="none" stroke={INK} strokeWidth="1.6" />
            </g>

            <g className="bg-kai" fill="#6b3f1a" fontSize="38" fontWeight="900" textAnchor="middle" dominantBaseline="central" opacity="0.82">
                <text x={(xs(1) + xs(3)) / 2} y={riverY} letterSpacing="22">楚河</text>
                <text x={(xs(5) + xs(7)) / 2} y={riverY} letterSpacing="22">漢界</text>
            </g>

            <g fill="#7a4d26" fontSize="15" fontWeight="800" textAnchor="middle" dominantBaseline="central">
                {top.map((t, i) => <text key={`t${i}`} x={xs(i)} y={30}>{t}</text>)}
                {bottom.map((t, i) => <text key={`b${i}`} x={xs(i)} y={BOARD_H - 28}>{t}</text>)}
            </g>
        </svg>
    );
});
