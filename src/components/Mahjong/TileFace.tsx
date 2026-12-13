import React from 'react';
import type { MahjongSuit } from '../../types';

/*
 * 麻將牌面（SVG 繪製）。座標以 60×80 的直立牌面為準；
 * rotate 用來畫橫放的牌（左右兩家的牌河、副露），整個牌面跟著轉。
 */

export type TileRotation = 0 | 90 | 180 | 270;

const INK = '#1c2a5c';
const RED = '#c0262d';
const GREEN = '#167a3c';
const BLUE = '#1f4fa3';
const IVORY = '#fbf7ea';
const KAI = "'Kaiti TC','BiauKai','DFKai-SB','STKaiti','KaiTi','TW-Kai','Noto Serif TC','Songti TC',serif";

const NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const WINDS = ['東', '南', '西', '北'];
const FLOWERS = ['春', '夏', '秋', '冬', '梅', '蘭', '菊', '竹'];
const FLOWER_COLORS = ['#2e7d32', '#c62828', '#d35400', '#1f4fa3', '#c2185b', '#7b1fa2', '#b7860b', '#2e7d32'];

// ---------- 筒 ----------

function Dot({ x, y, r, color, inner }: { x: number; y: number; r: number; color: string; inner?: string }) {
    return (
        <g>
            <circle cx={x} cy={y} r={r} fill={color} />
            <circle cx={x} cy={y} r={r * 0.7} fill={IVORY} />
            <circle cx={x} cy={y} r={r * 0.48} fill={inner ?? color} />
            <circle cx={x} cy={y} r={r * 0.16} fill={IVORY} />
        </g>
    );
}

type DotSpec = [number, number, string];
const B = BLUE, G = GREEN, R = RED;
const DOT_LAYOUTS: Record<number, { r: number; dots: DotSpec[] }> = {
    2: { r: 10.5, dots: [[30, 22, G], [30, 58, B]] },
    3: { r: 9.5, dots: [[14, 16, B], [30, 40, R], [46, 64, G]] },
    4: { r: 10, dots: [[17, 22, B], [43, 22, G], [17, 58, G], [43, 58, B]] },
    5: { r: 9, dots: [[16, 17, B], [44, 17, G], [30, 40, R], [16, 63, G], [44, 63, B]] },
    6: { r: 8.6, dots: [[17, 15, G], [43, 15, G], [17, 44, R], [43, 44, R], [17, 66, R], [43, 66, R]] },
    7: { r: 7.4, dots: [[12, 12, G], [30, 20, G], [48, 28, G], [18, 48, R], [42, 48, R], [18, 68, R], [42, 68, R]] },
    8: { r: 7.8, dots: [[18, 13, B], [42, 13, B], [18, 31, B], [42, 31, B], [18, 49, B], [42, 49, B], [18, 67, B], [42, 67, B]] },
    9: { r: 7.8, dots: [[13, 16, B], [30, 16, B], [47, 16, B], [13, 40, R], [30, 40, R], [47, 40, R], [13, 64, G], [30, 64, G], [47, 64, G]] },
};

function Circles({ value }: { value: number }) {
    if (value === 1) {
        return (
            <g>
                <circle cx={30} cy={40} r={21} fill={GREEN} />
                <circle cx={30} cy={40} r={18.2} fill={IVORY} />
                {Array.from({ length: 12 }, (_, i) => {
                    const a = (i / 12) * Math.PI * 2;
                    return <circle key={i} cx={30 + Math.cos(a) * 14.6} cy={40 + Math.sin(a) * 14.6} r={2.3} fill={i % 2 ? BLUE : RED} />;
                })}
                <circle cx={30} cy={40} r={10} fill={RED} />
                <circle cx={30} cy={40} r={6.6} fill={IVORY} />
                <circle cx={30} cy={40} r={4} fill={BLUE} />
                <circle cx={30} cy={40} r={1.4} fill={IVORY} />
            </g>
        );
    }
    const layout = DOT_LAYOUTS[value];
    return <g>{layout.dots.map(([x, y, c], i) => <Dot key={i} x={x} y={y} r={layout.r} color={c} />)}</g>;
}

// ---------- 條 ----------

