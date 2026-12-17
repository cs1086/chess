import type { BigTwoPlayer } from '../../types';

/** 大老二牌桌共用的常數（元件以外的東西放這裡，熱更新才不會壞） */

export type SeatPos = 'bottom' | 'right' | 'top' | 'left';
export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

/** [寬, 高] */
export const CARD_SIZES: Record<CardSize, [number, number]> = {
    xs: [30, 42],
    sm: [44, 62],
    md: [62, 87],
    lg: [84, 118],
};

export const STAGE_W = 1280;
export const STAGE_H = 720;
/** 4 人：我、下家（右）、對家、上家（左）；3 人沒有對家 */
export const ORDER_4: SeatPos[] = ['bottom', 'right', 'top', 'left'];
export const ORDER_3: SeatPos[] = ['bottom', 'right', 'left'];

/** 每個座位出的牌擺在哪裡（中心點，牌桌座標） */
export const SHOWN_AT: Record<SeatPos, [number, number]> = {
    bottom: [640, 414],
    right: [920, 318],
    top: [640, 182],
    left: [360, 318],
};

/** 出牌時牌從哪個方向飛進來 */
export const PLAY_FROM: Record<SeatPos, [number, number]> = {
    bottom: [0, 70],
    right: [80, 0],
    top: [0, -70],
    left: [-80, 0],
};

/** 喊牌（鐵支、剩一張……）出現的位置 */
export const CALLOUT_AT: Record<SeatPos | 'center', [number, number]> = {
    bottom: [640, 404],
    right: [920, 304],
    top: [640, 176],
    left: [360, 304],
    center: [640, 318],
};

export const isBotId = (id: string) => id.startsWith('bot_');

export function formatScore(n: number) {
    const s = Math.abs(n).toLocaleString('en-US');
    return n > 0 ? `+${s}` : n < 0 ? `-${s}` : '0';
}

export interface SeatTimer {
    startedAt: number;
    limitMs: number;
}

/** 座位上的標示：電腦、托管、代打（離線太久或已經離開，由電腦暫代） */
export type SeatStatus = 'bot' | 'auto' | 'standIn' | null;

export const seatStatusOf = (player: BigTwoPlayer, standIn: boolean): SeatStatus =>
    isBotId(player.id) ? 'bot' : player.auto ? 'auto' : standIn ? 'standIn' : null;
