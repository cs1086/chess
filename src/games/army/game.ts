/*
 * 陸軍棋的一盤棋（純函式，Node 測試也能用）：佈陣階段、走棋、逾時跳過、勝負，接上雙人棋類的共用外框。
 *
 * 存進資料庫的盤面（pos）：
 * - phase：'setup' 佈陣中、'play' 開戰後。
 * - setups：雙方佈陣（25 字元，見 setup.ts）。佈陣中是目前的草稿：玩家每次調整都寫回來，
 *   時間到還沒按「佈好了」就用草稿開戰；還沒開始佈的是 ''。
 * - ready：佈陣中各方是否已按「佈好了」。
 * - setupEndsAt：佈陣截止時間（伺服器時間）。
 * - board：開戰後的完整盤面（60 字元）；佈陣中是 ''。
 * - quiet、timeouts：雙方合計連續沒有碰子的步數、各方累計逾時次數。
 * 棋譜（history）就是公開戰報（referee.ts 的 ArmyRecord），逾時被跳過的步也是一筆。
 *
 * 注意：這個網站沒有伺服器，完整盤面和雙方佈陣都存在資料庫裡（打開開發者工具看得到）。
 * 畫面和電腦都只用 view.ts 過濾後的視角，不會顯示對方未公開的棋子。
 */
import type { BoardState, EndReason, GameEnd, Seat, Series } from '../common/types';
import { isBotId } from '../common/types';
import { GRACE_MS, advanceTurn, baseState, finish, normalizeBase, pushEvent } from '../common/envelope';
import { asNumber, asRecord } from '../../utils/firebaseValue';
import { aiSetup } from './aiSetup';
import { mixSeed, seededRandom } from './rng';
import { fallbackSetup, isValidSetup } from './setup';
import { newGame, normalizeRecord, playMove, skipTurn, type ArmyEnd, type ArmyGame, type ArmyRecord } from './referee';
import {
    BOTH, CAPTURE, CAPTURE_BOMB, DEFAULT_STEP_SECONDS, LOSE, MOVED, QUIET_LIMIT, SETUP_MS, SIDE_NAME, STEP_SECONDS, WIN,
    normalizeRules, rulesFromOptions, type ArmyRules,
} from './pieces';

export interface ArmyPos {
    phase: 'setup' | 'play';
    rules: ArmyRules;
    setups: string[];
    ready: boolean[];
    setupEndsAt: number;
    board: string;
    quiet: number;
    timeouts: number[];
    /** 每步限時（毫秒） */
    stepMs: number;
}

export type ArmyState = BoardState<ArmyPos, ArmyRecord>;

/** 開房時可以選的每步時間 */
export const ARMY_STEPS: Record<string, { label: string; ms: number }> = Object.fromEntries(
    STEP_SECONDS.map(sec => [String(sec), { label: sec ? `每步 ${sec} 秒` : '走棋不計時', ms: sec * 1000 }])
);
export const ARMY_DEFAULT_STEP = String(DEFAULT_STEP_SECONDS);

/** 開房時可以選的佈陣時間 */
export const ARMY_SETUP_TIMES: Record<string, { label: string; ms: number }> = {
    '0': { label: '佈陣不計時', ms: 0 },
    '60': { label: '佈陣 60 秒', ms: 60_000 },
    '90': { label: '佈陣 90 秒', ms: SETUP_MS },
    '120': { label: '佈陣 120 秒', ms: 120_000 },
};
export const ARMY_DEFAULT_SETUP = '0';

const UNTIMED = { mainMs: 0, byoMs: 0, incMs: 0 };

