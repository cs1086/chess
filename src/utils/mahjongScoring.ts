import type { MahjongPlayer, MahjongScoreItem, MahjongScoring, MahjongSuit, MahjongTile } from '../types';
import { DRAGON_NAMES, FLOWER_NAMES, WIND_NAMES, flowerSeat, getWinningKinds, isNumberTile } from './mahjongLogic';

/*
 * 台灣十六張麻將算台。台數表依維基教科書「臺灣麻將」與常見台數對照表整理，
 * 各地有差異的地方取最常見的算法（遊戲裡的「規則說明」也列出這張表）。
 *
 * 付錢：每一家付「底 + 台數 × 每台」。自摸三家都付，放槍只有放槍的人付。
 * 莊家台（莊家 1 台、連 N 拉 N 再加 2N 台）只算在莊家贏或莊家付的那幾筆。
 */

export const BASE_POINTS = 100;   // 底
export const POINTS_PER_FAN = 20; // 每台

export type FanItem = MahjongScoreItem;
export type ScoringResult = MahjongScoring;

export interface ScoringContext {
    /** 胡牌的人：hand 是「胡的那張以外」的暗牌，melds 是副露，flowers 是花牌 */
    player: MahjongPlayer;
    winningTile: MahjongTile;
    isZimo: boolean;
    /** 海底撈月（摸最後一張自摸）／河底撈魚（胡最後一張打出的牌） */
    isLastTile: boolean;
    /** 槓上開花：槓牌或補花後補進來的牌自摸 */
    isKongDraw: boolean;
    /** 搶槓：胡別人加槓的那張牌 */
    isRobKong?: boolean;
    /** 天胡（莊家起手胡）、地胡（閒家第一次摸牌自摸）、人胡（閒家第一輪胡別人打的牌） */
    heavenly?: 'tian' | 'di' | 'ren' | null;
    prevailingWind: number;
    seatWind: number;
    isDealer: boolean;
    lianZhuangCount: number;
}

type Kind = { suit: MahjongSuit; value: number };

interface Decomposition {
    pair: Kind;
    sets: Array<{ type: 'pong' | 'chow'; suit: MahjongSuit; value: number }>;
}

/** 暗牌（含胡的那張）所有「一對眼 + 幾組面子」的拆法 */
function decomposeHand(tiles: Kind[]): Decomposition[] {
    const results: Decomposition[] = [];
    const tried = new Set<string>();
    for (let i = 0; i < tiles.length; i++) {
        const key = `${tiles[i].suit}-${tiles[i].value}`;
        if (tried.has(key)) continue;
        const j = tiles.findIndex((t, idx) => idx > i && t.suit === tiles[i].suit && t.value === tiles[i].value);
        if (j < 0) continue;
        tried.add(key);
        const remaining = tiles.filter((_, idx) => idx !== i && idx !== j);
        for (const sets of allSetArrangements(remaining)) {
            results.push({ pair: { suit: tiles[i].suit, value: tiles[i].value }, sets });
        }
    }
    return results;
}

/** 把牌拆成刻子和順子的所有方法（例如 111222333 可以是三組刻子，也可以是三組順子） */
function allSetArrangements(tiles: Kind[]): Decomposition['sets'][] {
    if (tiles.length === 0) return [[]];
    const order: Record<string, number> = { wan: 0, tong: 1, tiao: 2, wind: 3, dragon: 4 };
    const sorted = [...tiles].sort((a, b) => (order[a.suit] - order[b.suit]) || (a.value - b.value));
    const first = sorted[0];
    const results: Decomposition['sets'][] = [];

    const removeKinds = (kinds: Kind[]) => {
        const rest = [...sorted];
        for (const k of kinds) {
            const idx = rest.findIndex(t => t.suit === k.suit && t.value === k.value);
            if (idx < 0) return null;
            rest.splice(idx, 1);
        }
        return rest;
    };

    const pongRest = removeKinds([first, first, first]);
    if (pongRest) {
        for (const rest of allSetArrangements(pongRest)) results.push([{ type: 'pong', suit: first.suit, value: first.value }, ...rest]);
    }
    if (isNumberTile(first)) {
        const chowRest = removeKinds([first, { suit: first.suit, value: first.value + 1 }, { suit: first.suit, value: first.value + 2 }]);
        if (chowRest) {
            for (const rest of allSetArrangements(chowRest)) results.push([{ type: 'chow', suit: first.suit, value: first.value }, ...rest]);
        }
    }
    return results;
}

interface SetInfo {
    type: 'pong' | 'kong' | 'chow';
    suit: MahjongSuit;
    value: number; // 刻子、槓：那張牌；順子：最小的那張
    concealed: boolean;
}

function dealerItem(lianZhuangCount: number): FanItem {
    const lian = lianZhuangCount || 0;
    return lian > 0
        ? { name: `莊家 連${lian}拉${lian}`, fan: 1 + lian * 2, description: `莊家 1 台，連${lian}拉${lian} 再加 ${lian * 2} 台` }
        : { name: '莊家', fan: 1, description: '做莊的人胡牌或放槍都多算 1 台' };
}

