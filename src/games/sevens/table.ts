import { SPADE_SEVEN, SUITS, cardFromId, cardId } from './cards';
import type { SevensCard, SevensMove, SevensSuit } from './types';

/*
 * 牌桌：每個花色一列，7 在中間，往小接 6→A、往大接 8→K（規格 §1.4、§3.1）。
 * 牌桌不另外存，一律由公開的出牌紀錄推出來，所以不會和紀錄對不上。
 */

export interface SevensRow {
    suit: SevensSuit;
    /** 這個花色的 7 已經在桌上 */
    opened: boolean;
    /** 桌上這一列最小、最大的點數；還沒開時都是 0 */
    low: number;
    high: number;
    /** 斬龍模式：出到 A 或 K 之後整列封閉 */
    closed: boolean;
}

export type SevensTable = Record<SevensSuit, SevensRow>;

const emptyRow = (suit: SevensSuit): SevensRow => ({ suit, opened: false, low: 0, high: 0, closed: false });

export function emptyTable(): SevensTable {
    return { clubs: emptyRow('clubs'), diamonds: emptyRow('diamonds'), hearts: emptyRow('hearts'), spades: emptyRow('spades') };
}

/** 桌上已經有牌了（♠7 一定是第一張） */
export const tableStarted = (table: SevensTable) => SUITS.some(s => table[s].opened);

export const isOnTable = (table: SevensTable, card: SevensCard) => {
    const row = table[card.suit];
    return row.opened && card.rank >= row.low && card.rank <= row.high;
};

/**
 * 這張牌現在接不接得上桌面（不管在誰手上）：
 * 桌上還沒有牌時只有 ♠7；之後是任何一張 7（開新花色），或已開、沒封閉花色兩端的下一張。
 */
export function fitsTable(table: SevensTable, card: SevensCard): boolean {
    if (!tableStarted(table)) return card.id === SPADE_SEVEN;
    const row = table[card.suit];
    if (!row.opened) return card.rank === 7;
    if (row.closed) return false;
    return card.rank === row.low - 1 || card.rank === row.high + 1;
}

/** 現在接得上桌面的所有牌（最多 8 張：未開花色的 7、已開花色兩端的下一張） */
export function openSlots(table: SevensTable): SevensCard[] {
    if (!tableStarted(table)) return [cardFromId(SPADE_SEVEN) as SevensCard];
    const out: SevensCard[] = [];
    for (const suit of SUITS) {
        const row = table[suit];
        if (!row.opened) out.push(cardFromId(cardId(suit, 7)) as SevensCard);
        else if (!row.closed) {
            if (row.low > 1) out.push(cardFromId(cardId(suit, row.low - 1)) as SevensCard);
            if (row.high < 13) out.push(cardFromId(cardId(suit, row.high + 1)) as SevensCard);
        }
    }
    return out;
}

export interface Placement {
    table: SevensTable;
    /** 斬龍模式下這一手封閉了花色：被斬掉的張數（該花色不在桌上的張數，含被蓋的）；沒有斬龍是 0 */
    chopped: number;
}

/** 把一張接得上的牌放上桌（不檢查合不合法，呼叫前先用 fitsTable 檢查） */
export function placeOnTable(table: SevensTable, card: SevensCard, chop: boolean): Placement {
    const row = table[card.suit];
    const low = row.opened ? Math.min(row.low, card.rank) : card.rank;
    const high = row.opened ? Math.max(row.high, card.rank) : card.rank;
    const closes = chop && !row.closed && (low === 1 || high === 13);
    const next: SevensRow = { suit: card.suit, opened: true, low, high, closed: row.closed || closes };
    return { table: { ...table, [card.suit]: next }, chopped: closes ? 13 - (high - low + 1) : 0 };
}

/** 依出牌紀錄重排桌面 */
export function tableFromLog(log: SevensMove[], chop: boolean): SevensTable {
    let table = emptyTable();
    for (const m of log) {
        const card = m.card ? cardFromId(m.card) : null;
        if (card) table = placeOnTable(table, card, chop).table;
    }
    return table;
}

/**
 * 這張手牌是不是已經「確定接不上」：花色被斬龍封閉，或是從桌面端點到它之間有一張在 covered 裡。
 * 只傳「自己」的蓋牌，結果就是本人可以知道的死牌（規格 §3.6：別人蓋牌造成的死牌不能標示）。
 */
export function isBlockedBy(table: SevensTable, card: SevensCard, covered: Set<string>): boolean {
    const row = table[card.suit];
    if (row.closed) return true;
    if (isOnTable(table, card) || card.rank === 7) return false;
    const from = card.rank < 7 ? (row.opened ? row.low - 1 : 6) : row.opened ? row.high + 1 : 8;
    const step = card.rank < 7 ? -1 : 1;
    for (let r = from; r !== card.rank; r += step) {
        if (covered.has(cardId(card.suit, r))) return true;
    }
    return false;
}
