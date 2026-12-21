import { useId, type ReactNode } from 'react';
import type { WwRole } from '..';

/*
 * 角色圖（原創向量圖，100×100）。座位、發身分、結果、規則共用，大小由 CSS 決定。
 * 只在「知道這個人身分」的地方畫（規則見 view.ts 的 portraitRole）。
 */

interface Look { top: string; bottom: string; glow: string; edge: string }

const LOOK: Record<WwRole, Look> = {
    wolf: { top: '#5c1a28', bottom: '#14050b', glow: '#ff8f86', edge: '#ff8f86' },
    seer: { top: '#3c2574', bottom: '#0e0722', glow: '#c7a8ff', edge: '#c7a8ff' },
    witch: { top: '#17503f', bottom: '#05130f', glow: '#7fe3bc', edge: '#7fe3bc' },
    hunter: { top: '#5e3315', bottom: '#160a03', glow: '#ffb27a', edge: '#ffb27a' },
    idiot: { top: '#5a4818', bottom: '#161104', glow: '#f2d16b', edge: '#f2d16b' },
    guard: { top: '#18406f', bottom: '#050d1b', glow: '#8cc8ff', edge: '#8cc8ff' },
    villager: { top: '#2e4a40', bottom: '#09130f', glow: '#ffd27a', edge: '#c9d8d1' },
};

/** 四角星 */
const sparkle = (x: number, y: number, r: number) => {
    const k = r * 0.28;
    return `M${x} ${y - r}L${x + k} ${y - k}L${x + r} ${y}L${x + k} ${y + k}L${x} ${y + r}L${x - k} ${y + k}L${x - r} ${y}L${x - k} ${y - k}Z`;
};

const Stars = ({ points, fill }: { points: [number, number, number][]; fill: string }) => (
    <g fill={fill}>{points.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} opacity={0.4 + r * 0.25} />)}</g>
);

type Draw = (id: (name: string) => string) => ReactNode;
const url = (id: string) => `url(#${id})`;

