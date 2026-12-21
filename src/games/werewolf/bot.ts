import type { WwClaim, WwPlayer, WwState } from './types';
import { ROLE_CAMP, ROLE_NAME } from './roles';
import {
    castVote, chooseOrder, claimCheck, endSpeech, finishDeath, guardProtect, hashOf, isAiSeat, isSpeechPhase, isVotePhase,
    livingWolves, playerOf, say, seerCheck, signup, skipSpeech, turnInfo, witchAct, witchCanSave, wolfPick,
} from './engine';

/*
 * 電腦玩家。只用自己看得到的資訊：自己的身分、狼人隊友、自己的查驗，加上公開的宣稱、票型、翻牌。
 * - 預言家報出所有查驗，競選時留警徽流。
 * - 狼人有時派一位悍跳預言家，給好人發查殺；其他狼人裝成平民，夜裡優先刀預言家。
 * - 好人相信一位自稱預言家的人（被他查殺的好人知道他在說謊），跟著查殺投票；沒有資訊時大家投同一位可疑的人。
 * 決定都由亂數種子算出，同一個局面重算結果一樣。
 */

const seatText = (s: WwState, id: string) => `${playerOf(s, id)?.seat ?? '?'} 號`;
const pickBy = <T>(items: T[], ...salt: (string | number)[]): T | undefined =>
    items.length ? items[hashOf(...salt) % items.length] : undefined;
const chance = (percent: number, ...salt: (string | number)[]) => hashOf(...salt) % 100 < percent;

/** 公開宣稱過預言家的人（依第一次宣稱的順序） */
export function seerClaimants(s: WwState): string[] {
    const out: string[] = [];
    for (const c of s.claims) if (!out.includes(c.player)) out.push(c.player);
    return out;
}

interface Mind {
    me: WwPlayer;
    /** 確定或認定是狼人的人 */
    wolves: Set<string>;
    /** 確定或認定是好人的人 */
    good: Set<string>;
    /** 相信的預言家（'' 沒有） */
    trusted: string;
    /** 認定說謊的自稱預言家 */
    liars: Set<string>;
}

function mindOf(s: WwState, id: string): Mind {
    const me = playerOf(s, id)!;
    const wolves = new Set<string>();
    const good = new Set<string>();
    for (const p of s.players) if (p.revealed) (p.role === 'wolf' ? wolves : good).add(p.id);
    if (me.role === 'wolf') {
        for (const p of s.players) (p.role === 'wolf' ? wolves : good).add(p.id);
        return { me, wolves, good, trusted: '', liars: new Set() };
    }
    good.add(me.id);
    if (me.role === 'seer') for (const c of s.checks) (c.wolf ? wolves : good).add(c.target);
    const others = seerClaimants(s).filter(c => c !== me.id);
    const liars = new Set<string>(me.role === 'seer' ? others : []);
    for (const c of s.claims) {
        if (c.player === me.id) continue;
        if ((c.wolf && good.has(c.target)) || (!c.wolf && wolves.has(c.target))) liars.add(c.player);
    }
    let trusted = me.role === 'seer' ? me.id : '';
    if (!trusted) {
        // 兩位以上自稱預言家：依直覺選一位相信（聽發言時對真預言家的印象稍好）
        const options = others.filter(c => !liars.has(c));
        trusted = options.length === 1 ? options[0]
            : [...options].sort((a, b) => trust(s, me.id, b) - trust(s, me.id, a))[0] ?? '';
    }
    if (trusted && trusted !== me.id) {
        for (const c of s.claims) if (c.player === trusted && c.target !== me.id) (c.wolf ? wolves : good).add(c.target);
        good.add(trusted);
    }
    for (const l of liars) wolves.add(l);
    return { me, wolves, good, trusted, liars };
}

const alive = (s: WwState) => s.players.filter(p => p.alive);

/** 大家都知道的好人：翻牌的白痴、開過槍的獵人 */
const publicGood = (s: WwState, id: string) => {
    const p = playerOf(s, id);
    return !!p?.revealed && p.role !== 'wolf';
};

/**
 * 電腦的「直覺」：模擬聽發言、看票型得到的印象。大家共同的印象占一半多，所以票不會太分散；
 * 真正的狼人稍微可疑一點（WOLF_TELL），好人電腦才不至於完全亂投。
 */
