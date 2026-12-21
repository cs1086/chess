import type {
    WwBallot, WwDeathCause, WwDeathTask, WwLogEntry, WwNight, WwPhase, WwPlayer, WwRules, WwSeat, WwState, WwTurn, WwWinner,
} from './types';
import { MAX_PLAYERS, MIN_PLAYERS, ROLE_CAMP } from './roles';
import { WEREWOLF_VERSION } from './normalize';

export { WEREWOLF_VERSION, isLegacyWerewolf, isMatchOver } from './normalize';

/*
 * 狼人殺的流程（程式擔任法官）。每個動作都是純函式：傳入目前的牌局，回傳新的牌局；不合法時回傳 null。
 * 寫入 Firebase、電腦行動、倒數和代打交給控制器（hook）。
 *
 * 一輪的順序：
 *   夜晚：狼人、預言家、守衛同時行動 → 女巫（知道刀口）
 *   第 1 天（有警長時）：上警 → 競選發言（可退水、自爆） → 警下投票（平票 PK，再平票警徽流失）
 *   天亮公布死訊 → 出局的人依序開槍、移交警徽、發表遺言（只有第一夜和白天出局的人有遺言）
 *   警長選發言順序 → 依序發言（狼人可以自爆，直接天黑） → 放逐投票（警長 1.5 票；平票 PK，再平票無人出局）
 *   被放逐的人開槍、移交警徽、發表遺言 → 天黑
 * 每次有人出局就檢查勝負，達成就立刻結束；夜晚同時達成雙方條件時，狼人先動手，算狼人獲勝。
 */

const MAX_LOG = 220;
/** 發身分的時間 */
export const INTRO_MS = 6000;

export type Rng = () => number;

