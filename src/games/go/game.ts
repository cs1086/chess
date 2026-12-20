/*
 * 圍棋的一盤棋（純函式，Node 測試也能用）：對局（落子、虛手）、數子階段（死子標記、同意、
 * 繼續對局、確認計時）、開局取消、悔棋、超時，以及結束時的計分。
 * 落子規則在 position.ts，計分在 scoring.ts，這裡只處理「一盤棋」的流程（規格 §3、§4.2）。
 *
 * 座位和顏色：座位 0 先下（分先、讓先由黑方先下；讓 2 子以上由白方先下），pos.black 是執黑的座位。
 * 著手存在 history（{ p, c, x }，p 是 y * size + x，虛手是 PASS），盤面一律由 replay() 重建（有快取），
 * 斷線重連、悔棋、電腦都用同一份資料。
 */
import type { BoardState, ClockConfig, EndReason, GameEnd, Seat, Series } from '../common/types';
import { isBotId } from '../common/types';
import { GRACE_MS, advanceTurn, baseState, deadlineOf, finish, isFlagged, isTimed, normalizeBase, pushEvent, timeout, undoPlies } from '../common/envelope';
import { asNumber, asRecord, toArray } from '../../utils/firebaseValue';
import {
    BLACK, COLOR_NAME, COLOR_SHORT, MAX_HANDICAP, PASS, STANDARD_KOMI, TAIWAN_KOMI, WHITE, firstColor, isBoardSize, komiTotal, other, pointName,
    type GoSize, type Stone,
} from './rules';
import { pass, play, replay, resume, scoringRound, stonesPlayed, type GoPosition } from './position';
import { deadKey, normalizeDead, resultOf, scoreArea, toggleDead, type GoResult } from './scoring';
import { estimateDead } from './estimate';

export type GoPhase = 'play' | 'scoring';

export interface GoPos {
    size: GoSize;
    /** 0 分先、1 讓先、2–9 讓 N 子 */
    handicap: number;
    /** 總貼目（目，含讓子補償；rules.komiTotal） */
    komi: number;
    /** 執黑的座位 */
    black: number;
    /** 數子有爭議、恢復對局時的手數（replay 用） */
    resumes: number[];
    phase: GoPhase;
    /** 數子階段：被標成死子的點 */
    dead: number[];
    /** 數子階段：系統建議的死子已經寫入（之後的標記都是玩家改的） */
    estimated: boolean;
    /** 數子階段：各座位同意的標記（deadKey）；'' 是還沒同意 */
    agree: string[];
    /** 第二次以後的數子階段：各座位是否要求繼續對局（要雙方都要求） */
    resumeReq: boolean[];
    /** 數子階段的確認計時截止時間（伺服器時間）；時間到就依當下標記計分 */
    scoreEndsAt: number;
    /** 電腦連續覺得勝率很低的手數（認輸判斷用，規格 §8.3） */
    lowStreak: number[];
    /** 「依盤面現況計分」結束（盤上棋子全部算活棋） */
    asIs: boolean;
}

export interface GoMove {
    /** 落子點；PASS（-1）是虛手 */
    p: number;
    c: Stone;
    /** 這一手提了幾子 */
    x?: number;
}

export type GoState = BoardState<GoPos, GoMove>;

/** 數子階段的確認計時（規格 §4.2(6)：即時局 180 秒；任何標記變更都重設） */
export const SCORE_MS = 180_000;
const scoreDeadline = (s: GoState, now: number) => isTimed(s.clock) ? now + SCORE_MS : 0;
/** 開局取消：雙方合計前 6 手內（規格 §2.7） */
export const CANCEL_MOVES = 6;
/** 真人對真人每人每盤最多悔棋幾次（規格 §3.10） */
export const MAX_UNDOS = 3;

// ---------- 房間設定 ----------