const DRAW: Record<WwRole, Draw> = {
    // 狼人：滿月前的狼頭，眼睛發光
    wolf: id => (
        <>
            <defs>
                <radialGradient id={id('moon')} cx="42%" cy="38%" r="62%">
                    <stop offset="0" stopColor="#fff7ea" />
                    <stop offset=".68" stopColor="#ffd5b6" />
                    <stop offset="1" stopColor="#ec9c86" />
                </radialGradient>
            </defs>
            <Stars fill="#ffd9cf" points={[[13, 15, 1.1], [86, 12, 1.2], [90, 70, 0.9], [9, 74, 0.8]]} />
            <circle cx="50" cy="40" r="31" fill={url(id('moon'))} />
            <g fill="#e09a86" opacity=".38">
                <circle cx="36" cy="27" r="4.2" /><circle cx="66" cy="24" r="2.8" /><circle cx="71" cy="47" r="5" />
            </g>
            <path d="M50 30L60 32L73 14L77 38L83 51L76 53L80 63L70 65L66 77L58 85L50 91L42 85L34 77L30 65L20 63L24 53L17 51L23 38L27 14L40 32Z" fill="#26111b" />
            <path d="M50 30L60 32L73 14L77 38L83 51L76 53L80 63L70 65L66 77L58 85L50 91Z" fill="#180910" />
            <path d="M29 20L37.5 31.5L25.5 35Z" fill="#8a3140" />
            <path d="M71 20L62.5 31.5L74.5 35Z" fill="#682330" />
            <path d="M50 38L57.5 48L61.5 62L57 75L50 81L43 75L38.5 62L42.5 48Z" fill="#3d1925" />
            <path d="M50 38L53.5 46L50 52L46.5 46Z" fill="#5e2636" />
            <path d="M30 50L44 54.5L35 58.5Z" fill="#ffcf5a" />
            <path d="M70 50L56 54.5L65 58.5Z" fill="#ffcf5a" />
            <circle cx="38.6" cy="55" r="1.5" fill="#2b0909" />
            <circle cx="61.4" cy="55" r="1.5" fill="#2b0909" />
            <path d="M44.5 73.5H55.5L50 80Z" fill="#090205" />
            <path d="M50 80V84.5M50 84.5L45.5 87M50 84.5L54.5 87" stroke="#090205" strokeWidth="1.5" strokeLinecap="round" fill="none" />
        </>
    ),
    // 預言家：水晶球裡的眼睛
    seer: id => (
        <>
            <defs>
                <radialGradient id={id('ball')} cx="40%" cy="34%" r="70%">
                    <stop offset="0" stopColor="#f8f2ff" />
                    <stop offset=".45" stopColor="#b796ff" />
                    <stop offset="1" stopColor="#47278f" />
                </radialGradient>
                <linearGradient id={id('stand')} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#f9e4ac" />
                    <stop offset="1" stopColor="#966828" />
                </linearGradient>
            </defs>
            <g fill="#efe4ff">
                <path d={sparkle(19, 20, 5.5)} />
                <path d={sparkle(82, 17, 3.8)} opacity=".85" />
                <path d={sparkle(86, 57, 2.8)} opacity=".7" />
                <path d={sparkle(13, 60, 2.6)} opacity=".6" />
            </g>
            <path d="M32 87Q50 93 68 87L63.5 74.5Q50 69.5 36.5 74.5Z" fill={url(id('stand'))} />
            <ellipse cx="50" cy="73.8" rx="14" ry="3.2" fill="#fcebc0" />
            <circle cx="50" cy="46" r="26.5" fill={url(id('ball'))} />
            <circle cx="50" cy="46" r="26.5" fill="none" stroke="#f1e8ff" strokeOpacity=".55" strokeWidth="1.2" />
            <path d="M29 56Q39 50 49 55.5T71 53" stroke="#fff" strokeOpacity=".28" strokeWidth="2" fill="none" strokeLinecap="round" />
            <path d="M32.5 46Q50 30.5 67.5 46Q50 61.5 32.5 46Z" fill="#fcf8ff" />
            <circle cx="50" cy="46" r="8.2" fill="#6b3fd0" />
            <circle cx="50" cy="46" r="3.7" fill="#170833" />
            <circle cx="52.7" cy="43.3" r="1.9" fill="#fff" />
            <ellipse cx="38.5" cy="31.5" rx="7.5" ry="3.6" transform="rotate(-32 38.5 31.5)" fill="#fff" opacity=".55" />
        </>
    ),
    // 女巫：尖帽、帽簷下的眼睛，左邊解藥、右邊毒藥
    witch: id => (
        <>
            <defs>
                <linearGradient id={id('hat')} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#3d2c63" />
                    <stop offset="1" stopColor="#130b23" />
                </linearGradient>
            </defs>
            <g fill="#d9fff0">
                <path d={sparkle(15, 19, 3.6)} opacity=".8" />
                <path d={sparkle(85, 27, 2.8)} opacity=".7" />
                <path d={sparkle(50, 92, 2.2)} opacity=".5" />
            </g>
            <path d="M35 52Q32 68 38.5 80Q42 73 42.5 66.5Q50 72.5 57.5 66.5Q58 73 61.5 80Q68 68 65 52Z" fill="#0d0817" />
            <g fill="#9dffd6">
                <ellipse cx="45" cy="62.6" rx="4.2" ry="2.6" opacity=".22" />
                <ellipse cx="55" cy="62.6" rx="4.2" ry="2.6" opacity=".22" />
                <ellipse cx="45" cy="62.6" rx="2.4" ry="1.5" />
                <ellipse cx="55" cy="62.6" rx="2.4" ry="1.5" />
            </g>
            <path d="M28.5 51Q41 46 43 31Q46 14.5 63 7.5Q56.5 19 58.5 31Q60.5 45 71.5 51Z" fill={url(id('hat'))} />
            <path d="M43 31Q46 14.5 63 7.5Q53 19 51.5 32Q50.5 42 47 48Z" fill="#fff" opacity=".07" />
            <path d="M35.5 47Q50 42.8 64.5 47L66 51.6Q50 47.4 34 51.6Z" fill="#3fbf8e" />
            <rect x="46" y="44.4" width="8" height="6.2" rx="1" fill="none" stroke="#f3d28e" strokeWidth="1.4" />
            <ellipse cx="50" cy="53" rx="35" ry="6.6" fill="#1c1231" />
            <path d="M15.5 53Q50 44.8 84.5 53" stroke="#5d4890" strokeWidth="1" fill="none" />
            {/* 解藥 */}
            <rect x="22.3" y="61.5" width="7.4" height="7.5" fill="#d6fff0" opacity=".3" />
            <rect x="21.2" y="58.5" width="9.6" height="4.2" rx="1.1" fill="#bb8b56" />
            <circle cx="26" cy="78.5" r="10.8" fill="#d6fff0" opacity=".18" />
            <path d="M15.2 78.5A10.8 10.8 0 0 0 36.8 78.5Z" fill="#34d497" />
            <circle cx="26" cy="78.5" r="10.8" fill="none" stroke="#d6fff0" strokeOpacity=".75" strokeWidth="1.2" />
            <circle cx="22.6" cy="83" r="1.4" fill="#e6fff6" opacity=".85" />
            <circle cx="28.8" cy="81" r="1" fill="#e6fff6" opacity=".85" />
            <ellipse cx="21.5" cy="72.5" rx="2.4" ry="1.4" transform="rotate(-35 21.5 72.5)" fill="#fff" opacity=".45" />
            {/* 毒藥 */}
            <rect x="70.3" y="59.5" width="7.4" height="6.5" fill="#f0d6ff" opacity=".3" />
            <rect x="69.2" y="56.5" width="9.6" height="4.2" rx="1.1" fill="#bb8b56" />
            <rect x="64.5" y="65" width="19" height="23.5" rx="5" fill="#f0d6ff" opacity=".18" />
            <path d="M64.5 73.5H83.5V83.5A5 5 0 0 1 78.5 88.5H69.5A5 5 0 0 1 64.5 83.5Z" fill="#b24ad6" />
            <rect x="64.5" y="65" width="19" height="23.5" rx="5" fill="none" stroke="#f0d6ff" strokeOpacity=".75" strokeWidth="1.2" />
            <circle cx="74" cy="79.2" r="3.3" fill="#fbeaff" />
            <rect x="72.3" y="81.4" width="3.4" height="2.4" rx=".5" fill="#fbeaff" />
            <circle cx="72.8" cy="79" r=".85" fill="#3a0c4a" />
            <circle cx="75.2" cy="79" r=".85" fill="#3a0c4a" />
        </>
    ),
    // 獵人：獵槍和準星
    hunter: () => (
        <>
            <Stars fill="#ffe2c9" points={[[14, 14, 1.1], [87, 86, 1], [12, 88, 0.8]]} />
            <g transform="rotate(-34 50 50)">
                <path d="M5 45.5L30 47.2L35.5 52L29.5 58.5L8.5 61.5Q2 54 5 45.5Z" fill="#94602e" />
                <path d="M8.5 50L28 50.8M9.5 55L27.5 54.6" stroke="#b77d40" strokeWidth="1.1" />
                <rect x="29" y="45.6" width="24.5" height="7.8" rx="1.6" fill="#3e4450" />
                <rect x="52.5" y="46.2" width="43" height="3.8" rx="1" fill="#6f7886" />
                <rect x="52.5" y="50" width="41" height="2.8" rx="1" fill="#4b525e" />
                <rect x="53.5" y="50.4" width="17.5" height="5.4" rx="2.3" fill="#a66b34" />
                <path d="M37 53.4Q38.6 59.8 44.5 58.2" stroke="#3e4450" strokeWidth="1.7" fill="none" />
            </g>
            <circle cx="50" cy="50" r="24" fill="none" stroke="#ffb27a" strokeWidth="3.8" />
            <circle cx="50" cy="50" r="12.5" fill="none" stroke="#ffd9bd" strokeWidth="1.3" opacity=".75" />
            <path d="M50 18.5V35M50 65V81.5M18.5 50H35M65 50H81.5" stroke="#ffb27a" strokeWidth="3.4" strokeLinecap="round" />
            <circle cx="50" cy="50" r="3" fill="#ff6a4d" />
        </>
    ),
    // 白痴：小丑帽和笑臉
    idiot: () => (
        <>
            <g fill="#fff3c4">
                <path d={sparkle(85, 75, 3.2)} opacity=".75" />
                <path d={sparkle(15, 78, 2.6)} opacity=".65" />
            </g>
            <path d="M27 61C21 49 15 41 11 37C22.5 36 35.5 43 43.5 56Z" fill="#a1327a" />
            <path d="M73 61C79 49 85 41 89 37C77.5 36 64.5 43 56.5 56Z" fill="#82265f" />
            <path d="M40 57.5C42 41 46 27 50 15C54 27 58 41 60 57.5Z" fill="#f4d46f" />
            <path d="M50 15C54 27 58 41 60 57.5H50Z" fill="#d6b04a" />
            <circle cx="50" cy="74.5" r="15.5" fill="#f8e7cc" />
            <path d="M41.5 72.5Q44.5 68.8 47.5 72.5M52.5 72.5Q55.5 68.8 58.5 72.5" stroke="#3a2412" strokeWidth="1.7" fill="none" strokeLinecap="round" />
            <path d="M40.8 78.3Q50 89.5 59.2 78.3Q50 82 40.8 78.3Z" fill="#7a1f33" />
            <circle cx="39.6" cy="77.6" r="2.5" fill="#ff9fa8" opacity=".6" />
            <circle cx="60.4" cy="77.6" r="2.5" fill="#ff9fa8" opacity=".6" />
            <path d="M25 58Q50 50.5 75 58V65.5Q50 58 25 65.5Z" fill="#e5bb40" />
            <path d="M31.5 60.6l3-3 3 3-3 3ZM47 57.2l3-3 3 3-3 3ZM62.5 60.6l3-3 3 3-3 3Z" fill="#a1327a" />
            {([[11, 37], [50, 14], [89, 37]] as const).map(([x, y]) => (
                <g key={x}>
                    <circle cx={x} cy={y} r="4.8" fill="#ffd95e" stroke="#8a6a12" strokeWidth=".8" />
                    <circle cx={x - 1.6} cy={y - 1.7} r="1.3" fill="#fff8d8" opacity=".8" />
                    <path d={`M${x - 2.4} ${y + 2.3}H${x + 2.4}`} stroke="#7a5c0e" strokeWidth="1.1" strokeLinecap="round" />
                </g>
            ))}
        </>
    ),
    // 守衛：交叉長矛、盾牌和城塔
    guard: id => (
        <>
            <defs>
                <linearGradient id={id('shield')} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#4d93dc" />
                    <stop offset="1" stopColor="#153866" />
                </linearGradient>
            </defs>
            <Stars fill="#d8ecff" points={[[12, 50, 0.9], [88, 50, 1], [50, 6.5, 0.9]]} />
            <path d="M16 86L80 22M84 86L20 22" stroke="#b9c8d8" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M78.5 23.5Q85.5 21 88 13.5Q80.5 16 78.5 23.5ZM21.5 23.5Q19.5 16 12 13.5Q14.5 21 21.5 23.5Z" fill="#e8f1fa" />
            <path d="M50 14L77 23Q79 55 70 69Q62 80 50 88Q38 80 30 69Q21 55 23 23Z" fill={url(id('shield'))} stroke="#e3edf7" strokeWidth="2.6" strokeLinejoin="round" />
            <path d="M50 20.5L71.5 27.6Q72.6 54 65 66Q58.5 75 50 81Q41.5 75 35 66Q27.4 54 28.5 27.6Z" fill="none" stroke="#a9d2ff" strokeOpacity=".55" strokeWidth="1.2" />
            <path d="M40 37.5H44.5V41.5H47.75V37.5H52.25V41.5H55.5V37.5H60V46.5H58V66H42V46.5H40Z" fill="#eef6ff" />
            <path d="M47.2 66V60.5A2.8 2.8 0 0 1 52.8 60.5V66Z" fill="#1d4377" />
            <rect x="49" y="49.5" width="2" height="5.5" rx="1" fill="#1d4377" />
        </>
    ),
    // 平民：山坡上亮著燈的小屋
    villager: id => (
        <>
            <defs>
                <radialGradient id={id('lamp')}>
                    <stop offset="0" stopColor="#ffd27a" stopOpacity=".8" />
                    <stop offset="1" stopColor="#ffd27a" stopOpacity="0" />
                </radialGradient>
            </defs>
            <Stars fill="#eef5f1" points={[[44, 12, 1], [86, 18, 1.2], [90, 44, 0.8], [8, 40, 0.9], [36, 22, 0.7]]} />
            <path d="M22 11A10 10 0 0 0 22 31A13 13 0 0 1 22 11Z" fill="#f6eed6" />
            <path d="M66.5 27Q62 21.5 67 17.5Q72 13.5 68 7.5" stroke="#e4eee9" strokeOpacity=".45" strokeWidth="2.3" fill="none" strokeLinecap="round" />
            <path d="M0 80Q22 68 46 75Q72 83 100 70V100H0Z" fill="#1b362d" />
            <rect x="61.5" y="30" width="8" height="14" fill="#5e4b3b" />
            <rect x="60.3" y="27.8" width="10.4" height="3.2" fill="#715c48" />
            <rect x="29" y="49" width="42" height="30" fill="#7b6551" />
            <path d="M29 56H71M29 63H71M29 70H71" stroke="#6a5544" strokeWidth="1" />
            <path d="M22 51L50 27L78 51Z" fill="#9c4434" />
            <path d="M22 51L50 27L78 51" fill="none" stroke="#c9644e" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
            <circle cx="40.5" cy="61" r="14" fill={url(id('lamp'))} />
            <rect x="34.5" y="55" width="12" height="12" rx="1" fill="#ffd47e" />
            <path d="M40.5 55V67M34.5 61H46.5" stroke="#5b3f22" strokeWidth="1.4" />
            <path d="M54 79V64.5A5 5 0 0 1 64 64.5V79Z" fill="#3b2a1d" />
            <circle cx="61.4" cy="72" r=".95" fill="#e6c489" />
            <path d="M0 89Q30 80 56 86Q80 92 100 84V100H0Z" fill="#10241d" />
        </>
    ),
};

