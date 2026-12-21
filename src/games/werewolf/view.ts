import type { WwChannel, WwChat, WwLogEntry, WwPlayer, WwRole, WwState } from './types';
import { canSpeak, currentSpeaker, isSpeechPhase, isVotePhase, playerOf } from './engine';

/*
 * 每個人看得到什麼、畫面上的文字。
 * - 存活的玩家只知道自己的身分；狼人知道隊友；預言家知道自己的查驗結果。
 * - 出局的人和觀戰者是上帝視角：看得到所有身分、夜晚發生的事和狼人頻道。
 * - 翻牌的白痴、開槍的獵人、自爆的狼人，身分對所有人公開。
 * 牌局資料本身每個人都讀得到（和其他牌桌一樣），這裡只負責畫面上不顯示。
 */

export type WwViewer = 'god' | 'wolf' | 'player';

/** 觀看者的視角：出局、觀戰或遊戲結束時是上帝視角 */
export function viewerKind(s: WwState, viewer: string | undefined): WwViewer {
    const me = viewer ? playerOf(s, viewer) : undefined;
    if (!me || !me.alive || s.phase === 'ended') return 'god';
    return me.role === 'wolf' ? 'wolf' : 'player';
}

/** viewer 看得到 target 的身分嗎；看得到時回傳身分 */
export function knownRole(s: WwState, viewer: string | undefined, target: WwPlayer): WwRole | null {
    if (viewer === target.id || target.revealed) return target.role;
    const kind = viewerKind(s, viewer);
    if (kind === 'god') return target.role;
    if (kind === 'wolf' && target.role === 'wolf') return 'wolf';
    return null;
}

/**
 * viewer 看得到 target 的哪張角色圖：知道身分才看得到（自己、狼隊友、上帝視角、公開翻牌），
 * 另外預言家查殺的人一定是狼人（狼人只有一種）。金水只知道是好人，不知道是哪個角色，所以沒有圖。
 */
export function portraitRole(s: WwState, viewer: string | undefined, target: WwPlayer): WwRole | null {
    const known = knownRole(s, viewer, target);
    if (known) return known;
    const me = viewer ? playerOf(s, viewer) : undefined;
    return me?.role === 'seer' && s.checks.some(c => c.target === target.id && c.wolf) ? 'wolf' : null;
}

/** 預言家自己的查驗結果：target → 是不是狼 */
export function checkMarks(s: WwState, viewer: string | undefined): Map<string, boolean> {
    const me = viewer ? playerOf(s, viewer) : undefined;
    const out = new Map<string, boolean>();
    if (me?.role === 'seer' || viewerKind(s, viewer) === 'god') for (const c of s.checks) out.set(c.target, c.wolf);
    return out;
}

export function logVisible(entry: WwLogEntry, kind: WwViewer): boolean {
    if (!entry.scope) return true;
    if (entry.scope === 'wolf') return kind !== 'player';
    return kind === 'god';
}

export function channelVisible(channel: WwChannel, kind: WwViewer): boolean {
    if (channel === 'public') return true;
    if (channel === 'wolf') return kind !== 'player';
    return kind === 'god';
}

const seat = (s: WwState, id: string) => (id ? `${playerOf(s, id)?.seat ?? '?'} 號` : '');
const seats = (s: WwState, ids: string[]) => ids.map(id => seat(s, id)).join('、');

export const DEATH_TEXT: Record<string, string> = {
    wolf: '被狼人殺害', poison: '被女巫毒死', vote: '被放逐', shot: '被獵人帶走', explode: '自爆',
};

const NO_SHERIFF: Record<string, string> = {
    none: '沒有人上警，本局沒有警長。',
    withdraw: '所有候選人都退水了，警徽流失。',
    noVoters: '警下沒有人可以投票，警徽流失。',
    noVotes: '警下全部棄票，警徽流失。',
    tie: '再次平票，警徽流失。',
    explode: '狼人再次自爆，警徽流失。',
    idiot: '白痴翻牌，警徽隨之流失。',
};

