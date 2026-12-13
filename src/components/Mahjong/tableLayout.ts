import type { TileRotation } from './TileFace';

/** 牌桌共用的常數與小工具（元件以外的東西放這裡，熱更新才不會壞） */

export type SeatPos = 'bottom' | 'right' | 'top' | 'left';

/** 牌要轉多少度才會「面向」那個座位的人 */
export const ROTATION: Record<SeatPos, TileRotation> = { bottom: 0, right: 270, top: 180, left: 90 };

export const WIND_CHARS = ['東', '南', '西', '北'];

export const isBotId = (id: string) => id.startsWith('bot_');

export function formatScore(n: number) {
    const s = Math.abs(n).toLocaleString('en-US');
    return n > 0 ? `+${s}` : n < 0 ? `-${s}` : '0';
}

export interface SeatTimer {
    startedAt: number;
    limitMs: number;
}

export type TileSize = 'xs' | 'sm' | 'river' | 'md' | 'lg';

// [寬, 高, 厚度]
const TILE_SIZES: Record<TileSize, [number, number, number]> = {
    xs: [20, 27, 2],
    sm: [27, 37, 3],
    river: [31, 42, 3],
    md: [37, 50, 4],
    lg: [52, 71, 6],
};

/** 牌在畫面上的寬、高、厚度；橫放（90/270 度）時寬高互換 */
export const tileBox = (size: TileSize, rotate: TileRotation = 0) => {
    const [w, h, d] = TILE_SIZES[size];
    return rotate === 90 || rotate === 270 ? { w: h, h: w, d } : { w, h, d };
};

/** 發牌動畫：骰子擲完（約 1.5 秒）後，手牌一張張落下 */
const DEAL_START_MS = 1500;
const DEAL_STEP_MS = 40;
export const dealStyle = (index: number): { className: string; style: { animationDelay: string } } => ({
    className: 'mj-deal-in',
    style: { animationDelay: `${DEAL_START_MS + index * DEAL_STEP_MS}ms` },
});

/** 喊牌（吃、碰、胡…）出現的位置，牌桌座標 1280×720 */
export const CALLOUT_POINTS: Record<SeatPos | 'center', [number, number]> = {
    bottom: [640, 548],
    right: [925, 330],
    top: [640, 150],
    left: [355, 330],
    center: [640, 330],
};