export const SIZE_CHOICES: [string, string][] = [['19', '19 路'], ['13', '13 路'], ['9', '9 路']];
export const HANDICAP_CHOICES: [string, string][] = [
    ['0', '分先'],
    ['1', '讓先'],
    ...[2, 3, 4, 5, 6, 7, 8, 9].map(n => [String(n), `讓 ${n} 子`] as [string, string]),
];
/** 分先的貼目；台灣小棋盤慣例：13 路黑 87 子勝（4.5 目）、9 路黑 42 子勝（2.5 目） */
export const KOMI_CHOICES: [string, string][] = [
    ['std', '7.5 目（標準）'],
    ['tw', '台灣小棋盤慣例'],
    ['6.5', '6.5 目'],
    ['5.5', '5.5 目'],
    ['0.5', '0.5 目'],
];
export const COLOR_CHOICES: [string, string][] = [['random', '隨機'], ['host_black', '房主執黑'], ['host_white', '房主執白']];
export const UNDO_CHOICES: [string, string][] = [['off', '不允許'], ['on', '允許請求悔棋']];

interface GoClockSpec {
    label: string;
    /** 依棋盤大小的局時（分）、讀秒（秒）、讀秒次數、每手加秒（秒） */
    of: (size: GoSize) => { main: number; byo: number; periods: number; inc: number };
}
const BY_SIZE = (m9: number, m13: number, m19: number) => (size: GoSize) => (size === 9 ? m9 : size === 13 ? m13 : m19);
/** 計時（規格 §7.2）：讀秒制為主，另有加秒制、包干制 */
export const GO_CLOCKS: Record<string, GoClockSpec> = {
    auto: { label: '標準（依棋盤大小）', of: size => ({ main: BY_SIZE(2, 3, 20)(size), byo: 30, periods: 5, inc: 0 }) },
    blitz: { label: '超快：30 秒＋10 秒×5', of: () => ({ main: 0.5, byo: 10, periods: 5, inc: 0 }) },
    p5: { label: '5 分＋讀秒 30 秒×5', of: () => ({ main: 5, byo: 30, periods: 5, inc: 0 }) },
    p10: { label: '10 分＋讀秒 30 秒×5', of: () => ({ main: 10, byo: 30, periods: 5, inc: 0 }) },
    p20: { label: '20 分＋讀秒 30 秒×5', of: () => ({ main: 20, byo: 30, periods: 5, inc: 0 }) },
    tw: { label: '台灣比賽制 25 分＋10 秒×2', of: () => ({ main: 25, byo: 10, periods: 2, inc: 0 }) },
    fischer: { label: '加秒制：5 分＋每手 10 秒', of: () => ({ main: 5, byo: 0, periods: 0, inc: 10 }) },
    abs: { label: '包干制（依棋盤大小）', of: size => ({ main: BY_SIZE(5, 10, 20)(size), byo: 0, periods: 0, inc: 0 }) },
    none: { label: '不計時', of: () => ({ main: 0, byo: 0, periods: 0, inc: 0 }) },
};
export const GO_DEFAULT_CLOCK = 'none';

export function goClock(key: string, size: GoSize): ClockConfig {
    const c = (GO_CLOCKS[key] ?? GO_CLOCKS[GO_DEFAULT_CLOCK]).of(size);
    const clock: ClockConfig = { mainMs: Math.round(c.main * 60_000), byoMs: c.byo * 1000, incMs: c.inc * 1000 };
    if (c.periods > 1) clock.periods = c.periods;
    return clock;
}

/** 計時的說明文字（規則、狀態列用）：「20 分＋讀秒 30 秒×5」 */
export function clockText(c: ClockConfig): string {
    if (c.mainMs <= 0 && c.byoMs <= 0) return '不計時';
    const main = c.mainMs >= 60_000 ? `${c.mainMs / 60_000} 分` : `${c.mainMs / 1000} 秒`;
    if (c.byoMs > 0) return `${main}＋讀秒 ${c.byoMs / 1000} 秒${c.periods && c.periods > 1 ? `×${c.periods}` : ''}`;
    if (c.incMs > 0) return `${main}＋每手加 ${c.incMs / 1000} 秒`;
    return `包干 ${main}`;
}

export interface GoSettings {
    size: GoSize;
    handicap: number;
    /** 分先時選的貼目（std、tw、6.5…） */
    komiChoice: string;
    /** 總貼目 */
    komi: number;
    clock: string;
    undo: boolean;
    color: string;
}