/** 開一盤新棋：先佈陣。電腦一開始就佈好。座位 0 是紅方（先走）。 */
export function createArmy(seats: Seat[], options: Record<string, string>, now: number, series?: Series): ArmyState {
    const level = Number(options.level) || 2;
    const stepMs = (ARMY_STEPS[options.step] ?? ARMY_STEPS[ARMY_DEFAULT_STEP]).ms;
    const setupMs = (ARMY_SETUP_TIMES[options.setup] ?? ARMY_SETUP_TIMES[ARMY_DEFAULT_SETUP]).ms;
    const bots = seats.map(seat => isBotId(seat.id));
    const setups = seats.map((_, side) => (bots[side] ? aiSetup(level, seededRandom(mixSeed(now, side, 77))) : ''));
    return baseState<ArmyPos, ArmyRecord>({
        kind: 'army',
        seats,
        options,
        clock: UNTIMED,
        pos: {
            phase: 'setup',
            rules: rulesFromOptions(options),
            setups,
            ready: bots,
            setupEndsAt: setupMs ? now + setupMs : 0,
            board: '',
            quiet: 0,
            timeouts: [0, 0],
            stepMs,
        },
        now,
        series,
        botLevel: level,
    });
}

const SETUP_RE = /^[EPCYTLDJSBMF]{25}$/;
const BOARD_RE = /^[.EPCYTLDJSBMFepcytldjsbmf]{60}$/;

export function normalizeArmy(raw: unknown): ArmyState {
    const s = normalizeBase<ArmyPos, ArmyRecord>(
        raw,
        r => {
            const p = asRecord(r);
            const list = (v: unknown) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v as object) : []);
            const setups = [0, 1].map(i => {
                const x = list(p.setups)[i];
                return typeof x === 'string' && SETUP_RE.test(x) ? x : '';
            });
            const ready = [0, 1].map(i => list(p.ready)[i] === true);
            const timeouts = [0, 1].map(i => Math.max(0, asNumber(list(p.timeouts)[i], 0)));
            const board = typeof p.board === 'string' && BOARD_RE.test(p.board) ? p.board : '';
            const phase = p.phase === 'play' && board ? 'play' : 'setup';
            return {
                phase,
                rules: normalizeRules(p.rules),
                setups,
                ready,
                setupEndsAt: asNumber(p.setupEndsAt, 0),
                board,
                quiet: Math.max(0, asNumber(p.quiet, 0)),
                timeouts,
                stepMs: Math.max(0, asNumber(p.stepMs, DEFAULT_STEP_SECONDS * 1000)),
            };
        },
        normalizeRecord
    );
    return s;
}

/** 某一方的稱呼 */
export const sideName = (side: number) => SIDE_NAME[side] ?? '';

/** 裁判用的完整牌局（開戰後才有）。這盤已經結束（含認輸、超時）時 end 有值，視角會全部公開。 */
export function gameOf(s: ArmyState): ArmyGame {
    const end: ArmyEnd | null = s.status === 'ended'
        ? { winner: s.end?.winner ?? null, reason: (s.end?.reason ?? 'flag') as ArmyEnd['reason'], detail: s.end?.detail ?? '' }
        : null;
    return {
        rules: s.pos.rules,
        setups: s.pos.setups,
        board: s.pos.board,
        turn: s.turn,
        quiet: s.pos.quiet,
        timeouts: s.pos.timeouts,
        log: s.history,
        end,
    };
}

/** 這一手的截止時間：佈陣中是佈陣截止；開戰後是這一步的限時 */
export function armyDeadline(s: ArmyState): number | null {
    if (s.status !== 'playing') return null;
    if (s.pos.phase === 'setup') return s.pos.setupEndsAt || null;
    return s.pos.stepMs > 0 ? s.turnStartedAt + s.pos.stepMs : null;
}

const flagged = (s: ArmyState, now: number) => {
    const d = armyDeadline(s);
    return d !== null && now > d + GRACE_MS;
};

/** 開戰：還沒按「佈好了」的一方用草稿（沒有草稿就用推薦陣型或隨機合法佈陣） */
function startPlay(s: ArmyState, now: number): ArmyState | null {
    const setups = s.pos.setups.map(x => fallbackSetup(x || null));
    const g = newGame(setups, s.pos.rules);
    if (!g) return null;
    const ns: ArmyState = {
        ...s,
        pos: { ...s.pos, phase: 'play', setups, ready: [true, true], board: g.board, quiet: 0, timeouts: [0, 0] },
        clock: { mainMs: 0, byoMs: s.pos.stepMs, incMs: 0 },
        left: [0, 0],
        turn: 0,
        ply: 0,
        history: [],
        turnStartedAt: now,
        offer: null,
    };
    return pushEvent(ns, { type: 'start', call: '開戰' });
}