export const WOLF_TELL = 0.2;
const unit = (...salt: (string | number)[]) => (hashOf(...salt) % 1000) / 1000;
function gut(s: WwState, viewer: string, target: string): number {
    const tell = playerOf(s, target)?.role === 'wolf' ? WOLF_TELL : 0;
    return 0.55 * unit(s.seed, s.day, target, 'gut') + 0.45 * unit(s.seed, viewer, target, s.day, 'own') + tell;
}
/** 對自稱預言家的人的信任（真預言家的印象稍好） */
function trust(s: WwState, viewer: string, claimant: string): number {
    return unit(s.seed, viewer, claimant, 'trust') + (playerOf(s, claimant)?.role === 'seer' ? WOLF_TELL : 0);
}

/** 好人最懷疑的人（排除自己和認定的好人、相信的預言家） */
function topSuspect(s: WwState, pool: string[], mind: Mind): string {
    const options = pool.filter(id => id !== mind.me.id && !mind.good.has(id) && id !== mind.trusted && !publicGood(s, id));
    return [...options].sort((a, b) => gut(s, mind.me.id, b) - gut(s, mind.me.id, a))[0] ?? '';
}

/** 指定一位電腦狼人悍跳（板子有預言家時約六成的局會悍跳） */
export function fakeSeerOf(s: WwState): string {
    if (!s.players.some(p => p.role === 'seer')) return '';
    if (!chance(60, s.seed, 'fake')) return '';
    const bots = s.players.filter(p => p.role === 'wolf' && isAiSeat(p)).map(p => p.id).sort();
    return pickBy(bots, s.seed, 'fakeSeer') ?? '';
}

/** 這一次發言要新報的查驗（真預言家報實話，悍跳的狼人編一個） */
function newClaims(s: WwState, me: WwPlayer): { target: string; wolf: boolean }[] {
    const mine = s.claims.filter(c => c.player === me.id);
    const said = (t: string, w: boolean) => mine.some(c => c.target === t && c.wolf === w);
    if (me.role === 'seer') return s.checks.filter(c => !said(c.target, c.wolf)).map(c => ({ target: c.target, wolf: c.wolf }));
    if (me.role !== 'wolf' || fakeSeerOf(s) !== me.id) return [];
    if (mine.filter(c => c.day === s.day).length) return [];
    const claimedTargets = new Set(mine.map(c => c.target));
    const goods = alive(s).filter(p => p.role !== 'wolf' && !claimedTargets.has(p.id)).map(p => p.id).sort();
    const mates = alive(s).filter(p => p.role === 'wolf' && p.id !== me.id && !claimedTargets.has(p.id)).map(p => p.id).sort();
    const realSeer = seerClaimants(s).find(id => id !== me.id && playerOf(s, id)?.role !== 'wolf' && playerOf(s, id)?.alive);
    if (!mine.length && realSeer) return [{ target: realSeer, wolf: true }];
    if (mine.length % 2 === 1 && mates.length) return [{ target: pickBy(mates, s.seed, s.day, 'gold')!, wolf: false }];
    const target = pickBy(goods, s.seed, s.day, 'fakeKill');
    return target ? [{ target, wolf: true }] : [];
}

function claimText(s: WwState, c: Pick<WwClaim, 'target' | 'wolf'> & { day?: number }) {
    return `${c.day ? `第 ${c.day} 晚` : ''}查驗 ${seatText(s, c.target)} 是${c.wolf ? '狼人（查殺）' : '好人（金水）'}`;
}

// ---------- 白天 ----------

