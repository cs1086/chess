import type { SevensCard, SevensSuit } from './types';

/*
 * 牌七的牌：一副 52 張，不用鬼牌（規格 §1）。
 * 點數 A＝1、2～10 照牌面、J＝11、Q＝12、K＝13，同時也是計分的點數。
 * 每個花色 A 最小、K 最大，A 與 K 不相連。花色之間沒有大小；
 * 理牌和系統代打的同點決勝用 ♣ < ♦ < ♥ < ♠（與大老二相同）。
 */

export type Rng = () => number;

export const SUITS: SevensSuit[] = ['clubs', 'diamonds', 'hearts', 'spades'];
export const SUIT_INDEX: Record<SevensSuit, number> = { clubs: 0, diamonds: 1, hearts: 2, spades: 3 };
export const SUIT_SYMBOL: Record<SevensSuit, string> = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
export const SUIT_NAME: Record<SevensSuit, string> = { clubs: '梅花', diamonds: '方塊', hearts: '紅心', spades: '黑桃' };
/** 牌桌由上而下的花色：♠、♥、♦、♣（規格 §1.4） */
export const TABLE_SUITS: SevensSuit[] = ['spades', 'hearts', 'diamonds', 'clubs'];
export const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const RANK_LABELS: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
export const rankLabel = (rank: number) => RANK_LABELS[rank] ?? String(rank);

export const cardId = (suit: SevensSuit, rank: number) => `sv_${suit}_${rank}`;
/** 起手的那張：♠7 */
export const SPADE_SEVEN = cardId('spades', 7);

/** 0～51 的編號：花色 × 13 ＋ 點數 − 1（電腦模擬用） */
export const cardIndex = (c: SevensCard) => SUIT_INDEX[c.suit] * 13 + c.rank - 1;

const DECK: SevensCard[] = SUITS.flatMap(suit => RANKS.map(rank => ({ id: cardId(suit, rank), suit, rank })));
const BY_ID = new Map(DECK.map(c => [c.id, c]));

/** 一副新牌（♣A … ♠K） */
export const createDeck = (): SevensCard[] => DECK.map(c => ({ ...c }));
/** 編號 0～51 對應的牌 */
export const cardAt = (index: number): SevensCard => ({ ...DECK[index] });

/** 由牌的 id 還原整張牌；不認得的 id 回傳 null */
export function cardFromId(id: unknown): SevensCard | null {
    const c = typeof id === 'string' ? BY_ID.get(id) : undefined;
    return c ? { ...c } : null;
}

/** 例如「♥10」 */
export const cardLabel = (c: SevensCard) => `${SUIT_SYMBOL[c.suit]}${rankLabel(c.rank)}`;
/** 例如「紅心 10」 */
export const cardName = (c: SevensCard) => `${SUIT_NAME[c.suit]} ${rankLabel(c.rank)}`;
export const cardPoints = (c: SevensCard) => c.rank;
export const pointsOf = (cards: SevensCard[]) => cards.reduce((sum, c) => sum + c.rank, 0);
export const isAceOrKing = (c: SevensCard) => c.rank === 1 || c.rank === 13;

export type SortMode = 'suit' | 'rank';

/** 理牌：依花色（♣♦♥♠，同花色 A→K），或依點數（同點數 ♣→♠） */
export function sortCards(cards: SevensCard[], mode: SortMode = 'suit'): SevensCard[] {
    const sorted = [...cards];
    if (mode === 'rank') return sorted.sort((a, b) => a.rank - b.rank || SUIT_INDEX[a.suit] - SUIT_INDEX[b.suit]);
    return sorted.sort((a, b) => SUIT_INDEX[a.suit] - SUIT_INDEX[b.suit] || a.rank - b.rank);
}

/** 系統代打的同點決勝：點數小的先，同點數 ♣ < ♦ < ♥ < ♠ */
export const byPointsThenSuit = (a: SevensCard, b: SevensCard) => a.rank - b.rank || SUIT_INDEX[a.suit] - SUIT_INDEX[b.suit];

export function shuffle<T>(items: T[], rng: Rng): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/** 洗牌用的亂數：有密碼學亂數就用（規格 §7.8），沒有才退回 Math.random */
export function secureRng(): Rng {
    const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
    if (!c?.getRandomValues) return Math.random;
    const buf = new Uint32Array(1);
    return () => {
        c.getRandomValues?.(buf);
        return buf[0] / 4294967296;
    };
}

/** 可重現的亂數（電腦的抽樣、測試） */
export function mulberry32(seed: number): Rng {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