/** 房間設定整理成合法的組合（讓子不超過棋盤的上限：9 路 4 子、13 路 5 子、19 路 9 子） */
export function goSettings(options: Record<string, string>): GoSettings {
    const n = Number(options.size);
    const size: GoSize = isBoardSize(n) ? n : 19;
    const h = Number(options.handicap);
    const handicap = Number.isInteger(h) && h >= 0 ? Math.min(h, MAX_HANDICAP[size]) : 0;
    const komiChoice = KOMI_CHOICES.some(([v]) => v === options.komi) ? options.komi : 'std';
    const even = komiChoice === 'std' ? STANDARD_KOMI : komiChoice === 'tw' ? TAIWAN_KOMI[size] : Number(komiChoice);
    return {
        size,
        handicap,
        komiChoice,
        komi: komiTotal(handicap, even),
        clock: GO_CLOCKS[options.clock] ? options.clock : GO_DEFAULT_CLOCK,
        undo: options.undo === 'on',
        color: COLOR_CHOICES.some(([v]) => v === options.color) ? options.color : 'random',
    };
}

// ---------- 座位與顏色 ----------

export const colorOfSeat = (pos: Pick<GoPos, 'black'>, seat: number): Stone => (seat === pos.black ? BLACK : WHITE);
export const seatOfColor = (pos: Pick<GoPos, 'black'>, c: Stone): number => (c === BLACK ? pos.black : 1 - pos.black);
export const vsBot = (s: GoState) => s.seats.some(p => isBotId(p.id));

/** 開局的座位（座位 0 先下）：房主可以選執黑或執白，否則隨機 */
export function arrangeGoSeats(pair: Seat[], options: Record<string, string>, hostId: string | undefined, random = Math.random): Seat[] {
    const { handicap, color } = goSettings(options);
    const host = pair.find(p => p.id === hostId);
    let black: Seat;
    if (host && color === 'host_black') black = host;
    else if (host && color === 'host_white') black = pair.find(p => p !== host) ?? pair[0];
    else black = pair[random() < 0.5 ? 0 : 1] ?? pair[0];
    const white = pair.find(p => p !== black) ?? pair[1];
    return firstColor(handicap) === BLACK ? [black, white] : [white, black];
}

/** 再來一盤：分先黑白互換；讓子棋（含讓先）維持原本的下手執黑（規格 §2.1） */
export function nextGoSeats(s: GoState): Seat[] {
    const black = s.seats[s.pos.black];
    const white = s.seats[1 - s.pos.black];
    const [nb, nw] = s.pos.handicap >= 1 ? [black, white] : [white, black];
    const seats = firstColor(s.pos.handicap) === BLACK ? [nb, nw] : [nw, nb];
    return seats.map(p => ({ id: p.id, name: p.name }));
}

// ---------- 建立、讀回 ----------

export function createGo(seats: Seat[], options: Record<string, string>, now: number, series?: Series): GoState {
    const st = goSettings(options);
    const pos: GoPos = {
        size: st.size,
        handicap: st.handicap,
        komi: st.komi,
        black: firstColor(st.handicap) === BLACK ? 0 : 1,
        resumes: [],
        phase: 'play',
        dead: [],
        estimated: false,
        agree: ['', ''],
        resumeReq: [false, false],
        scoreEndsAt: 0,
        lowStreak: [0, 0],
        asIs: false,
    };
    const resolved = {
        ...options,
        size: String(st.size),
        handicap: String(st.handicap),
        komi: st.komiChoice,
        clock: st.clock,
        undo: st.undo ? 'on' : 'off',
        color: st.color,
    };
    return baseState<GoPos, GoMove>({
        kind: 'go',
        seats,
        options: resolved,
        clock: goClock(st.clock, st.size),
        pos,
        now,
        series,
        botLevel: Number(options.level) || 2,
    });
}

const pick = (raw: unknown, i: number): unknown => (Array.isArray(raw) ? raw[i] : asRecord(raw)[i]);