/** 紀錄的文字 */
export function logText(s: WwState, e: WwLogEntry): string {
    const who = seat(s, e.player);
    switch (e.type) {
        case 'night': return `第 ${e.day} 夜，天黑請閉眼。`;
        case 'dawn': return e.targets.length ? `天亮了。昨晚 ${seats(s, e.targets)} 出局。` : '天亮了。昨晚是平安夜。';
        case 'sheriff': return '開始競選警長：要競選的人請上警。';
        case 'run': return e.targets.length ? `上警的有 ${seats(s, e.targets)}。` : '沒有人上警。';
        case 'withdraw': return `${who} 退水，退出競選。`;
        case 'elected': return `${who} 當選警長，放逐投票時算 1.5 票。`;
        case 'noSheriff': return NO_SHERIFF[e.text] ?? '警徽流失。';
        case 'postpone': return '有狼人在競選時自爆，警長競選延到明天。';
        case 'badge': return e.targets.length ? `${who} 把警徽交給 ${seat(s, e.targets[0])}。` : `${who} 撕掉警徽，之後沒有警長。`;
        case 'order': return `警長 ${who} 決定從 ${seat(s, e.targets[0])} 開始發言，警長最後發言。`;
        case 'speak': return `輪到 ${who} 發言。`;
        case 'ballot': return ballotText(s, e);
        case 'pk': return `${seats(s, e.targets)} 平票，進入 PK：依序再發言一次。`;
        case 'exile': return `${who} 被放逐。`;
        case 'idiot': return `${who} 被投出，翻牌是白痴：免於放逐，之後不能投票。`;
        case 'noExile': return e.text === 'tie' ? '再次平票，今天沒有人被放逐。' : '沒有人投票，今天沒有人被放逐。';
        case 'shoot': return `${who} 是獵人，開槍帶走 ${seat(s, e.targets[0])}。`;
        case 'explode': return `${who} 是狼人，自爆！今天直接進入黑夜。`;
        case 'claim': return `${who} 宣稱是預言家：查驗 ${seat(s, e.targets[0])} 是${e.wolf ? '狼人（查殺）' : '好人（金水）'}。`;
        case 'say': return e.text;
        case 'skip': return `${who} 離線，略過發言。`;
        case 'words': return `${who} 發表遺言。`;
        case 'wolfKill': return e.targets.length ? `狼隊今晚擊殺 ${seat(s, e.targets[0])}。` : '狼隊今晚選擇空刀。';
        case 'secret': return secretText(s, e);
        case 'end': return e.text === 'wolf' ? '遊戲結束，狼人陣營獲勝。' : '遊戲結束，好人陣營獲勝。';
        default: return '';
    }
}

function ballotText(s: WwState, e: WwLogEntry): string {
    const sheriff = e.text === 'sheriff_vote' || e.text === 'sheriff_pk_vote';
    const groups = new Map<string, string[]>();
    for (const b of e.ballots) {
        const list = groups.get(b.to) ?? [];
        list.push(seat(s, b.from).replace(' 號', '') + (b.weight > 1 ? '（警）' : ''));
        groups.set(b.to, list);
    }
    const parts = [...groups.entries()].filter(([to]) => to).map(([to, from]) => {
        const total = e.ballots.filter(b => b.to === to).reduce((sum, b) => sum + b.weight, 0);
        return `${seat(s, to)} ${total} 票（${from.join('、')}）`;
    });
    const abstain = groups.get('');
    if (abstain?.length) parts.push(`棄票：${abstain.join('、')}`);
    return `${sheriff ? '警長投票' : '放逐投票'}：${parts.join('；') || '全部棄票'}`;
}

function secretText(s: WwState, e: WwLogEntry): string {
    const [kill, guard, poison, check] = e.targets;
    const parts = [kill ? `狼人刀 ${seat(s, kill)}` : '狼人空刀'];
    if (e.text === 'guard') parts.push(guard ? `守衛守 ${seat(s, guard)}` : '守衛空守');
    if (e.wolf) parts.push(`女巫救 ${seat(s, kill)}`);
    if (poison) parts.push(`女巫毒 ${seat(s, poison)}`);
    if (check) {
        const t = playerOf(s, check);
        parts.push(`預言家驗 ${seat(s, check)}（${t?.role === 'wolf' ? '狼人' : '好人'}）`);
    }
    return `上帝視角 · 第 ${e.day} 夜：${parts.join('，')}。`;
}