/** 放逐投票的對象（'' 棄票） */
function chooseVote(s: WwState, me: WwPlayer): string {
    const mind = mindOf(s, me.id);
    const targets = s.targets.filter(id => id !== me.id);
    if (!targets.length) return '';
    if (s.phase === 'sheriff_vote' || s.phase === 'sheriff_pk_vote') {
        if (me.role === 'wolf') {
            const fake = fakeSeerOf(s);
            if (targets.includes(fake)) return fake;
            return pickBy(targets.filter(id => !mind.wolves.has(id)), s.seed, me.id, s.day, 'sheriffW') ?? '';
        }
        if (mind.trusted && targets.includes(mind.trusted)) return mind.trusted;
        const safe = targets.filter(id => !mind.wolves.has(id));
        return [...safe].sort((a, b) => gut(s, me.id, a) - gut(s, me.id, b))[0] ?? '';
    }
    if (me.role === 'wolf') {
        const counts = new Map<string, number>();
        for (const p of s.players) if (p.vote && p.vote !== '-' && targets.includes(p.vote)) counts.set(p.vote, (counts.get(p.vote) ?? 0) + 1);
        const wagon = [...counts.entries()].filter(([id]) => !mind.wolves.has(id)).sort((a, b) => b[1] - a[1])[0]?.[0];
        if (wagon) return wagon;
        const seer = seerClaimants(s).find(id => targets.includes(id) && !mind.wolves.has(id));
        if (seer) return seer;
        return pickBy(targets.filter(id => !mind.wolves.has(id)).sort(), s.seed, s.day, 'wolfVote') ?? '';
    }
    const trustedKills = s.claims.filter(c => c.player === mind.trusted && c.wolf && targets.includes(c.target)).map(c => c.target);
    const known = [...trustedKills, ...[...mind.liars].filter(id => targets.includes(id)), ...[...mind.wolves].filter(id => targets.includes(id))];
    if (known.length) return known[0];
    return topSuspect(s, targets, mind);
}

function plannedVoteText(s: WwState, me: WwPlayer): string {
    const pool = alive(s).filter(p => p.id !== me.id && !(p.role === 'idiot' && p.revealed)).map(p => p.id);
    const fake: WwState = { ...s, phase: 'vote', targets: pool };
    const target = chooseVote(fake, me);
    return target ? `今天我會投 ${seatText(s, target)}。` : '我還沒有想投的人，先聽後面的發言。';
}

/** 電腦的發言內容 */
function speechOf(s: WwState, me: WwPlayer, claims: { target: string; wolf: boolean }[]): string {
    const mind = mindOf(s, me.id);
    const claimLine = (list: { target: string; wolf: boolean; day?: number }[]) => list.map(c => claimText(s, c)).join('，');
    const allMine = s.claims.filter(c => c.player === me.id);
    const isSeerTalk = me.role === 'seer' || (me.role === 'wolf' && fakeSeerOf(s) === me.id);
    if (s.phase === 'pk_speech' || s.phase === 'sheriff_pk_speech') {
        return s.phase === 'pk_speech'
            ? `我是好人，${isSeerTalk && allMine.length ? '我是預言家，' : ''}請大家把票投給另一位。`
            : `請把警徽給我，${isSeerTalk ? '我會帶好人找狼。' : '我會好好歸票。'}`;
    }
    if (isSeerTalk && (allMine.length || claims.length)) {
        const fresh = claims.length ? claimLine(claims.map(c => ({ ...c, day: me.role === 'seer' ? s.checks.find(k => k.target === c.target)?.day : s.day }))) : '';
        const head = me.role === 'wolf' && seerClaimants(s).some(id => id !== me.id) ? '我才是真預言家。' : '我是預言家。';
        const old = !claims.length ? `我的查驗：${claimLine(allMine)}。` : `${fresh}。`;
        const flow = s.phase === 'sheriff_speech'
            ? (() => {
                const pool = alive(s).filter(p => p.id !== me.id && !allMine.some(c => c.target === p.id) && !claims.some(c => c.target === p.id)).map(p => p.id).sort();
                const a = pickBy(pool, s.seed, me.id, 'flowA');
                const b = pickBy(pool.filter(id => id !== a), s.seed, me.id, 'flowB');
                return a && b ? `警徽流：先驗 ${seatText(s, a)}、再驗 ${seatText(s, b)}。` : '';
            })()
            : plannedVoteText(s, me);
        return `${head}${old}${flow}`;
    }
    if (s.phase === 'sheriff_speech') return me.role === 'wolf' ? '我是好人，上警想帶大家歸票。' : '我是好人，上警想幫大家整理資訊、歸票。';
    const intro = pickBy(['我是好人。', '我這邊是好人牌。', '我是好人，昨晚沒有資訊。'], s.seed, me.id, s.day, 'intro')!;
    let stance = '';
    if (me.role === 'wolf') {
        const fake = fakeSeerOf(s);
        if (fake && fake !== me.id && seerClaimants(s).includes(fake)) stance = `我比較相信 ${seatText(s, fake)} 是真預言家。`;
    } else if (mind.trusted && mind.trusted !== me.id) {
        stance = `我相信 ${seatText(s, mind.trusted)} 是真預言家。`;
    } else if (!seerClaimants(s).length) {
        stance = '目前還沒有預言家跳出來。';
    }
    return `${intro}${stance}${plannedVoteText(s, me)}`;
}

