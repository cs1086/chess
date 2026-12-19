import type { ShowHandCard, ShowHandRules } from './types';
import { cardCode, lowestRank, rankLabel } from './cards';

/*
 * 牌型與比牌（規格 §4）。
 * - 五張：同花順 > 鐵支 > 葫蘆 > 同花 > 順子 > 三條 > 兩對 > 一對 > 散牌（選項：同花大於葫蘆）。
 * - 同牌型先比點數序列（預設逐張比，含踢腳；選項只比主牌），點數全同再比主牌的花色，所以同一手牌裡永遠分得出高下。
 * - 主牌：同花順、順子是最大張（A 小順是 J／10／5）；同花、散牌是最大張；兩對是大對中花色大的那張；
 *   一對、三條、葫蘆、鐵支是那一組中花色大的那張。
 * - 明牌（1～4 張，決定誰先說話，§2.4）只認點數組合：四條 > 三條 > 兩對 > 一對 > 散牌，
 *   四張同花、四張連號都不算；比法和五張一樣（先組合點數、再其餘單張、最後主牌花色）。
 * 每手牌算成一個整數 key，數字大的比較大；同一副牌發出的兩手牌 key 一定不同。
 */

export type HandCategory = 'high' | 'pair' | 'two_pair' | 'trips' | 'straight' | 'flush' | 'full_house' | 'quads' | 'straight_flush';

/** 五張的牌型，依預設大小由小到大 */
export const HAND_CATEGORIES: HandCategory[] = ['high', 'pair', 'two_pair', 'trips', 'straight', 'flush', 'full_house', 'quads', 'straight_flush'];
/** 明牌的組合，由小到大 */
export const UP_CATEGORIES: HandCategory[] = ['high', 'pair', 'two_pair', 'trips', 'quads'];

export const CATEGORY_NAME: Record<HandCategory, string> = {
    high: '散牌',
    pair: '一對',
    two_pair: '兩對',
    trips: '三條',
    straight: '順子',
    flush: '同花',
    full_house: '葫蘆',
    quads: '鐵支',
    straight_flush: '同花順',
};

/** 比牌會用到的規則 */
export type HandRules = Pick<ShowHandRules, 'deckSize' | 'aceLow' | 'flushOverFullHouse' | 'compare' | 'suits'>;

export interface EvalContext {
    /** 依花色編號（梅花 0、方塊 1、紅心 2、黑桃 3）查花色大小 0～3 */
    suitPower: number[];
    /** A 可以接在這個點數前面組成最小的順子；0 表示不行 */
    wheelLow: number;
    flushOverFullHouse: boolean;
    /** 只比主牌（不看踢腳） */
    mainOnly: boolean;
}

const TW_POWER = [0, 1, 2, 3]; // ♣ < ♦ < ♥ < ♠
const CN_POWER = [1, 0, 2, 3]; // ♦ < ♣ < ♥ < ♠

export function evalContext(rules: HandRules): EvalContext {
    return {
        suitPower: rules.suits === 'cn' ? CN_POWER : TW_POWER,
        // 52 張電影版的 A-2-3-4-5 一律算（最小的順子）；短牌組要開「A 小順」
        wheelLow: rules.deckSize === 52 || rules.aceLow ? lowestRank(rules.deckSize) : 0,
        flushOverFullHouse: !!rules.flushOverFullHouse,
        mainOnly: rules.compare === 'main',
    };
}

export interface HandAnalysis {
    category: HandCategory;
    /** 比較用：越大越強 */
    key: number;
    /** 點數序列（逐張比的序列：組合點數在前，其餘單張由大到小；順子只有最大張） */
    ranks: number[];
    /** 主牌的代碼（點數 × 4 ＋ 花色編號） */
    main: number;
    /** 順子的最大張；不是順子時是 0 */
    top: number;
    /** A 當小的順子 */
    wheel: boolean;
}

/** 牌型名次：同花大於葫蘆時對調兩者 */
function categoryIndex(cat: HandCategory, ctx: EvalContext): number {
    if (ctx.flushOverFullHouse && cat === 'flush') return 6;
    if (ctx.flushOverFullHouse && cat === 'full_house') return 5;
    return HAND_CATEGORIES.indexOf(cat);
}

function packKey(categoryRank: number, seq: number[], mainCode: number, ctx: EvalContext): number {
    let key = categoryRank;
    for (let i = 0; i < 5; i++) key = key * 16 + (seq[i] ?? 0);
    return key * 4 + ctx.suitPower[mainCode & 3];
}

const rankOf = (code: number) => code >> 2;

/** 依點數分組：張數多的在前，同張數點數大的在前；每組內花色大的在前 */
function groupCodes(codes: number[], ctx: EvalContext): { sorted: number[]; groups: number[][] } {
    const sorted = [...codes].sort((a, b) => rankOf(b) - rankOf(a) || ctx.suitPower[b & 3] - ctx.suitPower[a & 3]);
    const groups: number[][] = [];
    for (const c of sorted) {
        const g = groups[groups.length - 1];
        if (g && rankOf(g[0]) === rankOf(c)) g.push(c);
        else groups.push([c]);
    }
    groups.sort((a, b) => b.length - a.length || rankOf(b[0]) - rankOf(a[0]));
    return { sorted, groups };
}