export function normalizeGo(raw: unknown): GoState {
    return normalizeBase<GoPos, GoMove>(
        raw,
        r => {
            const p = asRecord(r);
            const n = asNumber(p.size, 19);
            const size: GoSize = isBoardSize(n) ? n : 19;
            const handicap = Math.min(Math.max(0, Math.floor(asNumber(p.handicap, 0))), 9);
            return {
                size,
                handicap,
                komi: asNumber(p.komi, komiTotal(handicap)),
                black: asNumber(p.black, 0) === 1 ? 1 : 0,
                resumes: toArray<unknown>(p.resumes).map(v => asNumber(v, -1)).filter(v => v >= 0).sort((a, b) => a - b),
                phase: p.phase === 'scoring' ? 'scoring' : 'play',
                dead: toArray<unknown>(p.dead).map(v => asNumber(v, -1)).filter(v => v >= 0 && v < size * size),
                estimated: p.estimated === true,
                agree: [0, 1].map(i => (typeof pick(p.agree, i) === 'string' ? (pick(p.agree, i) as string) : '')),
                resumeReq: [0, 1].map(i => pick(p.resumeReq, i) === true),
                scoreEndsAt: asNumber(p.scoreEndsAt, 0),
                lowStreak: [0, 1].map(i => asNumber(pick(p.lowStreak, i), 0)),
                asIs: p.asIs === true,
            };
        },
        r => {
            const m = asRecord(r);
            const x = asNumber(m.x, 0);
            return { p: asNumber(m.p, PASS), c: asNumber(m.c, BLACK) === WHITE ? WHITE : BLACK, ...(x > 0 ? { x } : {}) };
        }
    );
}

// ---------- 局面（重播著手，有快取） ----------

const cache = new Map<string, GoPosition | null>();
const CACHE_KEEP = 32;
const keyOf = (s: GoState, moves: readonly GoMove[] = s.history, resumes: readonly number[] = s.pos.resumes) =>
    `${s.pos.size}|${s.pos.handicap}|${resumes.join(',')}|${moves.map(m => m.p).join(',')}`;

function remember(key: string, pos: GoPosition | null) {
    cache.delete(key);
    cache.set(key, pos);
    while (cache.size > CACHE_KEEP) cache.delete(cache.keys().next().value as string);
}

/** 這一盤現在的局面（盤面、輪到誰、提子數、連續虛手數…）；著手資料毀損時是 null */
export function positionOf(s: GoState): GoPosition | null {
    const key = keyOf(s);
    if (cache.has(key)) {
        const hit = cache.get(key) ?? null;
        remember(key, hit);
        return hit;
    }
    const pos = replay(s.pos.size, s.pos.handicap, s.history.map(m => m.p), s.pos.resumes);
    remember(key, pos);
    return pos;
}

// ---------- 對局 ----------

const withStreak = (pos: GoPos, side: number, streak: number | undefined): GoPos => {
    if (streak === undefined || pos.lowStreak[side] === streak) return pos;
    const lowStreak = [...pos.lowStreak];
    lowStreak[side] = streak;
    return { ...pos, lowStreak };
};

function playable(s: GoState, side: number): GoPosition | null {
    if (s.status !== 'playing' || s.pos.phase !== 'play' || s.turn !== side || side < 0) return null;
    const pos = positionOf(s);
    if (!pos || pos.next !== colorOfSeat(s.pos, side)) return null;
    return pos;
}

/** 落子；不合法（禁著點、打劫、全局同形、有子）回傳 null。streak 是電腦的低勝率連續手數 */
export function playGo(s: GoState, side: number, p: number, now: number, streak?: number): GoState | null {
    if (s.status === 'playing' && s.pos.phase === 'play' && s.turn === side && isFlagged(s, now)) return timeout(s, now);
    const pos = playable(s, side);
    if (!pos) return null;
    const r = play(pos, p);
    if (!r.ok) return null;
    const x = r.captured.length;
    const history = [...s.history, x ? { p, c: pos.next, x } : { p, c: pos.next }];
    remember(keyOf(s, history), r.pos);
    const ns = advanceTurn({ ...s, history, pos: withStreak(s.pos, side, streak) }, now);
    return pushEvent(ns, { type: 'move', side, ...(x ? { capture: true, call: `提 ${x} 子` } : {}) });
}

