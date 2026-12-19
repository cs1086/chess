/** 牌七牌桌共用的常數（元件以外的東西放這裡，熱更新才不會壞）。座標都是 1280×720 的牌桌座標 */

export type SeatPos = 'bottom' | 'right' | 'top' | 'left';
export type SvCardSize = 'xs' | 'sm' | 'board' | 'lg';

/** [寬, 高] */
export const SV_CARD_SIZES: Record<SvCardSize, [number, number]> = {
    xs: [30, 42],
    sm: [40, 56],
    board: [48, 67],
    lg: [84, 118],
};

/** 4 人：我、下家（右）、對家、上家（左）；3 人沒有對家 */
export const ORDER_4: SeatPos[] = ['bottom', 'right', 'top', 'left'];
export const ORDER_3: SeatPos[] = ['bottom', 'right', 'left'];

/** 牌桌（四列 A～K）：左上角、格子大小 */
export const BOARD = {
    left: 279,
    top: 112,
    labelW: 30,
    labelGap: 8,
    cellGap: 5,
    rowGap: 10,
};

/** 出牌時牌從哪個方向飛進牌桌 */
export const PLAY_FROM: Record<SeatPos, [number, number]> = {
    bottom: [0, 260],
    right: [420, 0],
    top: [0, -200],
    left: [-420, 0],
};

/** 喊聲（尾張七、全蓋……）出現的位置 */
export const SV_CALLOUT_AT: Record<SeatPos | 'center', [number, number]> = {
    bottom: [300, 446],
    right: [1150, 196],
    top: [530, 108],
    left: [130, 196],
    center: [640, 262],
};

/** 輸贏飄字的位置 */
export const FLOAT_AT: Record<SeatPos, [number, number]> = { bottom: [96, 440], right: [1110, 196], top: [470, 92], left: [70, 196] };

export function formatScore(n: number) {
    const s = Math.abs(n).toLocaleString('en-US');
    return n > 0 ? `+${s}` : n < 0 ? `-${s}` : '0';
}

export interface SeatTimer {
    startedAt: number;
    limitMs: number;
}

/** 座位上的標示：電腦、託管、代打（離線太久或已經離開，由電腦暫代）、離線（沒開電腦接手：時間到才代打） */
export type SeatStatus = 'bot' | 'auto' | 'standIn' | 'away' | null;

export const LEVEL_NAME: Record<number, string> = { 1: '簡單', 2: '標準', 3: '困難' };
