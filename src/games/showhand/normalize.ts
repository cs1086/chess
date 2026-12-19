import type {
    ShowHandActionType, ShowHandCard, ShowHandEvent, ShowHandEventType, ShowHandGameState, ShowHandLogEntry, ShowHandPlayer,
    ShowHandPotResult, ShowHandResult, ShowHandSeatResult
} from './types';
import { asRecord, toArray, type Raw } from '../../utils/firebaseValue';
import { SUITS, cardId } from './cards';
import { normalizeRules, toFlag, toNumber } from './rules';

/*
 * 把 Firebase 讀到的原始資料整理成完整的梭哈牌局：
 * 陣列被存成物件、空陣列和 null 欄位被刪掉、數字變成字串，都要補回來。
 */

const ACTIONS: ShowHandActionType[] = ['check', 'bet', 'call', 'raise', 'showhand', 'fold'];
const EVENTS: ShowHandEventType[] = [
    'hand', 'street', 'choose', 'check', 'bet', 'call', 'raise', 'showhand', 'fold', 'lock', 'showdown', 'win', 'reveal', 'auto', 'manual',
    'timeout', 'out', 'refill', 'double', 'leave', 'seat', 'match',
];

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback);
const num = (v: unknown, fallback = 0) => toNumber(v, fallback);
const flag = (v: unknown) => toFlag(v, false);
const strings = (v: unknown) => toArray<unknown>(v).map(x => str(x)).filter(Boolean);

function readCard(v: unknown): ShowHandCard | null {
    const r = asRecord(v);
    const suit = SUITS.find(s => s === r.suit);
    const rank = Math.round(num(r.rank, NaN));
    if (!suit || !(rank >= 2 && rank <= 14)) return null;
    return { id: str(r.id) || cardId(suit, rank), suit, rank };
}

const readCards = (v: unknown) => toArray<unknown>(v).map(readCard).filter((c): c is ShowHandCard => c !== null);

function readPlayer(p: Raw): ShowHandPlayer {
    return {
        id: str(p.id),
        name: str(p.name),
        chips: num(p.chips),
        inHand: flag(p.inHand),
        ante: num(p.ante),
        bet: num(p.bet),
        folded: flag(p.folded),
        hole: readCard(p.hole),
        pending: readCards(p.pending),
        choosing: flag(p.choosing),
        up: readCards(p.up),
        acted: flag(p.acted),
        raised: flag(p.raised),
        actedSeq: num(p.actedSeq),
        shown: flag(p.shown),
        out: flag(p.out),
        outHand: num(p.outHand),
        left: flag(p.left),
        botControl: flag(p.botControl),
        auto: flag(p.auto),
        timeouts: num(p.timeouts),
        bankMs: num(p.bankMs),
        refilled: num(p.refilled),
        faced: num(p.faced),
        foldedToBet: num(p.foldedToBet),
        acts: num(p.acts),
        aggr: num(p.aggr),
    };
}

function readLog(e: Raw): ShowHandLogEntry {
    return {
        player: str(e.player),
        action: ACTIONS.find(a => a === e.action) ?? 'check',
        street: num(e.street, 1),
        to: num(e.to),
        paid: num(e.paid),
        allIn: flag(e.allIn),
        forced: flag(e.forced),
    };
}

function readEvent(e: Raw): ShowHandEvent {
    return {
        seq: num(e.seq),
        type: EVENTS.find(t => t === e.type) ?? 'hand',
        player: str(e.player),
        amount: num(e.amount),
        street: num(e.street, 1),
    };
}

function readResult(v: unknown): ShowHandResult | null {
    if (v === null || v === undefined || typeof v !== 'object') return null;
    const r = asRecord(v);
    const pots: ShowHandPotResult[] = toArray<Raw>(r.pots).map(p => ({
        amount: num(p.amount),
        eligible: strings(p.eligible),
        winners: strings(p.winners),
        refund: flag(p.refund),
    }));
    const seats: ShowHandSeatResult[] = toArray<Raw>(r.seats).map(s => ({
        playerId: str(s.playerId),
        paid: num(s.paid),
        won: num(s.won),
        delta: num(s.delta),
        folded: flag(s.folded),
        hand: str(s.hand),
    }));
    return {
        handNo: num(r.handNo),
        showdown: flag(r.showdown),
        winner: str(r.winner),
        pots,
        seats,
        revealOrder: strings(r.revealOrder),
    };
}

/** 把 Firebase 讀到的原始資料整理成完整的牌局 */
export function normalizeShowHandState(raw: unknown): ShowHandGameState {
    const data = asRecord(raw);
    const players = toArray<Raw>(data.players).map(readPlayer);
    const rules = normalizeRules(asRecord(data.rules), Math.max(players.length, 2));
    const events = toArray<Raw>(data.events).map(readEvent).sort((a, b) => a.seq - b.seq);
    return {
        ...(typeof data.turnStartedAt === 'number' ? { turnStartedAt: data.turnStartedAt } : {}),
        version: num(data.version),
        game: 'show_hand',
        rules,
        players,
        gameStatus: data.gameStatus === 'playing' ? 'playing' : 'ended',
        phase: data.phase === 'choose' ? 'choose' : 'bet',
        handNo: num(data.handNo),
        ante: num(data.ante, rules.ante),
        dealer: num(data.dealer),
        street: num(data.street, 1),
        currentTurn: str(data.currentTurn),
        opened: flag(data.opened),
        minRaise: num(data.minRaise, rules.ante),
        raiseSeq: num(data.raiseSeq),
        lockAt: num(data.lockAt),
        aggressor: str(data.aggressor),
        deck: readCards(data.deck),
        log: toArray<Raw>(data.log).map(readLog),
        result: readResult(data.result),
        matchOver: flag(data.matchOver),
        readyNext: strings(data.readyNext),
        events,
        eventSeq: num(data.eventSeq, events.length ? events[events.length - 1].seq : 0),
        seed: num(data.seed),
    };
}