function toResult(items: FanItem[]): ScoringResult {
    const totalFan = items.reduce((sum, item) => sum + item.fan, 0);
    return {
        totalFan,
        items,
        basePoints: BASE_POINTS,
        pointsPerFan: POINTS_PER_FAN,
        totalPoints: BASE_POINTS + totalFan * POINTS_PER_FAN,
    };
}

/** 一副胡牌（標準的五組面子加一對眼）算台：所有拆法裡取台數最高的 */
export function calculateScore(ctx: ScoringContext): ScoringResult {
    const { player, winningTile, isZimo, isLastTile, isKongDraw, isRobKong, heavenly, prevailingWind, seatWind, isDealer, lianZhuangCount } = ctx;
    const hand = player.hand || [];
    const melds = player.melds || [];
    const flowers = player.flowers || [];

    // 天胡沒有「聽牌」可言，不算獨聽
    const singleWait = heavenly !== 'tian' && getWinningKinds(hand).length === 1;
    const menqing = melds.every(m => m.concealed);
    const quanQiu = melds.length === 5 && melds.every(m => !m.concealed) && !isZimo;

    const meldSets: SetInfo[] = melds.filter(m => m.tiles.length > 0).map(m => ({
        type: m.type,
        suit: m.tiles[0].suit,
        value: m.type === 'chow' ? Math.min(...m.tiles.map(t => t.value)) : m.tiles[0].value,
        concealed: !!m.concealed,
    }));

    // 花牌的台跟怎麼拆牌無關
    const flowerItems: FanItem[] = [];
    for (const f of [...flowers].sort((a, b) => a.value - b.value)) {
        if (flowerSeat(f) === seatWind) {
            flowerItems.push({ name: `正花 ${FLOWER_NAMES[f.value - 1]}`, fan: 1, description: `${FLOWER_NAMES[f.value - 1]}是${WIND_NAMES[seatWind]}位的花` });
        }
    }
    if ([1, 2, 3, 4].every(v => flowers.some(f => f.value === v))) flowerItems.push({ name: '花槓 春夏秋冬', fan: 2, description: '集齊四季四張花' });
    if ([5, 6, 7, 8].every(v => flowers.some(f => f.value === v))) flowerItems.push({ name: '花槓 梅蘭菊竹', fan: 2, description: '集齊四君子四張花' });

    let best: FanItem[] | null = null;
    let bestFan = -1;

    for (const decomp of decomposeHand([...hand, winningTile])) {
        const items: FanItem[] = [];
        const add = (name: string, fan: number, description: string) => items.push({ name, fan, description });

        const sets: SetInfo[] = [...meldSets, ...decomp.sets.map(s => ({ ...s, concealed: true }))];
        const pair = decomp.pair;

        // 放槍湊成的刻子不算暗刻（胡的那張可以看成眼或順子的一部分時除外）
        if (!isZimo) {
            const wt = winningTile;
            const inPair = pair.suit === wt.suit && pair.value === wt.value;
            const inChow = decomp.sets.some(s => s.type === 'chow' && s.suit === wt.suit && wt.value >= s.value && wt.value <= s.value + 2);
            if (!inPair && !inChow) {
                const idx = sets.findIndex(s => s.concealed && s.type === 'pong' && s.suit === wt.suit && s.value === wt.value);
                if (idx >= 0) sets[idx] = { ...sets[idx], concealed: false };
            }
        }

        // ---- 天胡、地胡、人胡、門清、自摸 ----
        if (heavenly === 'tian') add('天胡', 24, '莊家起手的牌就胡了');
        else if (heavenly === 'di') add('地胡', 16, '閒家第一次摸牌就自摸');
        else if (heavenly === 'ren') add('人胡', 8, '閒家還沒摸過牌就胡別人打的牌');

        if (heavenly !== 'tian' && heavenly !== 'di') {
            if (menqing && isZimo) {
                add('門清自摸', 3, '沒有吃碰明槓又自摸（門清一摸三）');
            } else {
                if (menqing && heavenly !== 'ren') add('門清', 1, '沒有吃、碰、明槓（暗槓不影響）');
                if (isZimo) add('自摸', 1, '自己摸到胡的那張');
            }
        }

        // ---- 全求人、獨聽、平胡 ----
        if (quanQiu) add('全求人', 2, '五組都是吃碰明槓，單吊胡別人打的牌');
        else if (singleWait) add('獨聽', 1, '只聽一種牌（邊張、中洞、單吊）');

        // 平胡口訣：無花、無字、無刻、先有眼、聽雙頭、非自摸。
        // 胡的那張要補成手裡的順子，而且是兩面聽（不是邊張、中洞，也不是拿來湊眼）
        const allChows = sets.every(s => s.type === 'chow');
        const noHonors = pair.suit !== 'wind' && pair.suit !== 'dragon' && sets.every(s => s.suit !== 'wind' && s.suit !== 'dragon');
        const wt = winningTile;
        const twoSided = decomp.sets.some(s => s.type === 'chow' && s.suit === wt.suit
            && ((wt.value === s.value && s.value <= 6) || (wt.value === s.value + 2 && s.value >= 2)));
        if (allChows && noHonors && flowers.length === 0 && twoSided && !singleWait && !isZimo) {
            add('平胡', 2, '無花、無字、全是順子、眼先有、胡的那張是兩面聽、胡別人打的牌');
        }

        // ---- 三元牌 ----
        const triplets = sets.filter(s => s.type !== 'chow');
        const dragonPongs = [1, 2, 3].filter(v => triplets.some(s => s.suit === 'dragon' && s.value === v));
        if (dragonPongs.length === 3) {
            add('大三元', 8, '中、發、白三組刻子');
        } else if (dragonPongs.length === 2 && pair.suit === 'dragon') {
            add('小三元', 4, '中、發、白兩組刻子加一對眼');
        } else {
            for (const v of dragonPongs) add(`三元牌 ${DRAGON_NAMES[v - 1]}`, 1, `${DRAGON_NAMES[v - 1]}的刻子`);
        }

        // ---- 風牌 ----
        const windPongs = [1, 2, 3, 4].filter(v => triplets.some(s => s.suit === 'wind' && s.value === v));
        if (windPongs.length === 4) {
            add('大四喜', 16, '東南西北四組刻子');
        } else {
            if (windPongs.length === 3 && pair.suit === 'wind') add('小四喜', 8, '三組風牌刻子加一對風牌眼');
            if (windPongs.includes(prevailingWind + 1)) add(`圈風 ${WIND_NAMES[prevailingWind]}`, 1, `${WIND_NAMES[prevailingWind]}風圈的${WIND_NAMES[prevailingWind]}風刻子`);
            if (windPongs.includes(seatWind + 1)) add(`門風 ${WIND_NAMES[seatWind]}`, 1, `坐${WIND_NAMES[seatWind]}位的${WIND_NAMES[seatWind]}風刻子`);
        }

        // ---- 碰碰胡、暗刻 ----
        if (triplets.length === sets.length) add('碰碰胡', 4, '全部是刻子（或槓），沒有順子');
        const concealedTriplets = triplets.filter(s => s.concealed).length;
        if (concealedTriplets >= 5) add('五暗刻', 8, '五組暗刻（暗槓也算）');
        else if (concealedTriplets === 4) add('四暗刻', 5, '四組暗刻（暗槓也算）');
        else if (concealedTriplets === 3) add('三暗刻', 2, '三組暗刻（暗槓也算）');

        // ---- 一色 ----
        const kinds: Kind[] = [pair, ...sets];
        const numberSuits = new Set(kinds.filter(isNumberTile).map(k => k.suit));
        const hasHonor = kinds.some(k => k.suit === 'wind' || k.suit === 'dragon');
        if (numberSuits.size === 0) add('字一色', 16, '全部是字牌');
        else if (numberSuits.size === 1 && !hasHonor) add('清一色', 8, '全部是同一種數牌');
        else if (numberSuits.size === 1) add('混一色', 4, '一種數牌加字牌');

        // ---- 花牌 ----
        items.push(...flowerItems);

        // ---- 胡牌的時機 ----
        if (isRobKong) add('搶槓', 1, '胡別人加槓的那張牌');
        if (isKongDraw && isZimo) add('槓上開花', 1, '槓牌或補花後補進來的牌自摸');
        if (isLastTile && isZimo) add('海底撈月', 1, '摸牌牆最後一張自摸');
        if (isLastTile && !isZimo && !isRobKong) add('河底撈魚', 1, '胡最後一張打出來的牌');

        // ---- 莊家 ----
        if (isDealer) items.push(dealerItem(lianZhuangCount));

        const fan = items.reduce((sum, item) => sum + item.fan, 0);
        if (fan > bestFan) {
            bestFan = fan;
            best = items;
        }
    }

    // 不是標準胡牌（不該發生）：只算花和莊家
    if (!best) {
        best = [...flowerItems];
        if (isDealer) best.push(dealerItem(lianZhuangCount));
    }
    return toResult(best);
}

/** 花胡：八仙過海（一個人拿齊八張花）、七搶一（拿七張花，搶走別人那一張） */
export function calculateFlowerWinScore(kind: 'eightFlowers' | 'sevenRobOne', isDealer: boolean, lianZhuangCount: number): ScoringResult {
    const items: FanItem[] = kind === 'eightFlowers'
        ? [{ name: '八仙過海', fan: 8, description: '一個人集齊八張花，算自摸' }]
        : [{ name: '七搶一', fan: 8, description: '拿到七張花，搶走別人的第八張，被搶的人算放槍' }];
    if (isDealer) items.push(dealerItem(lianZhuangCount));
    return toResult(items);
}
