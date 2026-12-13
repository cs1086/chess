import type { MahjongTile, MahjongSuit } from '../types';

/*
 * 台灣十六張麻將的牌與牌型判斷。
 * 144 張：萬、筒、條各 1~9 四張，東南西北、中發白各四張，花牌 8 張（春夏秋冬、梅蘭菊竹各一張，號碼依序是 1～4）。
 */

export const SUITS: MahjongSuit[] = ['wan', 'tong', 'tiao', 'wind', 'dragon'];
export const NUMBER_SUITS: MahjongSuit[] = ['wan', 'tong', 'tiao'];
export const WIND_NAMES = ['東', '南', '西', '北'];
export const DRAGON_NAMES = ['中', '發', '白'];
export const FLOWER_NAMES = ['春', '夏', '秋', '冬', '梅', '蘭', '菊', '竹'];
const CHINESE_NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const SUIT_NAMES: Record<string, string> = { wan: '萬', tong: '筒', tiao: '條' };

export const isFlower = (t: { suit: MahjongSuit }) => t.suit === 'flower';
export const isNumberTile = (t: { suit: MahjongSuit }) => t.suit === 'wan' || t.suit === 'tong' || t.suit === 'tiao';
export const isHonorTile = (t: { suit: MahjongSuit }) => t.suit === 'wind' || t.suit === 'dragon';
export const sameKind = (a: { suit: MahjongSuit; value: number }, b: { suit: MahjongSuit; value: number }) =>
    a.suit === b.suit && a.value === b.value;

/** 牌的中文名稱：三萬、五筒、東風、紅中、梅…… */
export function tileName(t: { suit: MahjongSuit; value: number }): string {
    switch (t.suit) {
        case 'wan':
        case 'tong':
        case 'tiao':
            return `${CHINESE_NUMBERS[t.value - 1]}${SUIT_NAMES[t.suit]}`;
        case 'wind':
            return `${WIND_NAMES[t.value - 1]}風`;
        case 'dragon':
            return ['紅中', '青發', '白板'][t.value - 1];
        case 'flower':
            return FLOWER_NAMES[t.value - 1];
        default:
            return '?';
    }
}

/** 花牌對應的門風（春梅＝東、夏蘭＝南、秋菊＝西、冬竹＝北） */
export const flowerSeat = (t: { value: number }) => (t.value - 1) % 4;

export function initializeMahjongDeck(): MahjongTile[] {
    const tiles: MahjongTile[] = [];
    let index = 0;
    const add = (suit: MahjongSuit, value: number, copies: number) => {
        for (let i = 0; i < copies; i++) {
            tiles.push({ id: `${suit}-${value}-${i}`, suit, value, index: index++ });
        }
    };
    for (const suit of NUMBER_SUITS) {
        for (let value = 1; value <= 9; value++) add(suit, value, 4);
    }
    for (let value = 1; value <= 4; value++) add('wind', value, 4);
    for (let value = 1; value <= 3; value++) add('dragon', value, 4);
    for (let value = 1; value <= 8; value++) add('flower', value, 1);
    return tiles;
}

export function shuffleTiles(tiles: MahjongTile[], rng: () => number = Math.random): MahjongTile[] {
    const shuffled = [...tiles];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
}

const SUIT_ORDER: Record<string, number> = { wan: 0, tong: 1, tiao: 2, wind: 3, dragon: 4, flower: 5 };