/** 虛手：雙方接連虛手就進入數子階段（雙方都還沒落子就虛手 → 取消，規格 §2.7） */
export function passGo(s: GoState, side: number, now: number, streak?: number): GoState | null {
    if (s.status === 'playing' && s.pos.phase === 'play' && s.turn === side && isFlagged(s, now)) return timeout(s, now);
    const pos = playable(s, side);
    if (!pos) return null;
    const np = pass(pos);
    const history = [...s.history, { p: PASS, c: pos.next }];
    remember(keyOf(s, history), np);
    let ns = advanceTurn({ ...s, history, pos: withStreak(s.pos, side, streak) }, now);
    ns = pushEvent(ns, { type: 'pass', side, call: '虛手' });
    if (np.passes < 2) return ns;
    if (stonesPlayed(np) === 0) return cancelled(ns, now, '雙方都還沒落子就連續虛手，對局取消（不計勝負）');
    return enterScoring(ns, now);
}

/** 進入數子階段：主棋鐘暫停、確認計時開始；有電腦時輪到電腦表態（控制器才會問電腦） */
function enterScoring(s: GoState, now: number): GoState {
    const bot = s.seats.findIndex(p => isBotId(p.id));
    const pos: GoPos = { ...s.pos, phase: 'scoring', dead: [], estimated: false, agree: ['', ''], resumeReq: [false, false], scoreEndsAt: scoreDeadline(s, now) };
    return pushEvent({ ...s, pos, turn: bot >= 0 ? bot : s.turn, offer: null }, { type: 'pass', call: '數子' });
}

// ---------- 數子階段 ----------

const scoringNow = (s: GoState) => s.status === 'playing' && s.pos.phase === 'scoring';

/** 系統建議的死子（雙方看到同一份）：第 k 次數子階段還沒有建議時寫入一次 */
export function setInitialDead(s: GoState, k: number, dead: readonly number[], now: number): GoState | null {
    if (!scoringNow(s) || s.pos.estimated) return null;
    const pos = positionOf(s);
    if (!pos || scoringRound(pos) !== k) return null;
    return { ...s, pos: { ...s.pos, dead: normalizeDead(pos.board, s.pos.size, dead), estimated: true, agree: ['', ''], scoreEndsAt: scoreDeadline(s, now) } };
}

/** 標記變更：雙方的同意都失效，確認計時重新開始 */
function withMarks(s: GoState, dead: number[], now: number): GoState {
    return { ...s, pos: { ...s.pos, dead, estimated: true, agree: ['', ''], scoreEndsAt: scoreDeadline(s, now) } };
}

/** 點一下切換整串棋的死活（確定活棋要長按，由畫面先擋；這裡一律照做） */
export function toggleGoDead(s: GoState, side: number, p: number, now: number): GoState | null {
    if (!scoringNow(s) || side < 0 || side > 1) return null;
    const pos = positionOf(s);
    if (!pos) return null;
    const dead = toggleDead(pos.board, s.pos.size, s.pos.dead, p, { force: true });
    return dead ? withMarks(s, dead, now) : null;
}

/** 回復系統判斷（estimateDead 的死子） */
export function restoreGoDead(s: GoState, side: number, dead: readonly number[], now: number): GoState | null {
    if (!scoringNow(s) || side < 0 || side > 1) return null;
    const pos = positionOf(s);
    if (!pos) return null;
    const next = normalizeDead(pos.board, s.pos.size, dead);
    if (deadKey(next) === deadKey(s.pos.dead)) return null;
    return withMarks(s, next, now);
}

/** 同意目前的標記；雙方都同意同一份標記就依標記計分結束 */
export function agreeGo(s: GoState, side: number, now: number, expectedKey?: string): GoState | null {
    if (!scoringNow(s) || !s.pos.estimated || side < 0 || side > 1) return null;
    const key = deadKey(s.pos.dead);
    // 玩家按下同意後，對手可能在寫入前改了標記。只能確認自己看到的結果。
    if (expectedKey !== undefined && expectedKey !== key) return null;
    if (s.pos.agree[side] === key) return null;
    const agree = [...s.pos.agree];
    agree[side] = key;
    const ns: GoState = { ...s, pos: { ...s.pos, agree } };
    if (agree.every(a => a === key)) return finishScore(ns, now, s.pos.dead, false);
    return pushEvent(ns, { type: 'pass', side, call: '同意' });
}