/** 角色圖：data-role-art 是角色代號（測試用） */
export function RoleArt({ role, className }: { role: WwRole; className?: string }) {
    const uid = useId().replace(/[^\w-]/g, '');
    const id = (name: string) => `ww${uid}${name}`;
    const look = LOOK[role];
    return (
        <svg viewBox="0 0 100 100" className={className ? `ww-art ${className}` : 'ww-art'} data-role-art={role} aria-hidden="true" focusable="false">
            <defs>
                <linearGradient id={id('bg')} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={look.top} />
                    <stop offset="1" stopColor={look.bottom} />
                </linearGradient>
                <radialGradient id={id('glow')} cx="50%" cy="44%" r="52%">
                    <stop offset="0" stopColor={look.glow} stopOpacity=".42" />
                    <stop offset="1" stopColor={look.glow} stopOpacity="0" />
                </radialGradient>
                <clipPath id={id('card')}><rect width="100" height="100" rx="18" /></clipPath>
            </defs>
            <g clipPath={url(id('card'))}>
                <rect width="100" height="100" fill={url(id('bg'))} />
                <rect width="100" height="100" fill={url(id('glow'))} />
                {DRAW[role](id)}
            </g>
            <rect x="2" y="2" width="96" height="96" rx="16" fill="none" stroke={look.edge} strokeOpacity=".6" strokeWidth="2.4" />
        </svg>
    );
}
