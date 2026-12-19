import type { ShowHandGameState, ShowHandPotResult, ShowHandResult, ShowHandSeatResult } from './types';
import { cardCode } from './cards';
import { analyzeFive, describeAnalysis, evalContext } from './hands';
import { anteFor } from './rules';
import { isLive, isShowHandBot, pushEvent, seatOf, seatsFrom } from './table';

/*
 * 開牌與結算（規格 §4.5、§4.6、§5）。
 * - 彩池一律用分層演算法（§5.5）：全梭制永遠只算出一個池；自由全下制會有邊池。
 * - 由最後一層往主池頒發；只有一人有資格的那層是沒人跟的超額，退還給他。
 * - 同一副牌的兩手牌一定分得出高下（最後比花色），所以不會平分；平分的程式仍保留（零頭給依座位方向最先的勝者）。
 * - 其餘全棄：留下來的人贏整個彩池，不亮底牌。
 * - 結算後檢查出局（籌碼不足下一手的底注）與一場是否結束。
 */

export interface PotLayer {
    amount: number;
    /** 有資格的座位 */
    eligible: number[];
}

/**
 * 彩池分層（§5.5）：paid 是每個座位本手的總投入（含底注、含棄牌者），live 是未棄牌，allIn 是已全下。
 * 分層點＝未棄牌且已全下者的投入，加上未棄牌者中最大的投入；棄牌者超出最高分層點的部分併入最高一層。
 */
export function buildPots(paid: number[], live: boolean[], allIn: boolean[]): PotLayer[] {
    const seats = paid.map((_, i) => i).filter(i => live[i]);
    if (seats.length === 0) return [];
    const top = Math.max(...seats.map(i => paid[i]));
    const levels = [...new Set([...seats.filter(i => allIn[i]).map(i => paid[i]), top])].filter(l => l > 0).sort((a, b) => a - b);
    const pots: PotLayer[] = [];
    let prev = 0;
    for (const level of levels) {
        let amount = 0;
        for (const c of paid) amount += Math.min(c, level) - Math.min(c, prev);
        pots.push({ amount, eligible: seats.filter(i => paid[i] >= level) });
        prev = level;
    }
    const extra = paid.reduce((sum, c) => sum + Math.max(0, c - prev), 0);
    if (extra > 0 && pots.length > 0) pots[pots.length - 1].amount += extra;
    return pots;
}

export interface PotAward {
    amount: number;
    eligible: number[];
    winners: number[];
    refund: boolean;
}

/**
 * 頒發彩池：strength 是各座位的牌力（越大越強），order 是座位方向的順序（從莊家下一位起）。
 * 由最後一層往主池頒；平手時平分，零頭給依座位方向最先的勝者。
 */
export function awardPots(pots: PotLayer[], strength: number[], order: number[]): { won: number[]; awards: PotAward[] } {
    const won = strength.map(() => 0);
    const awards: PotAward[] = [];
    for (let j = pots.length - 1; j >= 0; j--) {
        const pot = pots[j];
        if (pot.eligible.length === 1) {
            won[pot.eligible[0]] += pot.amount;
            awards.unshift({ ...pot, winners: [...pot.eligible], refund: true });
            continue;
        }
        const best = Math.max(...pot.eligible.map(i => strength[i]));
        const winners = order.filter(i => pot.eligible.includes(i) && strength[i] === best);
        const share = Math.floor(pot.amount / winners.length);
        winners.forEach((w, k) => {
            won[w] += share + (k === 0 ? pot.amount - share * winners.length : 0);
        });
        awards.unshift({ ...pot, winners, refund: false });
    }
    return { won, awards };
}

/** 開牌時亮牌的順序：最後一個下注輪最後下注、加注或梭哈的人先亮；那一輪全員過牌時由莊家下一位起 */
function revealOrderOf(state: ShowHandGameState): string[] {
    const live = (i: number) => isLive(state.players[i]);
    const aggressor = seatOf(state, state.aggressor);
    const start = aggressor >= 0 && live(aggressor) ? aggressor : seatsFrom(state, state.dealer + 1).find(live) ?? 0;
    return seatsFrom(state, start).filter(live).map(i => state.players[i].id);
}

