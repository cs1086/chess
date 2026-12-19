/*
 * 雙人棋類共用的規則外框（純函式，不碰資料庫）：棋鐘、換手、認輸、求和、悔棋、超時、
 * 斷線判負、再來一盤，以及從 Firebase 讀回來時的整理。
 * 每個動作都回傳新的牌局；動作不合法時回傳 null（呼叫端就不寫入）。
 */
import { asNumber, asRecord, toArray } from '../../utils/firebaseValue';
import type { AnyBoardState, BoardEvent, BoardKind, BoardState, ClockConfig, EndReason, OfferType, Seat, Series } from './types';
import { isBotId } from './types';

/** 網路延遲的寬限：時間到了之後再等這麼久才判超時，剛好在最後一刻走的棋仍然算數 */
export const GRACE_MS = 1500;
/** 對手斷線多久後，可以判他離線負 */
export const ABANDON_MS = 60_000;
/** 事件只留最近幾筆（音效、喊字用） */
const EVENT_KEEP = 12;

export const isTimed = (c: ClockConfig) => c.mainMs > 0 || c.byoMs > 0 || (c.delayMs ?? 0) > 0;
const delayOf = (c: ClockConfig) => c.delayMs ?? 0;
const stepOf = (c: ClockConfig) => c.stepMs ?? 0;
/** 有讀秒次數的棋鐘（圍棋）：這一方還剩幾次讀秒；沒有次數的棋鐘當作 1 次（每步重新讀秒） */
const multiPeriod = (c: ClockConfig) => c.byoMs > 0 && (c.periods ?? 0) > 1;
export function periodsLeft(s: AnyBoardState, side: number): number {
    if (!multiPeriod(s.clock)) return 1;
    return Math.max(0, s.periods?.[side] ?? s.clock.periods ?? 1);
}

/** 被拒絕之後，同一方要再隔幾步才能再提：求和要自己再走 5 步，悔棋要等盤面再變一次 */
export const OFFER_COOLDOWN: Record<OfferType, number> = { draw: 10, undo: 2 };

export function emptySeries(): Series {
    return { no: 1, wins: {}, draws: 0 };
}

/** 建立一盤新棋的外框；pos、history 由各遊戲提供 */
export function baseState<P, H>(args: {
    kind: BoardKind;
    seats: Seat[];
    options: Record<string, string>;
    clock: ClockConfig;
    pos: P;
    now: number;
    series?: Series;
    botLevel?: number;
    turn?: number;
}): BoardState<P, H> {
    const { kind, seats, options, clock, pos, now } = args;
    return {
        kind,
        v: 1,
        seats: seats.map(s => ({ id: s.id, name: s.name })),
        status: 'playing',
        turn: args.turn ?? 0,
        ply: 0,
        clock,
        left: seats.map(() => clock.mainMs),
        ...(multiPeriod(clock) ? { periods: seats.map(() => clock.periods ?? 1) } : {}),
        turnStartedAt: now,
        pos,
        history: [],
        offer: null,
        undos: seats.map(() => 0),
        end: null,
        rematch: {},
        series: args.series ?? emptySeries(),
        options,
        botLevel: args.botLevel ?? 2,
        events: [{ seq: 1, type: 'start' }],
        eventSeq: 1,
        startedAt: now,
    };
}

/** 再來一盤時的比分：盤數加一，勝場照舊 */
export function nextSeries(s: AnyBoardState): Series {
    return { no: s.series.no + 1, wins: { ...s.series.wins }, draws: s.series.draws };
}

// ---------- 棋鐘 ----------

/** 輪到的一方會在什麼時候超時（伺服器時間）；不計時、已結束時回傳 null */
export function deadlineOf(s: AnyBoardState): number | null {
    if (s.status !== 'playing' || !isTimed(s.clock)) return null;
    const left = Math.max(0, s.left[s.turn] ?? 0);
    let budget = left + s.clock.byoMs * periodsLeft(s, s.turn);
    // 步時：局時還有的時候，這一步最多只能想這麼久（局時在這一步中途用完，就從那時起讀秒）
    if (stepOf(s.clock) > 0 && left > 0) budget = Math.min(stepOf(s.clock), budget);
    return s.turnStartedAt + delayOf(s.clock) + budget;
}