/**
 * 繼續對局：第一次數子階段任一方可以單方面恢復（有爭議，以實戰解決）；
 * 第二次以後要雙方都要求才恢復。由最後虛手者的對手先下，主棋鐘從現在重新走。
 */
export function resumeGo(s: GoState, side: number, now: number): GoState | null {
    if (!scoringNow(s) || side < 0 || side > 1) return null;
    const pos = positionOf(s);
    if (!pos) return null;
    if (scoringRound(pos) >= 2) {
        if (s.pos.resumeReq[side]) return null;
        const resumeReq = [...s.pos.resumeReq];
        resumeReq[side] = true;
        if (!resumeReq.every(Boolean)) return pushEvent({ ...s, pos: { ...s.pos, resumeReq } }, { type: 'pass', side, call: '要求繼續對局' });
    }
    const resumes = [...s.pos.resumes, s.history.length];
    const np = resume(pos);
    const next: GoState = {
        ...s,
        turn: seatOfColor(s.pos, pos.next),
        turnStartedAt: now,
        pos: { ...s.pos, phase: 'play', resumes, dead: [], estimated: false, agree: ['', ''], resumeReq: [false, false], scoreEndsAt: 0 },
    };
    remember(keyOf(next), np);
    return pushEvent(next, { type: 'pass', side, call: '繼續對局' });
}

/** 第二次以後的爭議：不同意，依盤面現況計分（盤上棋子全部算活棋，規格 §4.2(5)） */
export function scoreAsIs(s: GoState, side: number, now: number): GoState | null {
    if (!scoringNow(s) || side < 0 || side > 1) return null;
    const pos = positionOf(s);
    if (!pos || scoringRound(pos) < 2) return null;
    return finishScore(s, now, [], true);
}

/** 依死子標記計分，結束這一盤 */
export function finishScore(s: GoState, now: number, dead: readonly number[], asIs: boolean, note?: string): GoState | null {
    const pos = positionOf(s);
    if (!pos) return null;
    const marks = normalizeDead(pos.board, s.pos.size, dead);
    const res = resultOf(scoreArea(pos.board, s.pos.size, marks, s.pos.komi), s.pos.handicap);
    const winner = res.winner === null ? null : seatOfColor(s.pos, res.winner);
    const detail = `${res.text}${asIs ? '（依盤面現況計分）' : ''}${note ? `（${note}）` : ''}`;
    // 數子期間主棋鐘已暫停，結算時不能再扣掉雙方確認結果所用的時間。
    return finish({ ...s, turnStartedAt: now, pos: { ...s.pos, dead: marks, asIs } }, winner, 'score', now, detail);
}

/** 結束時（或數子階段）的計分結果；不是數子結束時回傳 null */
export function goResult(s: GoState): GoResult | null {
    const pos = positionOf(s);
    if (!pos) return null;
    return resultOf(scoreArea(pos.board, s.pos.size, s.pos.dead, s.pos.komi), s.pos.handicap);
}

// ---------- 取消、悔棋、時間 ----------

/** 取消對局（不計勝負，比分也不算）：雙方合計前 6 手內任一方可以取消 */
export function canCancelGo(s: GoState): boolean {
    return s.status === 'playing' && s.pos.phase === 'play' && s.history.length < CANCEL_MOVES;
}

export function cancelGo(s: GoState, side: number, now: number): GoState | null {
    if (side < 0 || side > 1 || !canCancelGo(s)) return null;
    return cancelled(s, now, `${COLOR_NAME[colorOfSeat(s.pos, side)]}在開局時取消對局（不計勝負）`);
}

function cancelled(s: GoState, now: number, detail: string): GoState {
    const ended = finish(s, null, 'cancelled', now, detail);
    return { ...ended, series: s.series };
}

/**
 * 能不能請求悔棋：對電腦一律可以（退回自己上一手和電腦的應手）；
 * 真人對真人要房間允許，而且只能在自己剛下完、對方還沒下之前，每人每盤最多 3 次。
 */
export function canUndoGo(s: GoState, by: number): boolean {
    if (s.status !== 'playing' || s.pos.phase !== 'play' || by < 0) return false;
    if (!vsBot(s)) {
        if (s.options.undo !== 'on' || s.turn === by || (s.undos[by] ?? 0) >= MAX_UNDOS) return false;
    }
    const plies = undoPlies(s, by);
    return plies <= s.history.length;
}

