/** 梭哈牌桌共用的常數（元件以外的東西放這裡，熱更新才不會壞）。座標都是 1280×720 的牌桌座標 */

export type ShSeatPos =
    | 'bottom' | 'right' | 'rightTop' | 'rightBottom' | 'top' | 'topLeft' | 'topRight' | 'left' | 'leftTop' | 'leftBottom';
export type ShCardSize = 'sm' | 'md' | 'lg';

/** [寬, 高] */
export const SH_CARD_SIZES: Record<ShCardSize, [number, number]> = {
    sm: [46, 64],
    md: [58, 81],
    lg: [74, 104],
};

/** 每種人數的座位：我在下面，下家在右手邊（跟麻將、大老二一樣逆時針） */
export const SEAT_ORDER: Record<number, ShSeatPos[]> = {
    2: ['bottom', 'top'],
    3: ['bottom', 'rightTop', 'leftTop'],
    4: ['bottom', 'right', 'top', 'left'],
    5: ['bottom', 'right', 'topRight', 'topLeft', 'left'],
    6: ['bottom', 'rightBottom', 'rightTop', 'top', 'leftTop', 'leftBottom'],
};

/** 別家座位（名牌在上、牌在下）：中心 x、名牌上緣 y */
export const POD_AT: Record<Exclude<ShSeatPos, 'bottom'>, [number, number]> = {
    top: [640, 12],
    topLeft: [352, 56],
    topRight: [928, 56],
    left: [130, 204],
    right: [1150, 204],
    leftTop: [130, 110],
    leftBottom: [130, 330],
    rightTop: [1150, 110],
    rightBottom: [1150, 330],
};
export const POD_W = 208;

/** 各座位這一輪下注的籌碼（往彩池的方向） */
export const BET_AT: Record<ShSeatPos, [number, number]> = {
    bottom: [640, 402],
    top: [824, 150],
    topLeft: [520, 192],
    topRight: [760, 192],
    left: [318, 286],
    right: [962, 286],
    leftTop: [318, 206],
    leftBottom: [318, 392],
    rightTop: [962, 206],
    rightBottom: [962, 392],
};

/** 彩池（桌子中央） */
export const POT_AT: [number, number] = [640, 296];

/** 喊聲（下注、梭哈、棄牌……）出現的位置 */
export const SH_CALLOUT_AT: Record<ShSeatPos | 'center', [number, number]> = {
    bottom: [640, 420],
    top: [640, 120],
    topLeft: [352, 160],
    topRight: [928, 160],
    left: [130, 300],
    right: [1150, 300],
    leftTop: [130, 206],
    leftBottom: [130, 426],
    rightTop: [1150, 206],
    rightBottom: [1150, 426],
    center: [640, 250],
};

/** 每個座位的牌（中心）：發牌從桌子中央飛過去用 */
export function cardsCenterOf(pos: ShSeatPos): [number, number] {
    if (pos === 'bottom') return [640, 500];
    const [x, y] = POD_AT[pos];
    return [x, y + 104];
}

export interface SeatTimer {
    startedAt: number;
    /** 這一步的時限（不含延時額度） */
    limitMs: number;
    /** 時限到了之後還能用的延時額度 */
    bankMs: number;
}

/** 座位上的標示：電腦、託管、代打（離線太久，由系統替他過牌或棄牌）、接手（離開後由電腦接手）、離開（託管中） */
export type ShSeatStatus = 'bot' | 'auto' | 'standIn' | 'takeover' | 'left' | null;

export const LEVEL_NAME: Record<number, string> = { 1: '簡單', 2: '普通', 3: '困難' };

/** 頭像的底色（依座位號碼，換視角也不變） */
export const AVATAR_COLORS = [
    'linear-gradient(140deg,#f6d365,#d4892a)',
    'linear-gradient(140deg,#6fb7ff,#2f5fd0)',
    'linear-gradient(140deg,#ff8a80,#c62f3a)',
    'linear-gradient(140deg,#c792ff,#6d3bc4)',
    'linear-gradient(140deg,#7ee0b5,#1f8f62)',
    'linear-gradient(140deg,#ffb37a,#d0602a)',
];