export interface ClockView {
    /** 剩下的局時 */
    main: number;
    /** 讀秒（每步限時）剩下多少；沒有讀秒時是 null */
    byo: number | null;
    /** 局時用完了，正在讀秒 */
    inByo: boolean;
    /** 正在扣這一方的時間 */
    running: boolean;
    /** 每步的免費時間還剩多少（沒輪到時是完整的每步時間）；沒有這種計時是 null */
    delay: number | null;
    /** 步時：這一步還能想多久（局時用完後不用步時）；沒有步時是 null */
    step: number | null;
    /** 讀秒還剩幾次（有讀秒次數的棋鐘才有，含正在讀的這一次）；沒有是 null */
    periods: number | null;
}

export function clockView(s: AnyBoardState, side: number, now: number): ClockView {
    const left = Math.max(0, s.left[side] ?? 0);
    const running = s.status === 'playing' && s.turn === side && isTimed(s.clock);
    const elapsed = running ? Math.max(0, now - s.turnStartedAt) : 0;
    const d = delayOf(s.clock);
    const delay = d > 0 ? Math.max(0, d - elapsed) : null;
    const main = left - Math.max(0, elapsed - d);
    const stepMs = stepOf(s.clock);
    const step = stepMs > 0 && left > 0 ? Math.max(0, Math.min(stepMs - elapsed, main + s.clock.byoMs)) : null;
    const byoMs = s.clock.byoMs;
    const total = multiPeriod(s.clock) ? periodsLeft(s, side) : null;
    if (main > 0) return { main, byo: byoMs > 0 ? byoMs : null, inByo: false, running, delay, step, periods: total };
    if (byoMs > 0) {
        if (total === null) return { main: 0, byo: Math.max(0, byoMs + main), inByo: true, running, delay, step: null, periods: null };
        // 多次讀秒：超出局時的部分每滿一次讀秒就扣一次
        const over = -main;
        const used = Math.floor(over / byoMs);
        const remain = total - used;
        if (remain <= 0) return { main: 0, byo: 0, inByo: true, running, delay, step: null, periods: 0 };
        return { main: 0, byo: byoMs - (over - used * byoMs), inByo: true, running, delay, step: null, periods: remain };
    }
    return { main: 0, byo: null, inByo: false, running, delay, step: null, periods: total };
}

/** 輪到的一方已經超時（含寬限） */
export function isFlagged(s: AnyBoardState, now: number): boolean {
    const deadline = deadlineOf(s);
    return deadline !== null && now > deadline + GRACE_MS;
}

/**
 * 扣掉輪到的一方這一步用的時間：先扣局時；局時不夠時，多次讀秒的棋鐘每滿一次讀秒扣一次
 * （至少留一次：能走到這裡表示沒有超時，寬限內走的也算數）。inc 是走完一步加的秒數。
 */
function spend(s: AnyBoardState, now: number, inc: number): { left: number[]; periods?: number[] } {
    const left = [...s.left];
    const periods = s.periods ? [...s.periods] : undefined;
    if (!isTimed(s.clock)) return { left, periods };
    const used = Math.max(0, now - s.turnStartedAt - delayOf(s.clock));
    const before = left[s.turn] ?? 0;
    left[s.turn] = Math.max(0, before - used) + inc;
    if (periods && multiPeriod(s.clock) && used > before) {
        const lost = Math.floor((used - before) / s.clock.byoMs);
        periods[s.turn] = Math.max(1, periodsLeft(s, s.turn) - lost);
    }
    return { left, periods };
}

/** 走完一步後各方剩下的局時：扣掉這一步用的時間，再加上每步加秒；讀秒每步重新計算 */
function clockAfterMove(s: AnyBoardState, now: number) {
    return spend(s, now, s.clock.incMs);
}

/** 停錶：結束時把輪到的那一方用掉的時間扣掉，結算畫面顯示的時間才正確 */
function clockWhenStopped(s: AnyBoardState, now: number) {
    if (s.status !== 'playing') return { left: [...s.left], periods: s.periods ? [...s.periods] : undefined };
    return spend(s, now, 0);
}
const withClock = (c: { left: number[]; periods?: number[] }) => (c.periods ? { left: c.left, periods: c.periods } : { left: c.left });

// ---------- 事件 ----------

export function pushEvent<S extends AnyBoardState>(s: S, e: Omit<BoardEvent, 'seq'>): S {
    const seq = (s.eventSeq || 0) + 1;
    return { ...s, eventSeq: seq, events: [...(s.events || []), { ...e, seq }].slice(-EVENT_KEEP) };
}