/** 標題，例如「第 2 天 · 放逐投票」 */
export function phaseTitle(s: WwState): string {
    const names: Record<string, string> = {
        intro: '發放身分', night: '黑夜', sheriff_signup: '警長競選 · 上警', sheriff_speech: '警長競選 · 發言',
        sheriff_vote: '警長競選 · 投票', sheriff_pk_speech: '警長競選 · PK 發言', sheriff_pk_vote: '警長競選 · PK 投票',
        death: '出局處理', order: '決定發言順序', speech: '白天發言', vote: '放逐投票', pk_speech: 'PK 發言',
        pk_vote: 'PK 投票', ended: '遊戲結束',
    };
    if (s.phase === 'intro' || s.phase === 'ended') return names[s.phase];
    return `${s.phase === 'night' ? `第 ${s.day} 夜` : `第 ${s.day} 天`} · ${names[s.phase]}`;
}

/** 給所有人看的現況說明 */
export function statusText(s: WwState): string {
    const speaker = currentSpeaker(s);
    if (s.phase === 'intro') return '請確認自己的身分，馬上就要天黑了。';
    if (s.phase === 'night') return s.night.stage === 'act' ? '天黑請閉眼。夜晚行動中…' : '天黑請閉眼。女巫行動中…';
    if (s.phase === 'sheriff_signup') return '要競選警長的人請上警。';
    if (speaker) return `${seat(s, speaker)} ${playerOf(s, speaker)?.name ?? ''} 發言中`;
    if (isVotePhase(s.phase)) {
        const done = s.voters.filter(id => playerOf(s, id)?.vote).length;
        return `投票中（${done}/${s.voters.length}）`;
    }
    if (s.phase === 'order') return `警長 ${seat(s, s.sheriff)} 正在決定發言順序`;
    if (s.phase === 'death') {
        const t = s.deaths[0];
        if (!t) return '';
        return t.words ? `${seat(s, t.id)} 發表遺言中` : `${seat(s, t.id)} 是否發動技能…`;
    }
    if (s.phase === 'ended') return s.winner === 'wolf' ? '狼人陣營獲勝' : '好人陣營獲勝';
    return '';
}

export const WIN_REASON: Record<string, string> = {
    wolves: '所有狼人都已出局。',
    villagers: '所有平民都已出局（屠邊）。',
    gods: '所有神職都已出局（屠邊）。',
    good: '所有好人都已出局（屠城）。',
};

export type WwTimelineItem =
    | { kind: 'log'; key: string; entry: WwLogEntry; text: string }
    | { kind: 'chat'; key: string; chat: WwChat };

/** 紀錄和聊天合併成一條時間線：聊天排在送出時看到的那一筆紀錄之後 */
export function timeline(s: WwState, chat: WwChat[], viewer: string | undefined): WwTimelineItem[] {
    const kind = viewerKind(s, viewer);
    const items: { order: [number, number, number]; item: WwTimelineItem }[] = [];
    const first = s.log[0]?.seq ?? 0;
    for (const e of s.log) {
        if (!logVisible(e, kind)) continue;
        items.push({ order: [e.seq, 0, 0], item: { kind: 'log', key: `l${e.seq}`, entry: e, text: logText(s, e) } });
    }
    for (const c of chat) {
        if (!channelVisible(c.channel, kind) || c.after < first - 1) continue;
        items.push({ order: [c.after, 1, c.at], item: { kind: 'chat', key: `c${c.id}`, chat: c } });
    }
    items.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.order[2] - b.order[2]);
    return items.map(x => x.item);
}

/**
 * 現在 viewer 可以用哪個頻道打字（null 不能打字）：輪到自己發言或發表遺言時是公開頻道（遺言時人已經出局，
 * 所以要先判斷）；出局的人和觀戰者是亡者頻道；狼人晚上是狼人頻道。
 */
export function chatChannel(s: WwState, viewer: string | undefined): WwChannel | null {
    const me = viewer ? playerOf(s, viewer) : undefined;
    if (s.phase === 'ended') return null;
    if (me && canSpeak(s, me.id)) return 'public';
    if (!me || !me.alive) return 'dead';
    if (s.phase === 'night' && me.role === 'wolf') return 'wolf';
    return null;
}

/** 發言階段的文字提示 */
export const speechLabel = (s: WwState) => (s.phase === 'sheriff_speech' || s.phase === 'sheriff_pk_speech' ? '競選發言' : isSpeechPhase(s.phase) ? '發言' : '遺言');