/** 遺言 */
function lastWordsOf(s: WwState, me: WwPlayer, shot: string): string {
    const shotText = shot ? `我開槍帶走 ${seatText(s, shot)}。` : '';
    if (me.role === 'wolf') {
        const mine = s.claims.filter(c => c.player === me.id);
        return mine.length ? `我是預言家，${mine.map(c => claimText(s, c)).join('，')}，好人加油。` : '我是好人，你們投錯人了。';
    }
    switch (me.role) {
        case 'seer':
            return s.checks.length ? `我是預言家，${s.checks.map(c => claimText(s, c)).join('，')}。` : '我是預言家，還沒有查驗。';
        case 'witch':
            return `我是女巫，解藥${s.antidote ? '還在' : '已經用了'}、毒藥${s.poison ? '還在' : '已經用了'}。`;
        case 'hunter':
            return `我是獵人。${shotText || '這一槍我先不開。'}`;
        case 'guard':
            return '我是守衛，好人加油。';
        default:
            return `我是${ROLE_NAME[me.role]}，好人加油。`;
    }
}

/** 獵人要帶走的人（'' 不開槍） */
function chooseShot(s: WwState, me: WwPlayer): string {
    const mind = mindOf(s, me.id);
    const living = alive(s).filter(p => p.id !== me.id).map(p => p.id);
    const trustedKill = s.claims.find(c => c.player === mind.trusted && c.wolf && living.includes(c.target))?.target;
    const known = trustedKill ?? [...mind.liars, ...mind.wolves].find(id => living.includes(id));
    if (known) return known;
    // 沒有確定的狼：第二天起帶走最可疑的人
    return s.day >= 2 ? topSuspect(s, living, mind) : '';
}

/** 警徽交給誰（'' 撕掉） */
function chooseBadge(s: WwState, me: WwPlayer, shot: string): string {
    const mind = mindOf(s, me.id);
    const living = alive(s).filter(p => p.id !== me.id && p.id !== shot && !(p.role === 'idiot' && p.revealed)).map(p => p.id);
    if (me.role === 'wolf') return living.find(id => mind.wolves.has(id)) ?? '';
    if (mind.trusted && living.includes(mind.trusted)) return mind.trusted;
    return living.find(id => mind.good.has(id)) ?? '';
}

// ---------- 夜晚 ----------

/** 狼人要刀的人：先刀真預言家，再刀翻牌的白痴、好人警長，其他隨機 */
export function chooseKill(s: WwState): string {
    const goods = alive(s).filter(p => p.role !== 'wolf');
    if (!goods.length) return '';
    const seer = seerClaimants(s).map(id => playerOf(s, id)).find(p => p?.alive && p.role !== 'wolf');
    if (seer) return seer.id;
    const idiot = goods.find(p => p.role === 'idiot' && p.revealed);
    if (idiot && chance(60, s.seed, s.day, 'idiot')) return idiot.id;
    const sheriff = goods.find(p => p.id === s.sheriff);
    if (sheriff && chance(50, s.seed, s.day, 'sheriffKill')) return sheriff.id;
    return pickBy(goods.map(p => p.id).sort(), s.seed, s.day, 'kill')!;
}

function chooseCheck(s: WwState, me: WwPlayer): string {
    const checked = new Set(s.checks.map(c => c.target));
    const pool = alive(s).filter(p => p.id !== me.id && !checked.has(p.id)).map(p => p.id).sort();
    if (!pool.length) return '';
    const claimant = seerClaimants(s).find(id => pool.includes(id));
    if (claimant) return claimant;
    if (s.sheriff && pool.includes(s.sheriff)) return s.sheriff;
    return topSuspect(s, pool, mindOf(s, me.id)) || pickBy(pool, s.seed, s.day, 'check')!;
}

