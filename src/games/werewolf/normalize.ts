import type {
    WwBallot, WwChannel, WwChat, WwCheck, WwClaim, WwDeathCause, WwDeathTask, WwLogEntry, WwLogType, WwPhase, WwPlayer, WwRole, WwState,
} from './types';
import { asRecord, toArray, type Raw } from '../../utils/firebaseValue';
import { normalizeRules } from './rules';

/** 牌局資料的版本：格式改了就加一，舊牌局請玩家重新開局 */
export const WEREWOLF_VERSION = 1;
export const isLegacyWerewolf = (s: WwState) => s.version !== WEREWOLF_VERSION;
export const isMatchOver = (s: WwState) => s.phase === 'ended';

/*
 * 把 Firebase 讀到的原始資料整理成完整的狼人殺牌局：
 * 陣列被存成物件、空陣列和空字串欄位被刪掉、數字變成字串，都要補回來。
 */

const ROLES: WwRole[] = ['wolf', 'villager', 'seer', 'witch', 'hunter', 'idiot', 'guard'];
const PHASES: WwPhase[] = [
    'intro', 'night', 'sheriff_signup', 'sheriff_speech', 'sheriff_vote', 'sheriff_pk_speech', 'sheriff_pk_vote', 'death', 'order',
    'speech', 'vote', 'pk_speech', 'pk_vote', 'ended',
];
const CAUSES: WwDeathCause[] = ['wolf', 'poison', 'vote', 'shot', 'explode'];
const LOGS: WwLogType[] = [
    'night', 'dawn', 'sheriff', 'run', 'withdraw', 'elected', 'noSheriff', 'postpone', 'badge', 'order', 'speak', 'ballot', 'pk', 'exile',
    'idiot', 'noExile', 'shoot', 'explode', 'claim', 'say', 'skip', 'words', 'wolfKill', 'secret', 'end',
];
const CHANNELS: WwChannel[] = ['public', 'wolf', 'dead'];

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback);
const num = (v: unknown, fallback = 0) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) ? n : fallback;
};
const flag = (v: unknown) => v === true || v === 'true' || v === 1;
const strings = (v: unknown) => toArray<unknown>(v).map(x => str(x)).filter(Boolean);
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
    (list as readonly unknown[]).includes(v) ? (v as T) : fallback;

function readPlayer(p: Raw, i: number): WwPlayer {
    return {
        id: str(p.id),
        name: str(p.name),
        seat: num(p.seat, i + 1),
        role: oneOf(p.role, ROLES, 'villager'),
        alive: flag(p.alive),
        deathDay: num(p.deathDay),
        deathCause: oneOf<WwDeathCause | ''>(p.deathCause, CAUSES, ''),
        revealed: flag(p.revealed),
        botControl: flag(p.botControl),
        wolfPick: str(p.wolfPick),
        signup: oneOf<WwPlayer['signup']>(p.signup, ['run', 'pass'], ''),
        candidate: flag(p.candidate),
        vote: str(p.vote),
    };
}

function readLog(e: Raw): WwLogEntry {
    return {
        seq: num(e.seq),
        at: num(e.at),
        day: num(e.day, 1),
        type: oneOf(e.type, LOGS, 'say'),
        player: str(e.player),
        targets: strings(e.targets),
        text: str(e.text),
        wolf: flag(e.wolf),
        ballots: toArray<Raw>(e.ballots).map((b): WwBallot => ({ from: str(b.from), to: str(b.to), weight: num(b.weight, 1) })),
        scope: oneOf<WwLogEntry['scope']>(e.scope, ['wolf', 'god'], ''),
    };
}

function readTask(t: Raw): WwDeathTask {
    return { id: str(t.id), words: flag(t.words), shoot: flag(t.shoot), badge: flag(t.badge), wait: flag(t.wait) };
}

/** 把 Firebase 讀到的原始資料整理成完整的牌局 */
export function normalizeWerewolfState(raw: unknown): WwState {
    const data = asRecord(raw);
    const players = toArray<Raw>(data.players).map(readPlayer).sort((a, b) => a.seat - b.seat);
    const rulesRaw = asRecord(data.rules);
    const roles = toArray<unknown>(rulesRaw.roles).map(r => oneOf(r, ROLES, 'villager'));
    const night = asRecord(data.night);
    const log = toArray<Raw>(data.log).map(readLog).sort((a, b) => a.seq - b.seq);
    return {
        game: 'werewolf',
        version: num(data.version),
        rev: num(data.rev),
        ...(typeof data.turnStartedAt === 'number' ? { turnStartedAt: data.turnStartedAt } : {}),
        rules: normalizeRules(rulesRaw, roles.length === players.length ? roles : players.map(p => p.role)),
        players,
        phase: oneOf(data.phase, PHASES, 'ended'),
        day: num(data.day, 1),
        step: num(data.step, 1),
        night: {
            stage: night.stage === 'witch' ? 'witch' : 'act',
            kill: str(night.kill),
            seerDone: flag(night.seerDone),
            seerTarget: str(night.seerTarget),
            guardDone: flag(night.guardDone),
            guardTarget: str(night.guardTarget),
            witchDone: flag(night.witchDone),
            witchSave: flag(night.witchSave),
            witchPoison: str(night.witchPoison),
        },
        pending: toArray<Raw>(data.pending).map(d => ({ id: str(d.id), cause: oneOf(d.cause, CAUSES, 'wolf') })).filter(d => d.id),
        sheriff: str(data.sheriff),
        electionDay: num(data.electionDay),
        electionDelayed: flag(data.electionDelayed),
        speakers: strings(data.speakers),
        speakerIndex: num(data.speakerIndex),
        voters: strings(data.voters),
        targets: strings(data.targets),
        deaths: toArray<Raw>(data.deaths).map(readTask).filter(t => t.id),
        afterDeaths: data.afterDeaths === 'night' ? 'night' : 'day',
        antidote: flag(data.antidote),
        poison: flag(data.poison),
        lastGuard: str(data.lastGuard),
        checks: toArray<Raw>(data.checks).map((c): WwCheck => ({ day: num(c.day, 1), target: str(c.target), wolf: flag(c.wolf) })),
        claims: toArray<Raw>(data.claims).map((c): WwClaim => ({ player: str(c.player), target: str(c.target), wolf: flag(c.wolf), day: num(c.day, 1) })),
        log,
        logSeq: num(data.logSeq, log.length ? log[log.length - 1].seq : 0),
        winner: oneOf<WwState['winner']>(data.winner, ['wolf', 'good'], ''),
        winReason: oneOf<WwState['winReason']>(data.winReason, ['wolves', 'villagers', 'gods', 'good'], ''),
        seed: num(data.seed),
    };
}

/** 聊天紀錄（games/{id}/chat，依 push 的鍵排序） */
export function normalizeWerewolfChat(raw: unknown): WwChat[] {
    const data = asRecord(raw);
    return Object.entries(data)
        .map(([id, v]): WwChat => {
            const c = asRecord(v);
            return {
                id,
                from: str(c.from),
                channel: oneOf(c.channel, CHANNELS, 'public'),
                text: str(c.text).slice(0, 300),
                after: num(c.after),
                at: num(c.at),
                day: num(c.day, 1),
            };
        })
        .filter(c => c.from && c.text)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
