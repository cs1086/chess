import type { ShowHandCard, ShowHandSuit } from './types';

/*
 * 梭哈的牌：牌組（28／32／52 張）、牌面文字、洗牌、可重現的亂數。
 */

export type Rng = () => number;

/** 花色由小到大（台灣順序；大陸順序只對調方塊、梅花，見 hands.ts） */
export const SUITS: ShowHandSuit[] = ['clubs', 'diamonds', 'hearts', 'spades'];
/** 牌的整數代碼用的花色編號（固定，跟比大小的順序無關） */
export const SUIT_INDEX: Record<ShowHandSuit, number> = { clubs: 0, diamonds: 1, hearts: 2, spades: 3 };
export const SUIT_SYMBOL: Record<ShowHandSuit, string> = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
export const SUIT_NAME: Record<ShowHandSuit, string> = { clubs: '梅花', diamonds: '方塊', hearts: '紅心', spades: '黑桃' };

const RANK_LABELS: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
export const rankLabel = (rank: number) => RANK_LABELS[rank] ?? String(rank);
export const cardId = (suit: ShowHandSuit, rank: number) => `sh_${suit}_${rank}`;
/** 例如「♠A」 */
export const cardLabel = (c: ShowHandCard) => `${SUIT_SYMBOL[c.suit]}${rankLabel(c.rank)}`;

/** 開場人數決定的牌數：自動時 2～5 人 28 張、6 人 32 張（§1.1） */
export function deckSizeFor(option: string, seats: number): number {
    if (option === '52') return 52;
    if (option === '32') return 32;
    return seats >= 6 ? 32 : 28;
}

/** 牌組最小的點數：28 張是 8、32 張是 7、52 張是 2 */
export function lowestRank(deckSize: number): number {
    if (deckSize === 52) return 2;
    return deckSize === 32 ? 7 : 8;
}

/** 依點數由小到大、同點數依花色排好的一副牌 */
export function createDeck(deckSize: number): ShowHandCard[] {
    const deck: ShowHandCard[] = [];
    for (let rank = lowestRank(deckSize); rank <= 14; rank++) {
        for (const suit of SUITS) deck.push({ id: cardId(suit, rank), suit, rank });
    }
    return deck;
}

export function shuffle<T>(items: T[], rng: Rng): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/** 牌的整數代碼：點數 × 4 ＋ 花色編號；比牌、電腦模擬用 */
export const cardCode = (c: ShowHandCard) => c.rank * 4 + SUIT_INDEX[c.suit];

export function cardFromCode(code: number): ShowHandCard {
    const suit = SUITS[code & 3];
    const rank = code >> 2;
    return { id: cardId(suit, rank), suit, rank };
}

/** 可重現的亂數（mulberry32）：同一個種子永遠得到同一串數字 */
export function seededRng(seed: number): Rng {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 把幾個字串、數字雜湊成一個 32 位元整數（亂數種子用） */
export function hashSeed(...parts: (string | number)[]): number {
    let h = 2166136261;
    for (const part of parts) {
        const s = String(part);
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        h ^= 0x2f;
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