function witchChoice(s: WwState, me: WwPlayer): { save: boolean; poison: string } {
    if (witchCanSave(s, me.id)) {
        const mind = mindOf(s, me.id);
        if (s.day === 1 || s.night.kill === mind.trusted || chance(40, s.seed, s.day, 'save')) return { save: true, poison: '' };
    }
    if (s.poison && s.day >= 2) {
        const mind = mindOf(s, me.id);
        const target = [...mind.wolves].find(id => id !== me.id && playerOf(s, id)?.alive);
        if (target && chance(70, s.seed, s.day, 'poison')) return { save: false, poison: target };
        // 沒有確定的狼：偶爾毒最可疑的人
        const living = alive(s).map(p => p.id);
        const hunch = topSuspect(s, living, mind);
        if (!target && hunch && chance(35, s.seed, s.day, 'hunch')) return { save: false, poison: hunch };
    }
    return { save: false, poison: '' };
}

function guardChoice(s: WwState, me: WwPlayer): string {
    if (s.day === 1) return '';
    const mind = mindOf(s, me.id);
    const ok = (id: string) => !!id && id !== s.lastGuard && !!playerOf(s, id)?.alive;
    if (ok(mind.trusted)) return mind.trusted;
    if (ok(me.id)) return me.id;
    return '';
}

// ---------- 一步 ----------

/** 電腦（或替離線的玩家）在目前的步驟行動。standIn：替離線玩家代打，不替他發言 */
export function runBotStep(s: WwState, actor: string, standIn = false): WwState | null {
    if (!turnInfo(s).actors.includes(actor)) return null;
    const me = playerOf(s, actor);
    if (!me) return null;
    switch (s.phase) {
        case 'night':
            if (s.night.stage === 'witch') {
                const c = witchChoice(s, me);
                return witchAct(s, actor, c.save, c.poison);
            }
            if (me.role === 'wolf') {
                const human = livingWolves(s).find(w => w.id !== actor && !isAiSeat(w) && w.wolfPick && w.wolfPick !== '-');
                return wolfPick(s, actor, human?.wolfPick ?? chooseKill(s));
            }
            if (me.role === 'seer') return seerCheck(s, actor, chooseCheck(s, me));
            if (me.role === 'guard') return guardProtect(s, actor, guardChoice(s, me));
            return null;
        case 'sheriff_signup': {
            const run = me.role === 'seer' ? chance(90, s.seed, actor, 'run')
                : me.role === 'wolf' && fakeSeerOf(s) === actor ? true
                    : chance(20, s.seed, actor, s.day, 'run');
            return signup(s, actor, run);
        }
        case 'order':
            return chooseOrder(s, actor, hashOf(s.seed, s.day, 'dir') % 2 ? 1 : -1);
        case 'death': {
            const task = s.deaths[0];
            const shot = task.shoot ? chooseShot(s, me) : '';
            let next = s;
            if (task.words && !standIn) {
                for (const c of me.role === 'seer' ? newClaims(s, me) : []) next = claimCheck(next, actor, c.target, c.wolf) ?? next;
                next = say(next, actor, lastWordsOf(next, me, shot));
            }
            return finishDeath(next, actor, { shoot: shot, badge: task.badge ? chooseBadge(s, me, shot) : '' });
        }
        default:
            if (isSpeechPhase(s.phase)) {
                if (standIn) return skipSpeech(s, actor, 'away');
                const claims = newClaims(s, me);
                let next = s;
                for (const c of claims) next = claimCheck(next, actor, c.target, c.wolf) ?? next;
                next = say(next, actor, speechOf(s, me, claims));
                return endSpeech(next, actor);
            }
            if (isVotePhase(s.phase)) return castVote(s, actor, chooseVote(s, me));
            return null;
    }
}

/** 電腦行動前的等待：模擬思考、打字的時間 */
export function botDelayMs(s: WwState, actor: string): number {
    const jitter = hashOf(s.seed, s.step, actor) % 1000;
    if (s.phase === 'night') return 1500 + jitter * 2;
    if (isSpeechPhase(s.phase)) return 2200 + jitter * 1.6;
    if (s.phase === 'death') return 2000 + jitter * 1.5;
    if (isVotePhase(s.phase)) return 700 + jitter * 1.6;
    return 900 + jitter;
}

/** 這一位是不是好人陣營（勝負畫面用） */
export const isGoodSide = (p: WwPlayer) => ROLE_CAMP[p.role] !== 'wolf';