export function undoGo(s: GoState, plies: number): GoState | null {
    if (plies <= 0 || plies > s.history.length || s.pos.phase !== 'play') return null;
    const history = s.history.slice(0, s.history.length - plies);
    const resumes = s.pos.resumes.filter(i => i <= history.length);
    const pos = replay(s.pos.size, s.pos.handicap, history.map(m => m.p), resumes);
    if (!pos) return null;
    const next: GoState = { ...s, history, ply: Math.max(0, s.ply - plies), turn: seatOfColor(s.pos, pos.next), pos: { ...s.pos, resumes } };
    remember(keyOf(next), pos);
    return next;
}

/** 這一手的截止時間：數子階段看確認計時，對局中看棋鐘 */
export function goDeadline(s: GoState): number | null {
    if (s.status !== 'playing') return null;
    return s.pos.phase === 'scoring' ? s.pos.scoreEndsAt || null : deadlineOf(s);
}

/** 時間到：對局中超時判負（圍棋沒有例外）；數子階段確認時間到就依當下標記計分 */
export function goTimeout(s: GoState, now: number): GoState | null {
    if (s.status !== 'playing') return null;
    if (s.pos.phase === 'scoring') {
        if (!s.pos.scoreEndsAt || now <= s.pos.scoreEndsAt + GRACE_MS) return null;
        if (!s.pos.estimated) {
            // 沒有人寫入系統建議（雙方都不在）：用系統建議的死子計分
            const pos = positionOf(s);
            if (!pos) return null;
            return finishScore(s, now, estimateDead(pos.board, s.pos.size).dead, false, '確認時間到，依系統判斷的死子計分');
        }
        return finishScore(s, now, s.pos.dead, false, '確認時間到，依目前的標記計分');
    }
    return timeout(s, now);
}

export const goClockPaused = (s: GoState) => s.status === 'playing' && s.pos.phase === 'scoring';

// ---------- 顯示用 ----------

/** 棋譜文字：「黑 Q16」「白 虛手」 */
export function moveText(size: number, m: GoMove): string {
    return `${COLOR_SHORT[m.c]} ${m.p === PASS ? '虛手' : pointName(size, m.p)}${m.x ? `・提 ${m.x}` : ''}`;
}

/** 各方提了幾子 */
export function capturesOf(s: GoState): Record<Stone, number> {
    const out: Record<Stone, number> = { [BLACK]: 0, [WHITE]: 0 } as Record<Stone, number>;
    for (const m of s.history) if (m.x) out[m.c] += m.x;
    return out;
}

export const END_TEXT: Partial<Record<EndReason, string>> = {
    score: '數子計分',
    resign: '中盤勝（對方認輸）',
    timeout: '超時',
    abandon: '對手離線',
    cancelled: '對局取消',
};

export function goEndText(end: GameEnd, s: GoState): string {
    if (end.reason === 'cancelled') return end.detail ?? '對局取消（不計勝負）';
    const winner = end.winner === null ? null : colorOfSeat(s.pos, end.winner);
    const who = winner ? COLOR_NAME[winner] : '';
    if (end.reason === 'score') return end.detail ?? '數子計分';
    if (end.reason === 'resign') return `${who}中盤勝（${winner ? COLOR_NAME[other(winner)] : ''}認輸）`;
    if (end.reason === 'timeout') return `${who}勝（${winner ? COLOR_NAME[other(winner)] : ''}超時）`;
    if (end.reason === 'abandon') return `${who}勝（對手離線太久）`;
    return END_TEXT[end.reason] ?? '';
}

/** 給 SGF 的 RE */
export function sgfResultOf(s: GoState): string | undefined {
    const end = s.end;
    if (!end) return undefined;
    if (end.reason === 'cancelled') return 'Void';
    if (end.reason === 'score') return goResult(s)?.sgf;
    if (end.winner === null) return '0';
    const c = colorOfSeat(s.pos, end.winner) === BLACK ? 'B' : 'W';
    return `${c}+${end.reason === 'timeout' ? 'T' : end.reason === 'resign' ? 'R' : 'F'}`;
}