export function sortHand(hand: MahjongTile[]): MahjongTile[] {
    return [...hand].sort((a, b) => {
        const orderA = SUIT_ORDER[a.suit] ?? 99;
        const orderB = SUIT_ORDER[b.suit] ?? 99;
        if (orderA !== orderB) return orderA - orderB;
        if (a.value !== b.value) return (a.value || 0) - (b.value || 0);
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/**
 * 從莊家開始每家發 16 張，莊家再多拿一張（開門）。
 * 發牌從 tiles 的尾端拿；剩下的就是牌牆：之後正常摸牌也從尾端摸，補花、槓牌從前端（牌尾）補。
 * `hands` 依座位排列，hands[dealerSeat] 有 17 張。
 */
export function dealTiles(shuffledTiles: MahjongTile[], playerCount = 4, dealerSeat = 0): {
    hands: MahjongTile[][];
    wall: MahjongTile[];
    dealerExtraTile?: MahjongTile;
} {
    const tiles = [...shuffledTiles];
    const hands: MahjongTile[][] = Array.from({ length: playerCount }, () => []);

    for (let i = 0; i < 16; i++) {
        for (let k = 0; k < playerCount; k++) {
            const tile = tiles.pop();
            if (tile) hands[(dealerSeat + k) % playerCount].push(tile);
        }
    }

    const dealerExtraTile = tiles.pop();
    if (dealerExtraTile) hands[dealerSeat].push(dealerExtraTile);

    return {
        hands: hands.map(sortHand),
        wall: tiles,
        dealerExtraTile
    };
}

// ---------- 用張數表算牌型（快） ----------

/** 34 種牌：0-8 萬、9-17 筒、18-26 條、27-30 東南西北、31-33 中發白；花牌是 -1 */
export function kindIndex(t: { suit: MahjongSuit; value: number }): number {
    switch (t.suit) {
        case 'wan': return t.value - 1;
        case 'tong': return 9 + t.value - 1;
        case 'tiao': return 18 + t.value - 1;
        case 'wind': return 27 + t.value - 1;
        case 'dragon': return 31 + t.value - 1;
        default: return -1;
    }
}

export function kindFromIndex(i: number): { suit: MahjongSuit; value: number } {
    if (i < 9) return { suit: 'wan', value: i + 1 };
    if (i < 18) return { suit: 'tong', value: i - 8 };
    if (i < 27) return { suit: 'tiao', value: i - 17 };
    if (i < 31) return { suit: 'wind', value: i - 26 };
    return { suit: 'dragon', value: i - 30 };
}

export function toCounts(tiles: { suit: MahjongSuit; value: number }[]): number[] {
    const counts = new Array<number>(34).fill(0);
    for (const t of tiles) {
        const k = kindIndex(t);
        if (k >= 0) counts[k]++;
    }
    return counts;
}

/** 張數表能不能全部拆成刻子和順子 */
function formsSets(c: number[]): boolean {
    let i = 0;
    while (i < 34 && c[i] === 0) i++;
    if (i === 34) return true;
    if (c[i] >= 3) {
        c[i] -= 3;
        const ok = formsSets(c);
        c[i] += 3;
        if (ok) return true;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--; c[i + 1]--; c[i + 2]--;
        const ok = formsSets(c);
        c[i]++; c[i + 1]++; c[i + 2]++;
        if (ok) return true;
    }
    return false;
}

/** 張數表是不是胡牌（n 組面子 + 一對眼） */
export function isWinningCounts(counts: number[]): boolean {
    const total = counts.reduce((a, b) => a + b, 0);
    if (total < 2 || total % 3 !== 2) return false;
    const c = counts.slice();
    for (let i = 0; i < 34; i++) {
        if (c[i] >= 2) {
            c[i] -= 2;
            const ok = formsSets(c);
            c[i] += 2;
            if (ok) return true;
        }
    }
    return false;
}

/** 手牌（不含副露）是不是胡牌：張數要是 3n+2，拆得成 n 組面子加一對眼 */
export function checkHu(hand: MahjongTile[]): boolean {
    if (!hand || hand.length < 2 || hand.some(isFlower)) return false;
    return isWinningCounts(toCounts(hand));
}

/** 聽哪些牌：手牌 3n+1 張時，再來哪幾種牌就胡（回傳 kindIndex） */
export function getWinningKinds(hand: { suit: MahjongSuit; value: number }[]): number[] {
    if (hand.length % 3 !== 1) return [];
    const counts = toCounts(hand);
    const kinds: number[] = [];
    for (let k = 0; k < 34; k++) {
        if (counts[k] >= 4) continue; // 自己已經拿了四張，不可能再摸到
        counts[k]++;
        if (isWinningCounts(counts)) kinds.push(k);
        counts[k]--;
    }
    return kinds;
}

export function canPong(hand: MahjongTile[], tile: MahjongTile): boolean {
    if (!hand || !tile || isFlower(tile)) return false;
    return hand.filter(t => sameKind(t, tile)).length >= 2;
}

export function canKong(hand: MahjongTile[], tile: MahjongTile): boolean {
    if (!hand || !tile || isFlower(tile)) return false;
    return hand.filter(t => sameKind(t, tile)).length === 3;
}

export function canChi(hand: MahjongTile[], tile: MahjongTile): boolean {
    return findChiTiles(hand, tile).length > 0;
}

/** 吃這張牌可以用哪幾組手牌（每組兩張；順序：吃頭、吃中洞、吃尾） */
export function findChiTiles(hand: MahjongTile[], tile: MahjongTile): MahjongTile[][] {
    if (!hand || !tile || !isNumberTile(tile)) return [];
    const v = tile.value;
    const pick = (val: number) => hand.find(t => t.suit === tile.suit && t.value === val);
    const options: MahjongTile[][] = [];
    for (const [a, b] of [[v + 1, v + 2], [v - 1, v + 1], [v - 2, v - 1]]) {
        const x = pick(a);
        const y = pick(b);
        if (x && y) options.push([x, y]);
    }
    return options;
}

export interface WaitingStatus {
    hu: string[];
    pong: string[];
    kong: string[];
    chi: string[];
}

/** 開發用透視：這副手牌聽什麼、可以碰槓吃什麼 */
export function getWaitingStatus(hand: MahjongTile[]): WaitingStatus {
    const status: WaitingStatus = { hu: [], pong: [], kong: [], chi: [] };
    if (!hand || hand.length === 0) return status;
    status.hu = getWinningKinds(hand).map(k => tileName(kindFromIndex(k)));
    for (let k = 0; k < 34; k++) {
        const kind = kindFromIndex(k);
        const dummy: MahjongTile = { id: 'dummy', suit: kind.suit, value: kind.value, index: 0 };
        if (canPong(hand, dummy)) status.pong.push(tileName(kind));
        if (canKong(hand, dummy)) status.kong.push(tileName(kind));
        if (canChi(hand, dummy)) status.chi.push(tileName(kind));
    }
    return status;
}