// ---------- 換手、結束 ----------

/**
 * 一步合法的棋走完後呼叫：扣時間、換手、步數加一。
 * 對手走了棋，等於拒絕了之前的求和；悔棋請求只要盤面變了就失效。
 */
export function advanceTurn<S extends AnyBoardState>(s: S, now: number, nextTurn = 1 - s.turn): S {
    // 自己提和之後再走一步：提議繼續有效（步數跟著更新）；對手走了就當作拒絕
    const keep = s.offer && s.offer.type === 'draw' && s.offer.by === s.turn;
    const offer = keep && s.offer ? { ...s.offer, ply: s.ply + 1 } : null;
    let next: S = { ...s, ...withClock(clockAfterMove(s, now)), turn: nextTurn, ply: s.ply + 1, turnStartedAt: now, offer };
    // 對手沒回答就直接走棋：當作拒絕（之後同一方要隔一段才能再提）
    if (s.offer && !keep && s.offer.by !== s.turn) {
        next = { ...next, declined: markDeclined(s, s.offer.type, s.offer.by) };
        next = pushEvent(next, { type: 'declined', side: s.turn, offer: s.offer.type });
    }
    return next;
}

function markDeclined(s: AnyBoardState, type: OfferType, by: number): Partial<Record<OfferType, number[]>> {
    const list = [...(s.declined?.[type] ?? s.seats.map(() => -1))];
    list[by] = s.ply;
    return { ...s.declined, [type]: list };
}

/** 被拒絕之後還要再隔幾步才能再提（0 表示現在可以提） */
export function offerCooldown(s: AnyBoardState, by: number, type: OfferType): number {
    const last = s.declined?.[type]?.[by];
    if (last === undefined || last < 0) return 0;
    return Math.max(0, last + OFFER_COOLDOWN[type] - s.ply);
}

/** 結束這一盤：記錄勝負、停錶、更新比分 */
export function finish<S extends AnyBoardState>(s: S, winner: number | null, reason: EndReason, now: number, detail?: string, loser?: number): S {
    if (s.status !== 'playing') return s;
    const wins = { ...s.series.wins };
    let draws = s.series.draws;
    if (winner === null) draws += 1;
    else {
        const id = s.seats[winner]?.id;
        if (id) wins[id] = (wins[id] ?? 0) + 1;
    }
    const ended: S = {
        ...s,
        status: 'ended',
        ...withClock(clockWhenStopped(s, now)),
        offer: null,
        rematch: {},
        end: { winner, reason, at: now, ...(detail ? { detail } : {}), ...(winner === null && loser !== undefined ? { loser } : {}) },
        series: { ...s.series, wins, draws },
    };
    return pushEvent(ended, { type: 'end', ...(winner === null ? {} : { side: winner }) });
}

export function sideOf(s: AnyBoardState, id: string | undefined): number {
    return id ? s.seats.findIndex(p => p.id === id) : -1;
}

// ---------- 認輸、斷線、超時 ----------

/**
 * 認輸。canStillWin 有傳入時，另一方已不可能取勝就改判和棋
 * （西洋棋 FIDE 5.1.2：對方不可能將死認輸方，結果是和棋）。
 */
export function resign<S extends AnyBoardState>(s: S, side: number, now: number, canStillWin?: (s: S, side: number) => boolean): S | null {
    if (s.status !== 'playing' || side < 0) return null;
    if (canStillWin && !canStillWin(s, 1 - side)) return finish(s, null, 'resign', now, '認輸，但對方已不可能取勝，判和', side);
    return finish(s, 1 - side, 'resign', now);
}

/** 對手斷線太久：留下來的一方宣告勝利（是否真的斷線由呼叫端檢查）；canStillWin 同認輸 */
export function claimAbandon<S extends AnyBoardState>(s: S, side: number, now: number, canStillWin?: (s: S, side: number) => boolean): S | null {
    if (s.status !== 'playing' || side < 0) return null;
    if (canStillWin && !canStillWin(s, side)) return finish(s, null, 'abandon', now, '離線太久，但對方已不可能取勝，判和', 1 - side);
    return finish(s, side, 'abandon', now);
}

/**
 * 時間到：輪到的一方判負。canStillWin 可以傳入「另一方還有沒有可能贏」，
 * 例如西洋棋對手只剩國王，超時改判和棋。
 */
