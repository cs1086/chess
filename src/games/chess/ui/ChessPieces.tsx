import React from 'react';

/*
 * 西洋棋棋子（原創的 SVG 圖形）。100×100 的座標，底座在下方。
 * 白子是象牙色、黑子是烏木色；漸層定義在 <ChessPieceDefs />（每個畫面放一次）。
 */

export type PieceKind = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

const BASE = 'M24 90 H76 Q81 90 81 85 V83 Q81 78 76 78 H24 Q19 78 19 83 V85 Q19 90 24 90 Z';

/** 每種棋子的主體（填色）和細節線（描邊） */
const SHAPES: Record<PieceKind, { body: string[]; detail?: string; dots?: [number, number, number][] }> = {
    p: {
        body: [
            BASE,
            'M31 78 C32 66 39 58 42 52 H58 C61 58 68 66 69 78 Z',
            'M37 46 H63 Q66 46 66 49 V50 Q66 53 63 53 H37 Q34 53 34 50 V49 Q34 46 37 46 Z',
            'M50 18 A13.5 13.5 0 1 1 49.99 18 Z',
        ],
    },
    r: {
        body: [
            BASE,
            'M31 78 L35 47 H65 L69 78 Z',
            'M30 38 H70 V47 H30 Z',
            'M27 38 V20 H37 V27 H45 V20 H55 V27 H63 V20 H73 V38 Z',
        ],
        detail: 'M36 56 H64 M35 68 H65',
    },
    b: {
        body: [
            BASE,
            'M33 78 C36 67 41 61 44 55 H56 C59 61 64 67 67 78 Z',
            'M37 48 H63 Q66 48 66 51 V52 Q66 55 63 55 H37 Q34 55 34 52 V51 Q34 48 37 48 Z',
            'M50 15 C39 24 33 33 36 42 C38 47 62 47 64 42 C67 33 61 24 50 15 Z',
        ],
        detail: 'M55 25 L45 37 M40 51.5 H60',
        dots: [[50, 11, 4.6]],
    },
    n: {
        body: [
            BASE,
            'M31 78 C30 66 35 58 45 53 C39 52 32 54 27 58 C22 61 17 57 19 51 C21 45 30 37 35 31 C38 26 42 21 46 17 L49 9 L54 16 C66 18 78 30 78 50 C78 62 74 71 71 78 Z',
        ],
        detail: 'M55 18 C65 24 71 35 72 48 M32 56 C36 54 40 53 44 53',
        dots: [[41, 30, 2.8], [24, 53, 1.5]],
    },
    q: {
        body: [
            BASE,
            'M30 78 C34 63 40 55 42 47 H58 C60 55 66 63 70 78 Z',
            'M35 41 H65 Q68 41 68 44 V45 Q68 48 65 48 H35 Q32 48 32 45 V44 Q32 41 35 41 Z',
            'M31 41 L23 21 L32 33 L37 15 L44 31 L50 11 L56 31 L63 15 L68 33 L77 21 L69 41 Z',
        ],
        detail: 'M38 60 H62',
        dots: [[23, 19, 3.6], [37, 13, 3.6], [50, 9, 3.8], [63, 13, 3.6], [77, 19, 3.6]],
    },
    k: {
        body: [
            BASE,
            'M31 78 C35 63 41 55 43 47 H57 C59 55 65 63 69 78 Z',
            'M35 41 H65 Q68 41 68 44 V45 Q68 48 65 48 H35 Q32 48 32 45 V44 Q32 41 35 41 Z',
            'M33 41 C27 31 35 23 50 26 C65 23 73 31 67 41 Z',
            'M46.5 4 H53.5 V11 H59 V17 H53.5 V26 H46.5 V17 H41 V11 H46.5 Z',
        ],
        detail: 'M38 60 H62 M50 29 V38',
    },
};

/** 漸層（白子象牙、黑子烏木）；每個畫面放一次 */
export const ChessPieceDefs = React.memo(function ChessPieceDefs() {
    return (
        <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
            <defs>
                <linearGradient id="cp-ivory" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fffdf6" />
                    <stop offset="0.45" stopColor="#f3e7cc" />
                    <stop offset="1" stopColor="#cdb385" />
                </linearGradient>
                <linearGradient id="cp-ebony" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#5b4b40" />
                    <stop offset="0.4" stopColor="#2c231d" />
                    <stop offset="1" stopColor="#0f0b09" />
                </linearGradient>
            </defs>
        </svg>
    );
});

interface ChessPieceProps {
    kind: PieceKind;
    /** 0 白、1 黑 */
    color: number;
    size?: number;
    className?: string;
}

/** 一顆棋子 */
export const ChessPiece = React.memo(function ChessPiece({ kind, color, size = 64, className }: ChessPieceProps) {
    const shape = SHAPES[kind];
    const white = color === 0;
    const fill = white ? 'url(#cp-ivory)' : 'url(#cp-ebony)';
    const line = white ? '#2b1d12' : '#080605';
    const detail = white ? 'rgba(60, 38, 18, 0.75)' : 'rgba(226, 204, 160, 0.78)';
    return (
        <svg className={className} width={size} height={size} viewBox="0 0 100 100" aria-hidden>
            <g fill={fill} stroke={line} strokeWidth={3} strokeLinejoin="round">
                {shape.body.map((d, i) => <path key={i} d={d} />)}
                {shape.dots?.map(([cx, cy, r], i) => (kind === 'n' ? null : <circle key={`d${i}`} cx={cx} cy={cy} r={r} />))}
            </g>
            {shape.detail && <path d={shape.detail} fill="none" stroke={detail} strokeWidth={2.4} strokeLinecap="round" />}
            {kind === 'n' && shape.dots?.map(([cx, cy, r], i) => <circle key={`e${i}`} cx={cx} cy={cy} r={r} fill={white ? '#2b1d12' : '#e9d9b6'} />)}
        </svg>
    );
});