/** 字串雜湊（FNV-1a），用來產生不受重新執行影響的亂數 */
export function hashOf(...parts: (string | number)[]): number {
    let h = 2166136261;
    const text = parts.join('|');
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/** 可重現的亂數（mulberry32） */
export function seededRng(seed: number): Rng {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffle<T>(items: T[], rng: Rng): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

export const isWerewolfBot = (id: string) => id.startsWith('bot_');
/** 由電腦決定的座位：電腦玩家，或真人離開後由電腦接手 */
export const isAiSeat = (p: WwPlayer) => isWerewolfBot(p.id) || p.botControl;
export const playerOf = (s: WwState, id: string) => s.players.find(p => p.id === id);
export const seatOf = (s: WwState, id: string) => s.players.findIndex(p => p.id === id);
/** 翻牌的白痴不能投票，也不能被投 */
export const canVote = (p: WwPlayer) => p.alive && !(p.role === 'idiot' && p.revealed);
export const livingWolves = (s: WwState) => s.players.filter(p => p.alive && p.role === 'wolf');
const aliveIds = (s: WwState) => s.players.filter(p => p.alive).map(p => p.id);

export const SPEECH_PHASES: WwPhase[] = ['sheriff_speech', 'sheriff_pk_speech', 'speech', 'pk_speech'];
export const VOTE_PHASES: WwPhase[] = ['sheriff_vote', 'sheriff_pk_vote', 'vote', 'pk_vote'];
const ELECTION_PHASES: WwPhase[] = ['sheriff_signup', 'sheriff_speech', 'sheriff_vote', 'sheriff_pk_speech', 'sheriff_pk_vote'];
/** 可以自爆的時候：白天的發言階段（含警長競選） */
export const EXPLODE_PHASES: WwPhase[] = ['sheriff_signup', 'sheriff_speech', 'sheriff_pk_speech', 'order', 'speech', 'pk_speech'];

export const isSpeechPhase = (phase: WwPhase) => SPEECH_PHASES.includes(phase);
export const isVotePhase = (phase: WwPhase) => VOTE_PHASES.includes(phase);
export const isElectionPhase = (phase: WwPhase) => ELECTION_PHASES.includes(phase);
export const isDayPhase = (phase: WwPhase) => phase !== 'night' && phase !== 'intro' && phase !== 'ended';

/** 正在發言的人（發言階段之外是 ''） */
export function currentSpeaker(s: WwState): string {
    return isSpeechPhase(s.phase) ? s.speakers[s.speakerIndex] ?? '' : '';
}

/** 現在可以用公開頻道說話：輪到自己發言，或正在發表遺言 */
export function canSpeak(s: WwState, id: string): boolean {
    if (currentSpeaker(s) === id) return true;
    const task = s.phase === 'death' ? s.deaths[0] : undefined;
    return !!task && task.id === id && task.words;
}

const freshNight = (): WwNight => ({
    stage: 'act', kill: '', seerDone: false, seerTarget: '', guardDone: false, guardTarget: '',
    witchDone: false, witchSave: false, witchPoison: '',
});

function update(s: WwState, id: string, patch: Partial<WwPlayer>): WwState {
    return { ...s, players: s.players.map(p => (p.id === id ? { ...p, ...patch } : p)) };
}

function log(s: WwState, entry: Partial<WwLogEntry> & Pick<WwLogEntry, 'type'>): WwState {
    const seq = s.logSeq + 1;
    const full: WwLogEntry = {
        seq, at: Date.now(), day: s.day, player: '', targets: [], text: '', wolf: false, ballots: [], scope: '', ...entry,
    };
    const all = [...s.log, full];
    return { ...s, log: all.length > MAX_LOG ? all.slice(all.length - MAX_LOG) : all, logSeq: seq };
}

const bySeat = (s: WwState) => (a: string, b: string) => (playerOf(s, a)?.seat ?? 0) - (playerOf(s, b)?.seat ?? 0);

/** 從 start 號開始往 dir 方向繞一圈的座位 id（含 start） */
function ring(s: WwState, startSeat: number, dir: 1 | -1): string[] {
    const n = s.players.length;
    const out: string[] = [];
    for (let k = 0; k < n; k++) {
        const seat = ((((startSeat - 1 + dir * k) % n) + n) % n) + 1;
        const p = s.players.find(x => x.seat === seat);
        if (p) out.push(p.id);
    }
    return out;
}

/** 依亂數種子決定起點和方向（沒有警長時的發言順序、警長競選的發言順序） */
function randomOrder(s: WwState, ids: string[], tag: string): string[] {
    if (!ids.length) return [];
    const sorted = [...ids].sort(bySeat(s));
    const h = hashOf(s.seed, s.day, tag);
    const start = h % sorted.length;
    const dir = (h >>> 8) % 2 === 0 ? 1 : -1;
    return sorted.map((_, k) => sorted[(((start + dir * k) % sorted.length) + sorted.length) % sorted.length]);
}

// ---------- 開局 ----------

export function createWerewolfGame(seats: WwSeat[], rules: Omit<WwRules, 'spectators'> & { spectators?: boolean }, rng: Rng = Math.random): WwState {
    const n = seats.length;
    if (n < MIN_PLAYERS || n > MAX_PLAYERS) throw new Error(`狼人殺需要 ${MIN_PLAYERS}～${MAX_PLAYERS} 位玩家，目前是 ${n} 位`);
    if (rules.roles.length !== n) throw new Error('角色數量和人數不符');
    const roles = shuffle(rules.roles, rng);
    const players: WwPlayer[] = seats.map((seat, i) => ({
        id: seat.id, name: seat.name, seat: i + 1, role: roles[i], alive: true, deathDay: 0, deathCause: '', revealed: false,
        botControl: false, wolfPick: '', signup: '', candidate: false, vote: '',
    }));
    return {
        game: 'werewolf',
        version: WEREWOLF_VERSION,
        rev: 0,
        rules: { ...rules, spectators: !!rules.spectators },
        players,
        phase: 'intro',
        day: 1,
        step: 1,
        night: freshNight(),
        pending: [],
        sheriff: '',
        electionDay: rules.sheriff ? 1 : 0,
        electionDelayed: false,
        speakers: [],
        speakerIndex: 0,
        voters: [],
        targets: [],
        deaths: [],
        afterDeaths: 'day',
        antidote: true,
        poison: true,
        lastGuard: '',
        checks: [],
        claims: [],
        log: [],
        logSeq: 0,
        winner: '',
        winReason: '',
        seed: Math.floor(rng() * 2 ** 31),
    };
}

// ---------- 勝負 ----------

/** 目前的勝負；還沒分出勝負時回傳 null */
export function checkWinner(s: WwState): { winner: Exclude<WwWinner, ''>; reason: WwState['winReason'] } | null {
    const living = s.players.filter(p => p.alive);
    const wolves = living.filter(p => p.role === 'wolf').length;
    const gods = living.filter(p => ROLE_CAMP[p.role] === 'god').length;
    const villagers = living.filter(p => p.role === 'villager').length;
    if (s.rules.win === 'side') {
        if (villagers === 0) return { winner: 'wolf', reason: 'villagers' };
        if (gods === 0) return { winner: 'wolf', reason: 'gods' };
    } else if (villagers + gods === 0) return { winner: 'wolf', reason: 'good' };
    if (wolves === 0) return { winner: 'good', reason: 'wolves' };
    return null;
}

/** 有人出局後檢查勝負：分出勝負就結束這一局 */
function finishIfWon(s: WwState): WwState | null {
    const result = checkWinner(s);
    if (!result) return null;
    const players = s.players.map(p => ({ ...p, wolfPick: '', vote: '', candidate: false }));
    const ended: WwState = {
        ...s, players, phase: 'ended', winner: result.winner, winReason: result.reason, speakers: [], speakerIndex: 0,
        voters: [], targets: [], deaths: [], pending: [], step: s.step + 1,
    };
    return log(ended, { type: 'end', text: result.winner });
}

function kill(s: WwState, id: string, cause: WwDeathCause): WwState {
    const p = playerOf(s, id);
    if (!p || !p.alive) return s;
    return update(s, id, { alive: false, deathDay: s.day, deathCause: cause, candidate: false, vote: '', wolfPick: '' });
}

// ---------- 夜晚 ----------

function startNight(s: WwState): WwState {
    const day = s.phase === 'intro' ? s.day : s.day + 1;
    const players = s.players.map(p => ({ ...p, wolfPick: '', vote: '', candidate: false }));
    const next: WwState = {
        ...s, players, phase: 'night', day, night: freshNight(), speakers: [], speakerIndex: 0, voters: [], targets: [], deaths: [],
        step: s.step + 1,
    };
    return log(next, { type: 'night', day });
}

/** 狼人選擇目標（target 是 '' 表示空刀）。電腦狼人跟著真人隊友的選擇 */
export function wolfPick(s: WwState, actor: string, target: string): WwState | null {
    if (s.phase !== 'night' || s.night.stage !== 'act') return null;
    const me = playerOf(s, actor);
    if (!me?.alive || me.role !== 'wolf') return null;
    if (target && !playerOf(s, target)?.alive) return null;
    const pick = target || '-';
    const follow = !isAiSeat(me);
    return {
        ...s,
        players: s.players.map(p => {
            if (p.id === actor) return { ...p, wolfPick: pick };
            if (follow && p.alive && p.role === 'wolf' && isAiSeat(p)) return { ...p, wolfPick: pick };
            return p;
        }),
    };
}

/** 狼人目前的共識：得票最多的目標（同票時依亂數種子決定）；'' 表示空刀或沒人選 */
export function wolfConsensus(s: WwState): string {
    const counts = new Map<string, number>();
    for (const w of livingWolves(s)) {
        if (w.wolfPick) counts.set(w.wolfPick, (counts.get(w.wolfPick) ?? 0) + 1);
    }
    if (!counts.size) return '';
    const max = Math.max(...counts.values());
    const top = [...counts.keys()].filter(k => counts.get(k) === max).sort();
    const choice = top[hashOf(s.seed, s.day, 'wolf') % top.length];
    return choice === '-' ? '' : choice;
}

/** 預言家查驗（target 是 '' 表示不查驗） */
export function seerCheck(s: WwState, actor: string, target: string): WwState | null {
    if (s.phase !== 'night' || s.night.stage !== 'act' || s.night.seerDone) return null;
    const me = playerOf(s, actor);
    if (!me?.alive || me.role !== 'seer') return null;
    const t = target ? playerOf(s, target) : undefined;
    if (target && (!t?.alive || target === actor)) return null;
    return {
        ...s,
        night: { ...s.night, seerDone: true, seerTarget: target },
        checks: t ? [...s.checks, { day: s.day, target, wolf: t.role === 'wolf' }] : s.checks,
    };
}

/** 守衛守護（target 是 '' 表示空守）；不能連續兩晚守同一人 */
export function guardProtect(s: WwState, actor: string, target: string): WwState | null {
    if (s.phase !== 'night' || s.night.stage !== 'act' || s.night.guardDone) return null;
    const me = playerOf(s, actor);
    if (!me?.alive || me.role !== 'guard') return null;
    if (target && (!playerOf(s, target)?.alive || target === s.lastGuard)) return null;
    return { ...s, night: { ...s.night, guardDone: true, guardTarget: target } };
}

/** 女巫可以救今晚被殺的人嗎 */
export function witchCanSave(s: WwState, witchId: string): boolean {
    if (!s.antidote || !s.night.kill) return false;
    if (s.night.kill !== witchId) return true;
    return s.rules.witchSelf === 'always' || (s.rules.witchSelf === 'first' && s.day === 1);
}

/** 女巫：save 用解藥救今晚被殺的人；poison 毒一個人（'' 不用毒）。同一晚只能用一瓶 */
export function witchAct(s: WwState, actor: string, save: boolean, poison: string): WwState | null {
    if (s.phase !== 'night' || s.night.stage !== 'witch' || s.night.witchDone) return null;
    const me = playerOf(s, actor);
    if (!me?.alive || me.role !== 'witch') return null;
    if (save && poison) return null;
    if (save && !witchCanSave(s, actor)) return null;
    if (poison && (!s.poison || poison === actor || !playerOf(s, poison)?.alive)) return null;
    return { ...s, night: { ...s.night, witchDone: true, witchSave: save, witchPoison: poison } };
}

/** 狼人、預言家、守衛都行動完：鎖定刀口，輪到女巫 */
function lockWolves(s: WwState): WwState {
    const kill = wolfConsensus(s);
    const next: WwState = { ...s, night: { ...s.night, stage: 'witch', kill }, step: s.step + 1 };
    return log(next, { type: 'wolfKill', targets: kill ? [kill] : [], scope: 'wolf' });
}

/** 夜晚結算：同守同救仍會死亡；守衛擋不住毒藥；被毒的獵人不能開槍 */
function finishNight(s: WwState): WwState {
    const { kill, guardTarget, witchSave, witchPoison, seerTarget } = s.night;
    const deaths: { id: string; cause: WwDeathCause }[] = [];
    if (kill) {
        const guarded = guardTarget === kill;
        const dies = guarded === witchSave;
        if (dies) deaths.push({ id: kill, cause: 'wolf' });
    }
    if (witchPoison) {
        const i = deaths.findIndex(d => d.id === witchPoison);
        if (i >= 0) deaths[i] = { id: witchPoison, cause: 'poison' };
        else deaths.push({ id: witchPoison, cause: 'poison' });
    }
    deaths.sort((a, b) => bySeat(s)(a.id, b.id));
    let next: WwState = {
        ...s, pending: deaths, antidote: s.antidote && !witchSave, poison: s.poison && !witchPoison, lastGuard: guardTarget,
    };
    // 上帝視角：出局的人和觀戰者看得到夜晚發生的事
    next = log(next, {
        type: 'secret', scope: 'god', targets: [kill, guardTarget, witchPoison, seerTarget],
        wolf: witchSave, text: s.players.some(p => p.role === 'guard') ? 'guard' : '',
    });
    if (next.rules.sheriff && next.electionDay === next.day) return startElection(next);
    return dawn(next, 'day');
}

// ---------- 系統推進（時間到了才往下走的步驟） ----------

/**
 * 不用等人的步驟往下走：發完身分天黑、夜晚行動完（至少等一段時間，不讓人從時間猜出誰已出局）、
 * 出局的人沒有事要做（稍等一下再往下）。還要等人時回傳 null。
 */
export function advance(s: WwState): WwState | null {
    const turn = turnInfo(s);
    if (turn.autoMs === null || turn.actors.length) return null;
    if (s.phase === 'intro') return startNight(s);
    if (s.phase === 'night') return s.night.stage === 'act' ? lockWolves(s) : finishNight(s);
    if (s.phase === 'death') return nextDeathTask(s);
    return null;
}

// ---------- 警長競選 ----------

function startElection(s: WwState): WwState {
    const players = s.players.map(p => ({ ...p, signup: (p.alive ? '' : 'pass') as WwPlayer['signup'], candidate: false, vote: '' }));
    return log({ ...s, players, phase: 'sheriff_signup', step: s.step + 1 }, { type: 'sheriff' });
}

/** 上警或不上警；所有人都決定好就開始競選發言 */
export function signup(s: WwState, actor: string, run: boolean): WwState | null {
    if (s.phase !== 'sheriff_signup') return null;
    const me = playerOf(s, actor);
    if (!me?.alive) return null;
    const next = update(s, actor, { signup: run ? 'run' : 'pass', candidate: run });
    if (next.players.some(p => p.alive && p.signup === '')) return next;
    const runners = next.players.filter(p => p.alive && p.signup === 'run').map(p => p.id);
    const listed = log(next, { type: 'run', targets: runners });
    if (runners.length === 0) return closeElection(listed, '', 'none');
    if (runners.length === 1) return closeElection(listed, runners[0]);
    return startSpeeches(listed, randomOrder(listed, runners, 'sheriff'), 'sheriff_speech');
}

/** 退水：競選發言時隨時可以退出；退水的人不能投票 */
export function withdraw(s: WwState, actor: string): WwState | null {
    if (s.phase !== 'sheriff_speech' && s.phase !== 'sheriff_pk_speech') return null;
    const me = playerOf(s, actor);
    if (!me?.alive || !me.candidate) return null;
    const next = log(update(s, actor, { candidate: false }), { type: 'withdraw', player: actor });
    const remaining = next.players.filter(p => p.alive && p.candidate && (s.phase === 'sheriff_speech' || s.targets.includes(p.id)));
    if (remaining.length <= 1) return closeElection(next, remaining[0]?.id ?? '', 'withdraw');
    return currentSpeaker(s) === actor ? nextSpeaker(next) : next;
}

/** 競選結束（winner 是 '' 表示警徽流失），接著天亮公布死訊 */
function closeElection(s: WwState, winner: string, reason = ''): WwState {
    const players = s.players.map(p => ({ ...p, candidate: false, vote: '' }));
    let next: WwState = { ...s, players, sheriff: winner, electionDay: 0, voters: [], targets: [] };
    next = winner ? log(next, { type: 'elected', player: winner }) : log(next, { type: 'noSheriff', text: reason });
    return dawn(next, 'day');
}

// ---------- 天亮與出局 ----------

/** 公布昨晚的死訊；then 是處理完出局的事之後要做什麼 */
function dawn(s: WwState, then: 'day' | 'night'): WwState {
    let next: WwState = { ...s, pending: [] };
    const dead: { id: string; cause: WwDeathCause }[] = [];
    for (const d of s.pending) {
        if (!playerOf(next, d.id)?.alive) continue;
        next = kill(next, d.id, d.cause);
        dead.push(d);
    }
    next = log(next, { type: 'dawn', targets: dead.map(d => d.id) });
    const over = finishIfWon(next);
    if (over) return over;
    // 只有第一夜出局的人有遺言；被毒的獵人不能開槍
    const firstNight = s.day === 1;
    const tasks: WwDeathTask[] = dead.map(d => ({
        id: d.id,
        words: firstNight,
        shoot: playerOf(next, d.id)?.role === 'hunter' && d.cause !== 'poison',
        badge: next.sheriff === d.id,
        wait: true,
    }));
    return startDeaths(next, tasks, then);
}

function startDeaths(s: WwState, tasks: WwDeathTask[], after: 'day' | 'night'): WwState {
    return settleDeaths({ ...s, phase: 'death', deaths: tasks, afterDeaths: after, step: s.step + 1 });
}

/** 跳過沒有事要做的出局；全部處理完就進入白天或天黑 */
function settleDeaths(s: WwState): WwState {
    let next = s;
    while (next.deaths.length) {
        const t = next.deaths[0];
        if (t.words || t.shoot || t.badge || t.wait) break;
        next = { ...next, deaths: next.deaths.slice(1) };
    }
    if (!next.deaths.length) return next.afterDeaths === 'night' ? startNight(next) : startDay(next);
    const t = next.deaths[0];
    return t.words ? log(next, { type: 'words', player: t.id }) : next;
}

function nextDeathTask(s: WwState): WwState {
    return settleDeaths({ ...s, deaths: s.deaths.slice(1), step: s.step + 1 });
}

/**
 * 出局的人處理完自己的事：shoot 是獵人要帶走的人（'' 不開槍）；badge 是警徽交給誰（'' 撕掉警徽）。
 * 遺言用聊天送出，按下完成就換下一位。
 */
export function finishDeath(s: WwState, actor: string, choice: { shoot?: string; badge?: string } = {}): WwState | null {
    if (s.phase !== 'death') return null;
    const task = s.deaths[0];
    if (!task || task.id !== actor) return null;
    let next = s;
    const shoot = task.shoot ? choice.shoot ?? '' : '';
    if (shoot) {
        if (shoot === actor || !playerOf(s, shoot)?.alive) return null;
        next = update(next, actor, { revealed: true });
        next = log(kill(next, shoot, 'shot'), { type: 'shoot', player: actor, targets: [shoot] });
        const over = finishIfWon(next);
        if (over) return over;
        const victim: WwDeathTask = { id: shoot, words: true, shoot: false, badge: next.sheriff === shoot, wait: false };
        next = { ...next, deaths: [next.deaths[0], victim, ...next.deaths.slice(1)] };
    }
    if (task.badge && next.sheriff === actor) {
        const to = choice.badge ?? '';
        if (to && (to === actor || !playerOf(next, to)?.alive)) return null;
        next = log({ ...next, sheriff: to }, { type: 'badge', player: actor, targets: to ? [to] : [] });
    }
    return nextDeathTask(next);
}

// ---------- 白天發言 ----------

function startDay(s: WwState): WwState {
    const sheriff = s.sheriff ? playerOf(s, s.sheriff) : undefined;
    if (sheriff?.alive) return { ...s, phase: 'order', step: s.step + 1, deaths: [] };
    return startSpeeches({ ...s, sheriff: '' }, randomOrder(s, aliveIds(s), 'speech'), 'speech');
}

/** 警長選擇發言方向（dir：1 往號碼大的一邊、-1 往號碼小的一邊），警長最後發言 */
export function chooseOrder(s: WwState, actor: string, dir: 1 | -1): WwState | null {
    if (s.phase !== 'order' || s.sheriff !== actor) return null;
    const me = playerOf(s, actor)!;
    const order = ring(s, me.seat + dir, dir).filter(id => id !== actor && playerOf(s, id)?.alive);
    const next = log(s, { type: 'order', player: actor, targets: order.slice(0, 1) });
    return startSpeeches(next, [...order, actor], 'speech');
}

/** 第一位、最後一位發言者（警長選方向時顯示） */
export function orderPreview(s: WwState, dir: 1 | -1): string {
    const me = playerOf(s, s.sheriff);
    if (!me) return '';
    return ring(s, me.seat + dir, dir).find(id => id !== me.id && playerOf(s, id)?.alive) ?? '';
}

function eligibleSpeaker(s: WwState, id: string): boolean {
    const p = playerOf(s, id);
    if (!p?.alive) return false;
    if (s.phase === 'sheriff_speech' || s.phase === 'sheriff_pk_speech') return p.candidate;
    return true;
}

function startSpeeches(s: WwState, order: string[], phase: WwPhase): WwState {
    const next: WwState = { ...s, phase, speakers: order, speakerIndex: -1, step: s.step };
    return nextSpeaker(next);
}

function nextSpeaker(s: WwState): WwState {
    let i = s.speakerIndex + 1;
    while (i < s.speakers.length && !eligibleSpeaker(s, s.speakers[i])) i++;
    if (i >= s.speakers.length) return afterSpeeches({ ...s, speakerIndex: i });
    return log({ ...s, speakerIndex: i, step: s.step + 1 }, { type: 'speak', player: s.speakers[i] });
}

/** 發言完畢 */
export function endSpeech(s: WwState, actor: string): WwState | null {
    if (!isSpeechPhase(s.phase) || currentSpeaker(s) !== actor) return null;
    return nextSpeaker(s);
}

/** 公開宣稱查驗結果（自稱預言家）：只能在自己發言或發表遺言時 */
export function claimCheck(s: WwState, actor: string, target: string, wolf: boolean): WwState | null {
    if (!canSpeak(s, actor) || target === actor || !playerOf(s, target)) return null;
    if (s.claims.some(c => c.player === actor && c.target === target && c.wolf === wolf)) return null;
    const next = { ...s, claims: [...s.claims, { player: actor, target, wolf, day: s.day }] };
    return log(next, { type: 'claim', player: actor, targets: [target], wolf });
}

/** 電腦的發言（寫進紀錄） */
export function say(s: WwState, actor: string, text: string): WwState {
    return log(s, { type: 'say', player: actor, text });
}

function afterSpeeches(s: WwState): WwState {
    const candidates = (pool?: string[]) =>
        s.players.filter(p => p.alive && p.candidate && (!pool || pool.includes(p.id))).map(p => p.id);
    switch (s.phase) {
        case 'sheriff_speech': {
            const remaining = candidates();
            if (remaining.length <= 1) return closeElection(s, remaining[0] ?? '', 'withdraw');
            const voters = s.players.filter(p => canVote(p) && p.signup === 'pass').map(p => p.id);
            if (!voters.length) return closeElection(s, '', 'noVoters');
            return startVote(s, 'sheriff_vote', voters, remaining);
        }
        case 'sheriff_pk_speech': {
            const remaining = candidates(s.targets);
            if (remaining.length <= 1) return closeElection(s, remaining[0] ?? '', 'withdraw');
            return startVote(s, 'sheriff_pk_vote', s.voters.filter(id => playerOf(s, id)?.alive), remaining);
        }
        case 'speech': {
            const living = s.players.filter(canVote).map(p => p.id);
            return startVote(s, 'vote', living, living);
        }
        case 'pk_speech': {
            const voters = s.players.filter(p => canVote(p) && !s.targets.includes(p.id)).map(p => p.id);
            return startVote(s, 'pk_vote', voters, s.targets.filter(id => playerOf(s, id)?.alive));
        }
        default:
            return s;
    }
}

// ---------- 投票 ----------

function startVote(s: WwState, phase: WwPhase, voters: string[], targets: string[]): WwState {
    const players = s.players.map(p => ({ ...p, vote: '' }));
    const next: WwState = { ...s, players, phase, voters, targets, speakers: [], speakerIndex: 0, step: s.step + 1 };
    return voters.length ? next : tally(next);
}

/** 投票（target 是 '' 表示棄票）；所有人投完就開票。開票前可以改票 */
export function castVote(s: WwState, actor: string, target: string): WwState | null {
    if (!isVotePhase(s.phase) || !s.voters.includes(actor)) return null;
    if (!playerOf(s, actor)?.alive) return null;
    if (target && (!s.targets.includes(target) || target === actor)) return null;
    const next = update(s, actor, { vote: target || '-' });
    return next.voters.some(id => playerOf(next, id)?.vote === '') ? next : tally(next);
}

/** 這一輪投票的權重：放逐投票時警長算 1.5 票 */
export function voteWeight(s: WwState, id: string): number {
    return (s.phase === 'vote' || s.phase === 'pk_vote') && s.sheriff === id ? 1.5 : 1;
}

function tally(s: WwState): WwState {
    const ballots: WwBallot[] = s.voters.map(id => {
        const v = playerOf(s, id)?.vote ?? '';
        return { from: id, to: v && v !== '-' ? v : '', weight: voteWeight(s, id) };
    });
    const totals = new Map<string, number>();
    for (const b of ballots) if (b.to) totals.set(b.to, (totals.get(b.to) ?? 0) + b.weight);
    const max = totals.size ? Math.max(...totals.values()) : 0;
    const leaders = [...totals.keys()].filter(id => totals.get(id) === max).sort(bySeat(s));
    const phase = s.phase;
    let next: WwState = { ...s, players: s.players.map(p => ({ ...p, vote: '' })) };
    next = log(next, { type: 'ballot', ballots, targets: leaders, text: phase });
    switch (phase) {
        case 'sheriff_vote':
            if (leaders.length === 1) return closeElection(next, leaders[0]);
            if (!leaders.length) return closeElection(next, '', 'noVotes');
            return startSpeeches(log({ ...next, targets: leaders }, { type: 'pk', targets: leaders }), leaders, 'sheriff_pk_speech');
        case 'sheriff_pk_vote':
            return closeElection(next, leaders.length === 1 ? leaders[0] : '', 'tie');
        case 'vote':
            if (leaders.length === 1) return exile(next, leaders[0]);
            if (!leaders.length) return startNight(log(next, { type: 'noExile', text: 'noVotes' }));
            return startSpeeches(log({ ...next, targets: leaders }, { type: 'pk', targets: leaders }), leaders, 'pk_speech');
        case 'pk_vote':
            if (leaders.length === 1) return exile(next, leaders[0]);
            return startNight(log(next, { type: 'noExile', text: leaders.length ? 'tie' : 'noVotes' }));
        default:
            return next;
    }
}

/** 放逐：白痴翻牌免死（警徽流失）；其他人出局，處理開槍、警徽、遺言後天黑 */
function exile(s: WwState, id: string): WwState {
    const p = playerOf(s, id)!;
    if (p.role === 'idiot' && !p.revealed) {
        let next = log(update(s, id, { revealed: true }), { type: 'idiot', player: id });
        if (next.sheriff === id) next = log({ ...next, sheriff: '' }, { type: 'noSheriff', text: 'idiot' });
        return startNight(next);
    }
    const wasSheriff = s.sheriff === id;
    const next = log(kill(s, id, 'vote'), { type: 'exile', player: id });
    const over = finishIfWon(next);
    if (over) return over;
    return startDeaths(next, [{ id, words: true, shoot: p.role === 'hunter', badge: wasSheriff, wait: false }], 'night');
}

// ---------- 自爆 ----------

/**
 * 狼人自爆：沒有遺言，當天直接天黑。在警長競選時自爆，競選延到下一天；延期後再自爆，警徽流失。
 */
export function explode(s: WwState, actor: string): WwState | null {
    if (!EXPLODE_PHASES.includes(s.phase)) return null;
    const me = playerOf(s, actor);
    if (!me?.alive || me.role !== 'wolf') return null;
    const wasSheriff = s.sheriff === actor;
    let next = log(update(kill(s, actor, 'explode'), actor, { revealed: true }), { type: 'explode', player: actor });
    const over = finishIfWon(next);
    if (over) return over;
    if (isElectionPhase(s.phase)) {
        const players = next.players.map(p => ({ ...p, candidate: false, vote: '' }));
        next = { ...next, players, voters: [], targets: [], speakers: [], speakerIndex: 0 };
        next = next.electionDelayed
            ? log({ ...next, electionDay: 0 }, { type: 'noSheriff', text: 'explode' })
            : log({ ...next, electionDay: s.day + 1, electionDelayed: true }, { type: 'postpone' });
        return dawn(next, 'night');
    }
    return startDeaths(next, [{ id: actor, words: false, shoot: false, badge: wasSheriff, wait: false }], 'night');
}

// ---------- 離開 ----------

/** 真人中途離開：這個座位交給電腦 */
export function leaveSeat(s: WwState, id: string): WwState | null {
    const p = playerOf(s, id);
    if (!p || p.botControl || isWerewolfBot(id) || s.phase === 'ended') return null;
    return update(s, id, { botControl: true });
}

// ---------- 現在輪到誰 ----------

/** 夜晚至少要這麼久（不讓人從時間猜出神職是否已出局） */
export const nightMinMs = (s: WwState) => 5000 + (hashOf(s.seed, s.day, 'night') % 4000);
export const witchMinMs = (s: WwState) => 3000 + (hashOf(s.seed, s.day, 'witch') % 3000);
const waitMs = (s: WwState) => 2500 + (hashOf(s.seed, s.step, 'wait') % 2500);

export function turnInfo(s: WwState): WwTurn {
    const key = `${s.step}`;
    const r = s.rules;
    const turn = (actors: string[], seconds: number, autoMs: number | null = null): WwTurn =>
        ({ key, phase: s.phase, actors, limitMs: seconds * 1000, autoMs: actors.length ? null : autoMs });
    switch (s.phase) {
        case 'intro':
            return turn([], 0, INTRO_MS);
        case 'night': {
            if (s.night.stage === 'act') {
                const actors = s.players.filter(p => p.alive && (
                    (p.role === 'wolf' && !p.wolfPick) || (p.role === 'seer' && !s.night.seerDone) || (p.role === 'guard' && !s.night.guardDone)
                )).map(p => p.id);
                return turn(actors, r.nightSeconds, nightMinMs(s));
            }
            const witch = s.players.filter(p => p.alive && p.role === 'witch' && !s.night.witchDone).map(p => p.id);
            return turn(witch, r.witchSeconds, witchMinMs(s));
        }
        case 'sheriff_signup':
            return turn(s.players.filter(p => p.alive && !p.signup).map(p => p.id), r.choiceSeconds);
        case 'order':
            return turn([s.sheriff], r.choiceSeconds);
        case 'death': {
            const t = s.deaths[0];
            if (!t) return turn([], 0, 0);
            const needs = t.words || t.shoot || t.badge;
            return turn(needs ? [t.id] : [], t.words ? r.wordsSeconds : r.choiceSeconds, waitMs(s));
        }
        case 'ended':
            return { key, phase: s.phase, actors: [], limitMs: 0, autoMs: null };
        default:
            if (isSpeechPhase(s.phase)) {
                const speaker = currentSpeaker(s);
                return turn(speaker ? [speaker] : [], r.speechSeconds);
            }
            if (isVotePhase(s.phase)) return turn(s.voters.filter(id => playerOf(s, id)?.vote === ''), r.voteSeconds);
            return turn([], 0);
    }
}

// ---------- 逾時 ----------

/** 狼人隊友目前選的目標（逾時、代打時跟著隊友） */
function teammatesPick(s: WwState, actor: string): string {
    const counts = new Map<string, number>();
    for (const w of livingWolves(s)) {
        if (w.id !== actor && w.wolfPick && w.wolfPick !== '-') counts.set(w.wolfPick, (counts.get(w.wolfPick) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || bySeat(s)(a[0], b[0]))[0];
    return best?.[0] ?? '';
}

/** 真人時間到了：替他做最保守的選擇（不查驗、不用藥、棄票、結束發言、不開槍、撕警徽） */
export function runTimeoutStep(s: WwState, actor: string): WwState | null {
    const turn = turnInfo(s);
    if (!turn.actors.includes(actor)) return null;
    const me = playerOf(s, actor);
    if (!me) return null;
    switch (s.phase) {
        case 'night':
            if (s.night.stage === 'witch') return witchAct(s, actor, false, '');
            if (me.role === 'wolf') return wolfPick(s, actor, teammatesPick(s, actor));
            if (me.role === 'seer') return seerCheck(s, actor, '');
            if (me.role === 'guard') return guardProtect(s, actor, '');
            return null;
        case 'sheriff_signup':
            return signup(s, actor, false);
        case 'order':
            return chooseOrder(s, actor, 1);
        case 'death':
            return finishDeath(s, actor, {});
        default:
            if (isSpeechPhase(s.phase)) return endSpeech(s, actor);
            if (isVotePhase(s.phase)) return castVote(s, actor, '');
            return null;
    }
}

/** 略過離線玩家的發言 */
export function skipSpeech(s: WwState, actor: string, reason: string): WwState | null {
    if (!isSpeechPhase(s.phase) || currentSpeaker(s) !== actor) return null;
    return nextSpeaker(log(s, { type: 'skip', player: actor, text: reason }));
}

/** 這一位玩家目前能不能自爆 */
export function canExplode(s: WwState, id: string): boolean {
    const p = playerOf(s, id);
    return !!p?.alive && p.role === 'wolf' && EXPLODE_PHASES.includes(s.phase);
}

/** 狼人陣營的人（狼人自己、出局的人和觀戰者看得到） */
export const wolfTeam = (s: WwState) => s.players.filter(p => p.role === 'wolf').map(p => p.id);