export function timeout<S extends AnyBoardState>(s: S, now: number, canStillWin?: (s: S, side: number) => boolean): S | null {
    if (!isFlagged(s, now)) return null;
    const winner = 1 - s.turn;
    if (canStillWin && !canStillWin(s, winner)) return finish(s, null, 'timeout', now, '超時，但對方已不可能取勝，判和', s.turn);
    return finish(s, winner, 'timeout', now);
}

// ---------- 求和、悔棋 ----------

/** 悔棋要退幾步：輪到自己時退兩步（對手的回應和自己的上一步），輪到對手時退一步 */
export function undoPlies(s: AnyBoardState, by: number): number {
    return s.turn === by ? 2 : 1;
}

export function canRequestUndo(s: AnyBoardState, by: number): boolean {
    return s.status === 'playing' && by >= 0 && s.ply >= undoPlies(s, by);
}

export function makeOffer<S extends AnyBoardState>(s: S, by: number, type: OfferType): S | null {
    if (s.status !== 'playing' || by < 0) return null;
    if (s.offer) return null; // 一次只能有一個提議
    if (type === 'undo' && !canRequestUndo(s, by)) return null;
    if (type === 'draw' && s.ply < 2) return null;
    if (offerCooldown(s, by, type) > 0) return null;
    return pushEvent({ ...s, offer: { type, by, ply: s.ply } }, { type: 'offer', side: by, offer: type });
}

export function cancelOffer<S extends AnyBoardState>(s: S, by: number): S | null {
    if (!s.offer || s.offer.by !== by) return null;
    return { ...s, offer: null };
}

export function declineOffer<S extends AnyBoardState>(s: S, by: number): S | null {
    if (s.status !== 'playing' || !s.offer || s.offer.by === by || by < 0) return null;
    return pushEvent({ ...s, offer: null, declined: markDeclined(s, s.offer.type, s.offer.by) }, { type: 'declined', side: by, offer: s.offer.type });
}

/**
 * 接受對方的提議。和棋直接結束；悔棋要由各遊戲把盤面退回去（undo 傳入「退 n 步」的函式），
 * 退完輪到提出悔棋的一方，他的時間從現在重新開始算。
 */
export function acceptOffer<S extends AnyBoardState>(s: S, by: number, now: number, undo: (s: S, plies: number) => S | null): S | null {
    if (s.status !== 'playing' || !s.offer || s.offer.by === by || by < 0) return null;
    const offer = s.offer;
    if (offer.ply !== s.ply) return null; // 提議之後盤面變了
    if (offer.type === 'draw') return finish(s, null, 'agreed', now);
    const plies = undoPlies(s, offer.by);
    if (s.ply < plies) return null;
    const back = undo({ ...s, offer: null }, plies);
    if (!back) return null;
    const undos = [...s.undos];
    undos[offer.by] = (undos[offer.by] ?? 0) + 1;
    // 退回去之後輪到提出的人；扣掉對手剛才想這一步用的時間，從現在重新起算
    const clock = withClock(clockWhenStopped(s, now));
    return pushEvent({ ...back, undos, ...clock, turn: offer.by, turnStartedAt: now, offer: null }, { type: 'undo', side: offer.by });
}

// ---------- 再來一盤 ----------

export function wantRematch<S extends AnyBoardState>(s: S, id: string): S | null {
    if (s.status !== 'ended' || !s.seats.some(p => p.id === id) || s.rematch?.[id]) return null;
    return { ...s, rematch: { ...(s.rematch || {}), [id]: true } };
}

/** 桌上的真人都按了「再來一盤」（電腦一律同意） */
export function rematchReady(s: AnyBoardState): boolean {
    return s.status === 'ended' && s.seats.every(p => isBotId(p.id) || !!s.rematch?.[p.id]);
}

/** 下一盤的座位：交換先後手 */
export function swappedSeats(s: AnyBoardState): Seat[] {
    return [...s.seats].reverse().map(p => ({ id: p.id, name: p.name }));
}

// ---------- 從 Firebase 讀回來 ----------

const asString = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);

