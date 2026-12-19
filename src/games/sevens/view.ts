import { RANKS, SPADE_SEVEN, TABLE_SUITS, cardFromId, cardId, cardLabel, pointsOf, sortCards, type SortMode } from './cards';
import { coverableCards, isMatchOver, isSevensBot, legalCards, seatOf, tableOf } from './engine';
import { rankMatch, type MatchStanding } from './scoring';
import { isBlockedBy, isOnTable } from './table';
import type { SevensCard, SevensGameState, SevensMove, SevensSettlement, SevensSuit } from './types';

/*
 * 畫面用的整理：每個人「可以看到什麼」（規格 §3.6、§7.5）。
 * 畫面一律從 viewFor 的結果畫，不要直接讀牌局裡別人的 hand、covered：
 * - 公開：桌面、各家手牌張數與蓋牌張數、輪到誰、出牌紀錄（蓋牌只記「某家蓋了一張」）。
 * - 只有本人：自己的手牌、自己蓋牌的牌面與點數合計、因為「自己」蓋牌而變成死牌的手牌。
 * - 局末才公開：所有人的蓋牌（結算明細）。
 * - 觀戰者只看得到公開資訊，局末與玩家同時看到攤牌；不提供看某位玩家手牌的視角。
 */

/** 控制器用的時間（毫秒） */
export const SEVENS_TIMING = {
    /** 發牌動畫加上 ♠7 自動打出的動畫，第一位玩家的倒數從這之後開始 */
    dealIntroMs: 2200,
    /** 系統代打的出牌、託管每個動作的延遲 */
    autoDelayMs: 1000,
    /** 電腦的思考時間（隨機） */
    botMinMs: 600,
    botMaxMs: 2000,
    /** 「自動出唯一可出牌」的固定延遲 */
    forcedDelayMs: 1000,
    /** 結算畫面停留多久後自動開下一局 */
    resultMs: 8000,
};

/** 這一手的出手時間 */
export const turnLimitMs = (state: SevensGameState) => state.options.turnSeconds * 1000;

/** 每個回合唯一的代號（控制器用來計時；同一局裡動作數只增不減） */
export const turnKey = (state: SevensGameState) =>
    state.gameStatus === 'ended' ? `end:${state.round}` : `${state.round}:${state.log.length}:${state.currentTurn}`;

/** 剛發完牌（只有 ♠7 在桌上）：控制器替第一手加上發牌動畫的時間 */
export const isFreshDeal = (state: SevensGameState) => state.gameStatus === 'playing' && state.log.length === 1;

export type CellState = 'table' | 'empty';

export interface SevensCellView {
    rank: number;
    card: SevensCard;
    /** table：已經在桌上；empty：還沒出（不管是在手上還是被蓋掉，畫面一律只能顯示空格） */
    state: CellState;
    /** 現在接得上的位置（洞口） */
    open: boolean;
}

export interface SevensRowView {
    suit: SevensSuit;
    opened: boolean;
    low: number;
    high: number;
    closed: boolean;
    /** A 到 K 13 格 */
    cells: SevensCellView[];
}

/** 牌桌：由上而下 ♠、♥、♦、♣，每列 A～K 13 格（規格 §1.4） */
export function tableRows(state: SevensGameState): SevensRowView[] {
    const table = tableOf(state);
    return TABLE_SUITS.map(suit => {
        const row = table[suit];
        return {
            ...row,
            cells: RANKS.map(rank => {
                const card = cardFromId(cardId(suit, rank)) as SevensCard;
                const onTable = isOnTable(table, card);
                const open = !onTable && (row.opened ? !row.closed && (rank === row.low - 1 || rank === row.high + 1) : rank === 7);
                return { rank, card, state: onTable ? 'table' : 'empty', open };
            }),
        };
    });
}

/** 自己手上確定接不上的牌：只算自己蓋牌造成的（加上斬龍封閉的花色），別人的蓋牌不能洩漏（規格 §3.6） */
export function ownDeadCards(state: SevensGameState, playerId: string): SevensCard[] {
    const seat = seatOf(state, playerId);
    if (seat < 0) return [];
    const p = state.players[seat];
    const table = tableOf(state);
    const mine = new Set(p.covered.map(c => c.id));
    return sortCards(p.hand.filter(c => isBlockedBy(table, c, mine)));
}

export interface SevensSeatView {
    id: string;
    name: string;
    seat: number;
    isBot: boolean;
    /** 託管中 */
    auto: boolean;
    handCount: number;
    coverCount: number;
    /** 手牌已經出完（之後輪到時跳過） */
    done: boolean;
    isTurn: boolean;
    /** 本局的 ♠7 持有者 */
    isStarter: boolean;
    score: number;
    coverTotal: number;
}

export interface SevensLogView extends SevensMove {
    playerId: string;
    name: string;
    /** 出的牌；蓋牌沒有 */
    cardObj?: SevensCard;
    text: string;
}