/** 結束這一手：開牌（或其餘全棄）、分配彩池、檢查出局與一場是否結束 */
export function finishHand(state: ShowHandGameState, showdown: boolean): ShowHandGameState {
    const players = state.players;
    const order = seatsFrom(state, state.dealer + 1);
    const paid = players.map(p => (p.inHand ? p.ante + p.bet : 0));
    const live = players.map(isLive);
    const liveCount = live.filter(Boolean).length;
    const doShow = showdown && liveCount >= 2;
    const strength = players.map(() => -1);
    const hands = players.map(() => '');
    let pots: PotLayer[];
    if (doShow) {
        const ctx = evalContext(state.rules);
        players.forEach((p, i) => {
            if (!live[i] || !p.hole) return;
            const a = analyzeFive([p.hole, ...p.up].map(cardCode), ctx);
            strength[i] = a.key;
            hands[i] = describeAnalysis(a);
        });
        pots = buildPots(paid, live, players.map((p, i) => live[i] && p.chips === 0));
    } else {
        // 其餘全棄：整個彩池給留下來的人
        const w = live.indexOf(true);
        strength[w] = 0;
        pots = [{ amount: paid.reduce((a, b) => a + b, 0), eligible: [w] }];
    }
    const { won, awards } = awardPots(pots, strength, order);
    const potResults: ShowHandPotResult[] = awards.map(a => ({
        amount: a.amount,
        eligible: a.eligible.map(i => players[i].id),
        winners: a.winners.map(i => players[i].id),
        refund: doShow && a.refund,
    }));
    const seats: ShowHandSeatResult[] = [];
    players.forEach((p, i) => {
        if (!p.inHand) return;
        seats.push({ playerId: p.id, paid: paid[i], won: won[i], delta: won[i] - paid[i], folded: p.folded, hand: hands[i] });
    });
    const mainWinner = awards.length > 0 ? awards[0].winners[0] : live.indexOf(true);
    const result: ShowHandResult = {
        handNo: state.handNo,
        showdown: doShow,
        winner: players[mainWinner]?.id ?? '',
        pots: potResults,
        seats,
        revealOrder: doShow ? revealOrderOf(state) : [],
    };
    let next: ShowHandGameState = {
        ...state,
        players: players.map((p, i) => ({
            ...p,
            chips: p.chips + won[i],
            ante: 0,
            bet: 0,
            shown: p.shown || (doShow && live[i]),
            acted: false,
            raised: false,
        })),
        gameStatus: 'ended',
        currentTurn: '',
        result,
        readyNext: [],
    };
    if (doShow) next = pushEvent(next, 'showdown', '', liveCount);
    players.forEach((p, i) => {
        const gain = awards.some(a => !a.refund && a.winners.includes(i)) || !doShow ? won[i] : 0;
        if (gain > 0) next = pushEvent(next, 'win', p.id, gain);
    });
    return checkMatchEnd(next);
}

/** 籌碼不足下一手底注的人出局；一場是否結束（局數打完、只剩一人有籌碼）。休閒房不出局、不結束 */
function checkMatchEnd(state: ShowHandGameState): ShowHandGameState {
    const { rules } = state;
    if (rules.mode === 'casual') return state;
    const nextAnte = anteFor(rules, state.handNo + 1);
    let next = state;
    state.players.forEach((p, i) => {
        if (p.out || p.chips >= nextAnte) return;
        const players = [...next.players];
        players[i] = { ...players[i], out: true, outHand: state.handNo };
        next = pushEvent({ ...next, players }, 'out', p.id, p.chips);
    });
    const remaining = next.players.filter(p => !p.out).length;
    const over = remaining < 2 || (rules.mode === 'hands' && state.handNo >= rules.totalHands);
    if (!over) return next;
    return pushEvent({ ...next, matchOver: true }, 'match');
}

// ---------- 排名 ----------

export interface ShowHandStanding {
    playerId: string;
    name: string;
    chips: number;
    /** 名次（從 1 開始；同額並列） */
    rank: number;
    out: boolean;
    left: boolean;
}

/**
 * 一場的排名：局數制依籌碼（同額並列）；淘汰制先比有沒有出局、再比出局的手數（越晚越前面）、再比籌碼；
 * 中途離開的真人列最後（電腦接手後的成績不算給他）。休閒房不計排名，這裡只依籌碼排。
 */
export function matchStandings(state: ShowHandGameState): ShowHandStanding[] {
    const knockout = state.rules.mode === 'knockout';
    const sortKey = (i: number): number[] => {
        const p = state.players[i];
        const gone = p.left && !isShowHandBot(p.id) ? 1 : 0;
        return knockout ? [gone, p.out ? 1 : 0, -p.outHand, -p.chips] : [gone, -p.chips];
    };
    const keys = state.players.map((_, i) => sortKey(i));
    const cmp = (a: number[], b: number[]) => {
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] - b[k];
        return 0;
    };
    const order = state.players.map((_, i) => i).sort((a, b) => cmp(keys[a], keys[b]) || a - b);
    const out: ShowHandStanding[] = [];
    order.forEach((i, k) => {
        const p = state.players[i];
        const prev = k > 0 ? order[k - 1] : -1;
        const rank = prev >= 0 && cmp(keys[prev], keys[i]) === 0 ? out[k - 1].rank : k + 1;
        out.push({ playerId: p.id, name: p.name, chips: p.chips, rank, out: p.out, left: p.left });
    });
    return out;
}