/** 外框欄位的整理；pos、history 交給各遊戲 */
export function normalizeBase<P, H>(raw: unknown, normPos: (raw: unknown) => P, normMove: (raw: unknown) => H): BoardState<P, H> {
    const r = asRecord(raw);
    const seats = toArray<Record<string, unknown>>(r.seats).map(p => ({ id: asString(p.id), name: asString(p.name) }));
    const clockRaw = asRecord(r.clock);
    const clock: ClockConfig = { mainMs: asNumber(clockRaw.mainMs, 0), byoMs: asNumber(clockRaw.byoMs, 0), incMs: asNumber(clockRaw.incMs, 0) };
    const delayMs = asNumber(clockRaw.delayMs, 0);
    if (delayMs > 0) clock.delayMs = delayMs;
    const stepMs = asNumber(clockRaw.stepMs, 0);
    if (stepMs > 0) clock.stepMs = stepMs;
    const periodsCfg = asNumber(clockRaw.periods, 0);
    if (periodsCfg > 1) clock.periods = periodsCfg;
    const leftRaw = r.left;
    const left = seats.map((_, i) => asNumber(Array.isArray(leftRaw) ? leftRaw[i] : asRecord(leftRaw)[i], 0));
    const periodsRaw = r.periods;
    const periods = clock.periods && clock.byoMs > 0
        ? seats.map((_, i) => asNumber(Array.isArray(periodsRaw) ? periodsRaw[i] : asRecord(periodsRaw)[i], clock.periods ?? 1))
        : undefined;
    const undosRaw = r.undos;
    const undos = seats.map((_, i) => asNumber(Array.isArray(undosRaw) ? undosRaw[i] : asRecord(undosRaw)[i], 0));
    const offerRaw = r.offer ? asRecord(r.offer) : null;
    const offer = offerRaw && (offerRaw.type === 'draw' || offerRaw.type === 'undo')
        ? { type: offerRaw.type as OfferType, by: asNumber(offerRaw.by, 0), ply: asNumber(offerRaw.ply, 0) }
        : null;
    const endRaw = r.end ? asRecord(r.end) : null;
    const end = endRaw
        ? {
            winner: typeof endRaw.winner === 'number' ? endRaw.winner : null,
            reason: asString(endRaw.reason, 'resign') as EndReason,
            at: asNumber(endRaw.at, 0),
            ...(typeof endRaw.detail === 'string' ? { detail: endRaw.detail } : {}),
            ...(typeof endRaw.loser === 'number' && typeof endRaw.winner !== 'number' ? { loser: endRaw.loser } : {}),
        }
        : null;
    const seriesRaw = asRecord(r.series);
    const winsRaw = asRecord(seriesRaw.wins);
    const wins: Record<string, number> = {};
    for (const [k, v] of Object.entries(winsRaw)) wins[k] = asNumber(v, 0);
    const rematchRaw = asRecord(r.rematch);
    const rematch: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(rematchRaw)) if (v === true) rematch[k] = true;
    const options: Record<string, string> = {};
    for (const [k, v] of Object.entries(asRecord(r.options))) if (typeof v === 'string') options[k] = v;
    const declinedRaw = asRecord(r.declined);
    const declined: Partial<Record<OfferType, number[]>> = {};
    for (const type of ['draw', 'undo'] as OfferType[]) {
        const list = declinedRaw[type];
        if (list === undefined || list === null) continue;
        declined[type] = seats.map((_, i) => asNumber(Array.isArray(list) ? list[i] : asRecord(list)[i], -1));
    }
    const events = toArray<Record<string, unknown>>(r.events)
        .map(e => ({ ...e, seq: asNumber(e.seq, 0), type: asString(e.type, 'move') }) as BoardEvent)
        .sort((a, b) => a.seq - b.seq);
    return {
        kind: asString(r.kind) as BoardKind,
        v: 1,
        seats,
        status: r.status === 'ended' ? 'ended' : 'playing',
        turn: asNumber(r.turn, 0),
        ply: asNumber(r.ply, 0),
        clock,
        left,
        ...(periods ? { periods } : {}),
        turnStartedAt: asNumber(r.turnStartedAt, 0),
        pos: normPos(r.pos),
        history: toArray<unknown>(r.history).map(normMove),
        offer,
        undos,
        ...(Object.keys(declined).length ? { declined } : {}),
        end,
        rematch,
        series: { no: asNumber(seriesRaw.no, 1), wins, draws: asNumber(seriesRaw.draws, 0) },
        options,
        botLevel: asNumber(r.botLevel, 2),
        events,
        eventSeq: asNumber(r.eventSeq, events.length ? events[events.length - 1].seq : 0),
        startedAt: asNumber(r.startedAt, 0),
    };
}