/** 五張牌（代碼）的牌型 */
export function analyzeFive(codes: number[], ctx: EvalContext): HandAnalysis {
    const { sorted, groups } = groupCodes(codes, ctx);
    const groupRanks = groups.map(g => rankOf(g[0]));
    const sizes = groups.map(g => g.length);
    const allRanks = sorted.map(rankOf);
    const flush = sorted.every(c => (c & 3) === (sorted[0] & 3));
    let top = 0;
    let topCard = sorted[0];
    let wheel = false;
    if (groups.length === 5) {
        const hi = allRanks[0];
        const lo = allRanks[4];
        if (hi - lo === 4) {
            top = hi;
        } else if (ctx.wheelLow && hi === 14 && allRanks[1] === ctx.wheelLow + 3 && lo === ctx.wheelLow) {
            // A 小順：A 接在最小點數前面，最大張算第二大的那張
            top = ctx.wheelLow + 3;
            topCard = sorted[1];
            wheel = true;
        }
    }
    let category: HandCategory;
    let ranks: number[];
    let main: number;
    if (top && flush) {
        category = 'straight_flush';
        ranks = [top];
        main = topCard;
    } else if (sizes[0] === 4) {
        category = 'quads';
        ranks = [groupRanks[0]];
        main = groups[0][0];
    } else if (sizes[0] === 3 && sizes[1] === 2) {
        category = 'full_house';
        ranks = [groupRanks[0]];
        main = groups[0][0];
    } else if (flush) {
        category = 'flush';
        ranks = allRanks;
        main = sorted[0];
    } else if (top) {
        category = 'straight';
        ranks = [top];
        main = topCard;
    } else if (sizes[0] === 3) {
        category = 'trips';
        ranks = [groupRanks[0]];
        main = groups[0][0];
    } else if (sizes[0] === 2 && sizes[1] === 2) {
        category = 'two_pair';
        ranks = groupRanks;
        main = groups[0][0];
    } else if (sizes[0] === 2) {
        category = 'pair';
        ranks = groupRanks;
        main = groups[0][0];
    } else {
        category = 'high';
        ranks = allRanks;
        main = sorted[0];
    }
    // 只比主牌：對子比對子點數；兩對比大對、小對；散牌、同花比最大張；都不看踢腳
    let seq = ranks;
    if (ctx.mainOnly) {
        if (category === 'two_pair') seq = ranks.slice(0, 2);
        else seq = ranks.slice(0, 1);
    }
    return { category, key: packKey(categoryIndex(category, ctx), seq, main, ctx), ranks, main, top, wheel };
}

/** 明牌（1～4 張，代碼）的組合：只看點數組合 */
export function analyzeUp(codes: number[], ctx: EvalContext): HandAnalysis {
    const { groups } = groupCodes(codes, ctx);
    const groupRanks = groups.map(g => rankOf(g[0]));
    const sizes = groups.map(g => g.length);
    let category: HandCategory = 'high';
    if (sizes[0] === 4) category = 'quads';
    else if (sizes[0] === 3) category = 'trips';
    else if (sizes[0] === 2 && sizes[1] === 2) category = 'two_pair';
    else if (sizes[0] === 2) category = 'pair';
    const main = groups.length > 0 ? groups[0][0] : 0;
    let seq = groupRanks;
    if (ctx.mainOnly) seq = category === 'two_pair' ? groupRanks.slice(0, 2) : groupRanks.slice(0, 1);
    return { category, key: packKey(UP_CATEGORIES.indexOf(category), seq, main, ctx), ranks: groupRanks, main, top: 0, wheel: false };
}

/** 依張數分析：五張比完整牌型，不到五張只看點數組合 */
export function analyzeCards(cards: ShowHandCard[], rules: HandRules): HandAnalysis {
    const ctx = evalContext(rules);
    const codes = cards.map(cardCode);
    return codes.length === 5 ? analyzeFive(codes, ctx) : analyzeUp(codes, ctx);
}

/** 兩手五張牌比大小：正數表示 a 大 */
export function compareHands(a: ShowHandCard[], b: ShowHandCard[], rules: HandRules): number {
    const ctx = evalContext(rules);
    return analyzeFive(a.map(cardCode), ctx).key - analyzeFive(b.map(cardCode), ctx).key;
}

/** 兩家明牌比大小（誰先說話）：正數表示 a 大 */
export function compareUpCards(a: ShowHandCard[], b: ShowHandCard[], rules: HandRules): number {
    const ctx = evalContext(rules);
    return analyzeUp(a.map(cardCode), ctx).key - analyzeUp(b.map(cardCode), ctx).key;
}

const label = rankLabel;

/** 牌型和大小，例如「同花大順」「順子 10～A」「葫蘆 K」「兩對 J、10」「一對 K」「散牌 A」 */
export function describeAnalysis(a: HandAnalysis): string {
    const name = CATEGORY_NAME[a.category];
    switch (a.category) {
        case 'straight_flush':
        case 'straight': {
            if (a.category === 'straight_flush' && a.top === 14) return '同花大順';
            const low = a.wheel ? 'A' : label(a.top - 4);
            return `${name} ${low}～${label(a.top)}`;
        }
        case 'two_pair':
            return `${name} ${label(a.ranks[0])}、${label(a.ranks[1])}`;
        default:
            return `${name} ${label(a.ranks[0])}`;
    }
}

/** 五張牌的牌型文字；不到五張時描述點數組合（例如「明牌：一對 K」） */
export function describeHand(cards: ShowHandCard[], rules: HandRules): string {
    if (cards.length === 0) return '';
    return describeAnalysis(analyzeCards(cards, rules));
}