export interface SevensView {
    /** 看的人的座位；觀戰者是 −1 */
    seat: number;
    round: number;
    totalRounds: number;
    status: 'playing' | 'ended';
    matchOver: boolean;
    turnPlayerId: string;
    rows: SevensRowView[];
    seats: SevensSeatView[];
    log: SevensLogView[];
    /** 以下只有入座的玩家本人有 */
    hand: SevensCard[];
    covered: SevensCard[];
    coverPoints: number;
    /** 輪到自己時：可以出的牌（有牌必出）、可以蓋的牌（只在沒有牌可以出時） */
    playable: string[];
    coverable: string[];
    mustCover: boolean;
    /** 因為自己的蓋牌（或斬龍封閉）而接不上的手牌 */
    dead: string[];
    /** 局末才有：所有人攤開的蓋牌與得失分 */
    settlement: SevensSettlement | null;
}

/** 出牌紀錄的一句話，例如「小明 出 ♥8」「小明 蓋了一張牌」「小明 蓋了一張牌（系統代打）」 */
export function describeMove(state: SevensGameState, move: SevensMove): string {
    const name = state.players[move.seat]?.name ?? '';
    const card = move.card ? cardFromId(move.card) : null;
    // ♠7 開局本來就沒有選擇，不算代打；電腦自己出的也不算
    const standIn = move.auto && move.card !== SPADE_SEVEN && !isSevensBot(state.players[move.seat]?.id ?? '');
    const note = move.finish ? '（死牌自動蓋掉）' : standIn ? '（系統代打）' : '';
    return card ? `${name} 出 ${cardLabel(card)}${note}` : `${name} 蓋了一張牌${note}`;
}

/**
 * 某個人（或觀戰者）看得到的牌局。viewerId 不在座位上（或是 null）就是觀戰者視角。
 * sort 是手牌的理牌方式。
 */
export function viewFor(state: SevensGameState, viewerId: string | null, sort: SortMode = 'suit'): SevensView {
    const seat = viewerId ? seatOf(state, viewerId) : -1;
    const me = seat >= 0 ? state.players[seat] : null;
    const ended = state.gameStatus === 'ended';
    const myTurn = !!me && !ended && state.currentTurn === me.id;
    const playable = myTurn && me ? legalCards(state, me.id).map(c => c.id) : [];
    const coverable = myTurn && me && playable.length === 0 ? coverableCards(state, me.id).map(c => c.id) : [];
    return {
        seat,
        round: state.round,
        totalRounds: state.totalRounds,
        status: state.gameStatus,
        matchOver: isMatchOver(state),
        turnPlayerId: state.currentTurn,
        rows: tableRows(state),
        seats: state.players.map((p, i) => ({
            id: p.id,
            name: p.name,
            seat: i,
            isBot: isSevensBot(p.id),
            auto: p.auto,
            handCount: p.hand.length,
            coverCount: p.covered.length,
            done: p.hand.length === 0,
            isTurn: !ended && state.currentTurn === p.id,
            isStarter: i === state.starter,
            score: p.score,
            coverTotal: p.coverTotal,
        })),
        log: state.log.map(m => {
            const card = m.card ? cardFromId(m.card) : null;
            return { ...m, playerId: state.players[m.seat]?.id ?? '', name: state.players[m.seat]?.name ?? '', ...(card ? { cardObj: card } : {}), text: describeMove(state, m) };
        }),
        hand: me ? sortCards(me.hand, sort) : [],
        covered: me ? sortCards(me.covered) : [],
        coverPoints: me ? pointsOf(me.covered) : 0,
        playable,
        coverable,
        mustCover: myTurn && playable.length === 0,
        dead: me ? ownDeadCards(state, me.id).map(c => c.id) : [],
        settlement: ended && state.settlement ? state.settlement : null,
    };
}

/** 整場排名（累計分數；同分比全場蓋牌點數總和，再相同就並列） */
export function matchStandings(state: SevensGameState): MatchStanding[] {
    return rankMatch(state.players.map(p => ({ playerId: p.id, name: p.name, score: p.score, coverTotal: p.coverTotal })));
}

/** 結算畫面上每位玩家的標記，例如「脫手」「尾張七 ×4」「全蓋」「超過 40 點」 */
export function resultTags(state: SevensGameState, playerId: string): string[] {
    const s = state.settlement;
    const r = s?.results.find(x => x.playerId === playerId);
    if (!s || !r) return [];
    const tags: string[] = [];
    if (r.allCovered) tags.push(state.players.length === 4 ? '十三蓋' : '全蓋');
    if (r.lastSeven) tags.push('尾張七');
    else if (r.clean) tags.push('脫手');
    if (r.chopBonus > 0) tags.push(`斬龍 −${r.chopBonus}`);
    if (s.mode === 'winner' && state.options.over40 && r.place !== 1 && r.points > 40 && !r.allCovered) tags.push('超過 40 點');
    if (r.place === 1) tags.push(s.draw ? '和局' : '贏家');
    return tags;
}