function Stick({ x, y, h, color = GREEN, angle = 0 }: { x: number; y: number; h: number; color?: string; angle?: number }) {
    return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`}>
            <rect x={-3.7} y={-h / 2} width={7.4} height={h} rx={3.3} fill={color} />
            <rect x={-1.3} y={-h / 2 + 2.4} width={2.6} height={h - 4.8} rx={1.3} fill="#fff" opacity={0.32} />
            <rect x={-4.3} y={-h / 2} width={8.6} height={2.4} rx={1.2} fill={color} />
            <rect x={-4.3} y={h / 2 - 2.4} width={8.6} height={2.4} rx={1.2} fill={color} />
            <rect x={-4.3} y={-1.1} width={8.6} height={2.2} rx={1.1} fill={color} />
            <rect x={-3.7} y={-0.35} width={7.4} height={0.7} fill={IVORY} opacity={0.9} />
        </g>
    );
}

type StickSpec = [number, number, string?, number?];
const STICK_LAYOUTS: Record<number, { h: number; sticks: StickSpec[] }> = {
    2: { h: 27, sticks: [[30, 23], [30, 57]] },
    3: { h: 27, sticks: [[30, 23], [19, 57], [41, 57]] },
    4: { h: 27, sticks: [[19, 23], [41, 23], [19, 57], [41, 57]] },
    5: { h: 25, sticks: [[15, 22], [45, 22], [30, 40, RED], [15, 58], [45, 58]] },
    6: { h: 27, sticks: [[14, 23], [30, 23], [46, 23], [14, 57], [30, 57], [46, 57]] },
    7: { h: 20, sticks: [[30, 14, RED], [14, 42], [30, 42], [46, 42], [14, 66], [30, 66], [46, 66]] },
    8: { h: 27, sticks: [[10, 23], [24, 23, GREEN, 24], [36, 23, GREEN, -24], [50, 23], [10, 57], [24, 57, GREEN, -24], [36, 57, GREEN, 24], [50, 57]] },
    9: { h: 20, sticks: [[14, 16], [30, 16, RED], [46, 16], [14, 40], [30, 40, RED], [46, 40], [14, 64], [30, 64, RED], [46, 64]] },
};

/** 一條：一隻原創的小鳥 */
function Bird() {
    return (
        <g>
            <path d="M22 47 Q8 50 5 64 Q15 60 22 53 Z" fill={BLUE} />
            <path d="M23 50 Q14 60 14 72 Q22 64 26 54 Z" fill={RED} />
            <path d="M27 52 Q26 63 32 71 Q34 61 31 52 Z" fill={GREEN} />
            <ellipse cx={31} cy={44} rx={13} ry={10} fill={GREEN} />
            <path d="M24 41 Q32 33 41 41 Q33 49 24 41 Z" fill="#2fa862" />
            <circle cx={40} cy={30} r={7.2} fill={GREEN} />
            <path d="M36 24 Q37 16 43 16 Q42 21 39 24 Z" fill={RED} />
            <path d="M46.5 28.5 L54 31 L46.5 33 Z" fill="#e0a526" />
            <circle cx={42.2} cy={28.6} r={1.8} fill="#fff" />
            <circle cx={42.6} cy={28.7} r={0.9} fill="#111" />
            <path d="M29 53 L27 61 M34 53 L35 61" stroke={RED} strokeWidth={1.8} strokeLinecap="round" />
        </g>
    );
}

function Bamboo({ value }: { value: number }) {
    if (value === 1) return <Bird />;
    const layout = STICK_LAYOUTS[value];
    return <g>{layout.sticks.map(([x, y, c, a], i) => <Stick key={i} x={x} y={y} h={layout.h} color={c} angle={a} />)}</g>;
}

// ---------- 字、花 ----------

const Glyph = ({ text, y, size, color, weight = 700 }: { text: string; y: number; size: number; color: string; weight?: number }) => (
    <text x={30} y={y} fontSize={size} fill={color} fontFamily={KAI} fontWeight={weight} textAnchor="middle" dominantBaseline="central">
        {text}
    </text>
);

function FlowerMotif({ color }: { color: string }) {
    return (
        <g transform="translate(47 67)">
            <path d="M-12 8 Q-6 0 0 0" stroke="#2e7d32" strokeWidth={1.4} fill="none" />
            {[0, 72, 144, 216, 288].map(a => (
                <ellipse key={a} cx={0} cy={-3.4} rx={2.3} ry={3.6} fill={color} opacity={0.85} transform={`rotate(${a})`} />
            ))}
            <circle r={1.6} fill="#f2c94c" />
        </g>
    );
}

function Face({ suit, value }: { suit: MahjongSuit; value: number }) {
    switch (suit) {
        case 'tong':
            return <Circles value={value} />;
        case 'tiao':
            return <Bamboo value={value} />;
        case 'wan':
            return (
                <g>
                    <Glyph text={NUMERALS[value - 1]} y={25} size={27} color={INK} />
                    <Glyph text="萬" y={58} size={30} color={RED} />
                </g>
            );
        case 'wind':
            return <Glyph text={WINDS[value - 1]} y={41} size={42} color={INK} weight={800} />;
        case 'dragon':
            if (value === 1) return <Glyph text="中" y={41} size={46} color={RED} weight={800} />;
            if (value === 2) return <Glyph text="發" y={41} size={44} color={GREEN} weight={800} />;
            return (
                <g fill="none" stroke={BLUE}>
                    <rect x={11} y={13} width={38} height={54} rx={3} strokeWidth={3.2} />
                    <rect x={16.5} y={18.5} width={27} height={43} rx={1.5} strokeWidth={1.3} />
                </g>
            );
        case 'flower': {
            const color = FLOWER_COLORS[value - 1];
            return (
                <g>
                    <text x={9} y={14} fontSize={12} fill={value <= 4 ? RED : BLUE} fontFamily={KAI} fontWeight={700} textAnchor="middle" dominantBaseline="central">
                        {((value - 1) % 4) + 1}
                    </text>
                    <Glyph text={FLOWERS[value - 1]} y={40} size={33} color={color} weight={800} />
                    <FlowerMotif color={color} />
                </g>
            );
        }
        default:
            return null;
    }
}

const TRANSFORMS: Record<TileRotation, string | undefined> = {
    0: undefined,
    90: 'translate(80 0) rotate(90)',
    180: 'rotate(180 30 40)',
    270: 'translate(0 60) rotate(-90)',
};

export const TileFace = React.memo(function TileFace({ suit, value, rotate = 0 }: { suit: MahjongSuit; value: number; rotate?: TileRotation }) {
    const sideways = rotate === 90 || rotate === 270;
    return (
        <svg viewBox={sideways ? '0 0 80 60' : '0 0 60 80'} width="100%" height="100%" aria-hidden="true">
            <g transform={TRANSFORMS[rotate]}>
                <Face suit={suit} value={value} />
            </g>
        </svg>
    );
});