/** 佈陣中調整自己的草稿（每次互換、套用陣型都寫回來） */
export function draftSetup(s: ArmyState, side: number, setup: string): ArmyState | null {
    if (s.status !== 'playing' || s.pos.phase !== 'setup' || s.pos.ready[side]) return null;
    if (!isValidSetup(setup) || s.pos.setups[side] === setup) return null;
    const setups = [...s.pos.setups];
    setups[side] = setup;
    return { ...s, pos: { ...s.pos, setups } };
}

/** 按「佈好了」：鎖定佈陣；雙方都好了就開戰 */
export function lockSetup(s: ArmyState, side: number, setup: string, now: number): ArmyState | null {
    if (s.status !== 'playing' || s.pos.phase !== 'setup' || s.pos.ready[side]) return null;
    if (!isValidSetup(setup)) return null;
    // 時間已經到了（含寬限）：交給逾時處理，用草稿開戰
    if (flagged(s, now)) return armyTimeout(s, now);
    const setups = [...s.pos.setups];
    setups[side] = setup;
    const ready = [...s.pos.ready];
    ready[side] = true;
    const ns: ArmyState = { ...s, pos: { ...s.pos, setups, ready } };
    return ready.every(Boolean) ? startPlay(ns, now) : pushEvent(ns, { type: 'pass', side, call: 'ready' });
}

/** 某一步之後：輪到對方、音效事件、勝負 */
function afterStep(s: ArmyState, g: ArmyGame, side: number, now: number): ArmyState {
    const rec = g.log[g.log.length - 1];
    let ns: ArmyState = advanceTurn({ ...s, pos: { ...s.pos, board: g.board, quiet: g.quiet, timeouts: g.timeouts }, history: g.log }, now);
    if (rec.f < 0) {
        ns = pushEvent(ns, { type: 'pass', side, call: 'timeout' });
    } else {
        const battle = rec.r !== MOVED;
        const flagShown = rec.v0 !== undefined || rec.v1 !== undefined;
        const call = rec.r === CAPTURE || rec.r === CAPTURE_BOMB ? '奪旗' : flagShown ? '司令陣亡' : battle ? BATTLE_CALL[rec.r] : undefined;
        ns = pushEvent(ns, { type: 'move', side, capture: battle, ...(call ? { call } : {}) });
    }
    if (g.end) return finish(ns, g.end.winner, g.end.reason as EndReason, now, g.end.detail);
    return ns;
}

/** 戰鬥結果的喊字（中性，不透露是什麼棋子） */
export const BATTLE_CALL: Record<number, string> = { [WIN]: '攻方勝', [LOSE]: '守方勝', [BOTH]: '同歸於盡' };

/** 走一步（from → to）。不合法回傳 null；這一步已經逾時（含寬限）就跳過這一步。 */
export function playArmy(s: ArmyState, side: number, from: number, to: number, now: number): ArmyState | null {
    if (s.status !== 'playing' || s.pos.phase !== 'play' || s.turn !== side) return null;
    if (flagged(s, now)) return armyTimeout(s, now);
    const g = playMove(gameOf(s), from, to);
    if (!g) return null;
    return afterStep(s, g, side, now);
}

/** 時間到：佈陣中就開戰；開戰後跳過輪到的一方這一步（累計 5 次判負）。還沒到回傳 null。 */
export function armyTimeout(s: ArmyState, now: number): ArmyState | null {
    if (s.status !== 'playing' || !flagged(s, now)) return null;
    if (s.pos.phase === 'setup') return startPlay(s, now);
    const side = s.turn;
    const g = skipTurn(gameOf(s));
    if (!g) return null;
    return afterStep(s, g, side, now);
}

/** 雙方都已經開始走棋（求和要雙方都走過） */
export const armyStarted = (s: ArmyState) => s.pos.phase === 'play';

/** 結束原因的說明（認輸、超時、斷線、同意和棋由共用外框處理） */
export function armyEndText(end: GameEnd): string {
    if (end.detail) return end.detail;
    if (end.reason === 'move_limit') return `雙方連續 ${QUIET_LIMIT} 步沒有碰子，和局`;
    return '';
}
