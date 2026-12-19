import { asRecord, toArray, type Raw } from '../../utils/firebaseValue';
import { cardFromId, cardId } from './cards';
import { resolveRounds, resolveSevensOptions, toFlag, toNumber } from './options';
import type {
    SevensCard, SevensEvent, SevensEventType, SevensGameState, SevensMove, SevensPlayer, SevensResult, SevensRoundRecord, SevensSettlement,
    SevensSuit
} from './types';

/*
 * 把 Firebase 讀到的原始資料整理成完整的牌七牌局。
 * Realtime Database 會把陣列存成物件（鍵是 0、1、2…）、把空陣列和 null 整個刪掉；
 * 數字也可能變成字串。這裡一律補回來，牌一律由 id 重建，不信任存回來的 suit、rank。
 */

const EVENT_TYPES: SevensEventType[] = ['deal', 'play', 'cover', 'finish', 'end', 'auto', 'manual'];

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback);
const int = (v: unknown, fallback: number) => Math.trunc(toNumber(v, fallback));
const flag = (v: unknown) => toFlag(v, false);

function readCard(v: unknown): SevensCard | null {
    if (typeof v === 'string') return cardFromId(v);
    const r = asRecord(v);
    return cardFromId(r.id) ?? (typeof r.suit === 'string' ? cardFromId(cardId(r.suit as SevensSuit, toNumber(r.rank, 0))) : null);
}

const readCards = (v: unknown): SevensCard[] => toArray<unknown>(v).map(readCard).filter((c): c is SevensCard => !!c);
const readNumbers = (v: unknown): number[] => toArray<unknown>(v).map(x => toNumber(x, 0));

function readPlayer(raw: unknown): SevensPlayer {
    const p = asRecord(raw);
    return {
        id: str(p.id),
        name: str(p.name),
        hand: readCards(p.hand),
        covered: readCards(p.covered),
        score: toNumber(p.score, 0),
        coverTotal: toNumber(p.coverTotal, 0),
        auto: flag(p.auto),
        timeouts: int(p.timeouts, 0),
    };
}

function readMove(raw: unknown): SevensMove {
    const m = asRecord(raw);
    const card = readCard(m.card);
    return { seat: int(m.seat, 0), ...(card ? { card: card.id } : {}), ...(flag(m.auto) ? { auto: true } : {}), ...(flag(m.finish) ? { finish: true } : {}) };
}

function readEvent(raw: unknown): SevensEvent {
    const e = asRecord(raw);
    const type = EVENT_TYPES.find(t => t === e.type) ?? 'play';
    const card = readCard(e.card);
    const chop = int(e.chop, 0);
    const count = int(e.count, 0);
    return {
        seq: int(e.seq, 0),
        type,
        player: str(e.player),
        ...(card ? { card } : {}),
        ...(chop ? { chop } : {}),
        ...(count ? { count } : {}),
        ...(flag(e.auto) ? { auto: true } : {}),
    };
}

function readResult(raw: unknown): SevensResult {
    const r = asRecord(raw);
    return {
        playerId: str(r.playerId),
        covered: readCards(r.covered),
        coverPoints: toNumber(r.coverPoints, 0),
        chopBonus: toNumber(r.chopBonus, 0),
        points: toNumber(r.points, 0),
        count: int(r.count, 0),
        clean: flag(r.clean),
        lastSeven: flag(r.lastSeven),
        allCovered: flag(r.allCovered),
        place: int(r.place, 0),
        multiplier: toNumber(r.multiplier, 0),
        delta: toNumber(r.delta, 0),
    };
}

function readSettlement(raw: unknown): SevensSettlement | null {
    if (raw === null || typeof raw !== 'object') return null;
    const s = asRecord(raw);
    return {
        winner: str(s.winner),
        winMultiplier: toNumber(s.winMultiplier, 1),
        draw: flag(s.draw),
        mode: s.mode === 'diff' ? 'diff' : 'winner',
        results: toArray<unknown>(s.results).map(readResult),
    };
}

function readRecord(raw: unknown): SevensRoundRecord {
    const r = asRecord(raw);
    return { round: int(r.round, 0), winner: str(r.winner), deltas: readNumbers(r.deltas), points: readNumbers(r.points) };
}

/** 把 Firebase 讀到的原始資料整理成完整的牌局 */
export function normalizeSevensState(raw: unknown): SevensGameState {
    const data: Raw = asRecord(raw);
    const players = toArray<unknown>(data.players).map(readPlayer);
    const settlement = data.gameStatus === 'ended' ? readSettlement(data.settlement) : null;
    const starter = int(data.starter, 0);
    return {
        ...(typeof data.turnStartedAt === 'number' ? { turnStartedAt: data.turnStartedAt } : {}),
        version: int(data.version, 0),
        kind: 'sevens',
        options: resolveSevensOptions(data.options),
        players,
        starter: starter >= 0 && starter < players.length ? starter : 0,
        currentTurn: str(data.currentTurn),
        log: toArray<unknown>(data.log).map(readMove),
        gameStatus: data.gameStatus === 'ended' ? 'ended' : 'playing',
        round: int(data.round, 1),
        totalRounds: resolveRounds(data.totalRounds, players.length),
        ...(settlement ? { settlement } : {}),
        history: toArray<unknown>(data.history).map(readRecord),
        readyNext: toArray<unknown>(data.readyNext).map(v => str(v)).filter(Boolean),
        events: toArray<unknown>(data.events).map(readEvent),
        eventSeq: int(data.eventSeq, 0),
    };
}
