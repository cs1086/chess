import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ww from '../src/games/werewolf';
import type { WwRole, WwState } from '../src/games/werewolf';
import { resolveOptions, tableSizeOf } from '../src/games/options';
import { toFirebaseValue } from '../src/utils/firebaseValue';

// Firebase 會刪掉空值、空陣列，並可能把陣列轉成具有數字鍵的物件。
function persisted(state: unknown) {
    return JSON.parse(JSON.stringify(toFirebaseValue(state), (_, value) => {
        if (value == null) return undefined;
        if (Array.isArray(value)) return value.length ? { ...value } : undefined;
        return value;
    }));
}

const seats = (n: number, prefix = 'bot_') => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, name: `玩家${i + 1}` }));

/** 讓每個座位都由電腦行動，直到結束 */
function play(s: WwState, limit = 3000): { state: WwState; steps: number } {
    let steps = 0;
    while (s.phase !== 'ended' && steps < limit) {
        if (steps % 7 === 0) s = ww.normalizeWerewolfState(persisted(s));
        const turn = ww.turnInfo(s);
        const next = turn.actors.length ? ww.runBotStep(s, turn.actors[0]) : ww.advance(s);
        assert.ok(next, `第 ${steps} 步卡住：${s.phase}，等待 ${turn.actors.join(',')}`);
        s = next;
        steps++;
    }
    return { state: s, steps };
}

/** 依指定的角色開局（座位 i 拿 roles[i]），方便測特定情況 */
function fixed(roles: WwRole[], options: Record<string, string> = {}, ids?: string[]): WwState {
    const n = roles.length;
    const rules = { ...ww.rulesFromRoom(options, n), roles };
    const s = ww.createWerewolfGame(seats(n), rules, ww.seededRng(7));
    return {
        ...s,
        players: s.players.map((p, i) => ({ ...p, role: roles[i], id: ids?.[i] ?? p.id })),
    };
}

const id = (s: WwState, seat: number) => s.players[seat - 1].id;
const step = (s: WwState | null, what: string): WwState => {
    assert.ok(s, what);
    return s;
};

/** 跳過發身分，進入第一夜 */
const toNight = (s: WwState) => step(ww.advance(s), '天黑');

/** 夜晚：wolves 刀 kill，其他神職依參數行動，然後結算到天亮或警長競選 */
function night(s: WwState, o: { kill?: string; check?: string; guard?: string; save?: boolean; poison?: string } = {}): WwState {
    assert.equal(s.phase, 'night');
    for (const p of s.players.filter(x => x.alive)) {
        if (p.role === 'wolf') s = step(ww.wolfPick(s, p.id, o.kill ?? ''), '狼人選擇');
        if (p.role === 'seer') s = step(ww.seerCheck(s, p.id, o.check ?? ''), '查驗');
        if (p.role === 'guard') s = step(ww.guardProtect(s, p.id, o.guard ?? ''), '守護');
    }
    s = step(ww.advance(s), '女巫回合');
    const witch = s.players.find(p => p.alive && p.role === 'witch');
    if (witch) s = step(ww.witchAct(s, witch.id, !!o.save, o.poison ?? ''), '女巫');
    return step(ww.advance(s), '天亮');
}

/** 處理出局的事（不開槍、撕警徽、結束遺言），直到下一個階段 */
function clearDeaths(s: WwState): WwState {
    while (s.phase === 'death') {
        const t = s.deaths[0];
        s = t.words || t.shoot || t.badge ? step(ww.finishDeath(s, t.id, {}), '完成出局') : step(ww.advance(s), '等待');
    }
    return s;
}

/** 所有人依序發言完畢 */
function talk(s: WwState): WwState {
    while (ww.isSpeechPhase(s.phase)) s = step(ww.endSpeech(s, ww.currentSpeaker(s)), '結束發言');
    return s;
}

function vote(s: WwState, ballots: Record<number, number>): WwState {
    for (const voter of [...s.voters]) {
        const seat = s.players.find(p => p.id === voter)!.seat;
        const target = ballots[seat] ? id(s, ballots[seat]) : '';
        s = step(ww.castVote(s, voter, target), `${seat} 號投票`);
    }
    return s;
}

test('狼人殺 · 房間選項預設不計時、依人數配板', () => {
    const o = resolveOptions('werewolf', undefined);
    assert.equal(o.clock, 'none');
    assert.equal(o.players, 'auto');
    assert.equal(tableSizeOf('werewolf', o), null);
    assert.equal(tableSizeOf('werewolf', { ...o, players: '9' }), 9);
    const rules = ww.rulesFromRoom(o, 12);
    assert.equal(rules.board, '預女獵白');
    assert.equal(rules.sheriff, true);
    assert.equal(rules.speechSeconds, 0);
    assert.equal(rules.nightSeconds, 0);
    assert.equal(ww.rulesFromRoom({ ...o, fourth: 'guard' }, 12).board, '預女獵守');
    assert.equal(ww.rulesFromRoom(o, 9).sheriff, false);
    assert.equal(ww.rulesFromRoom({ ...o, sheriff: 'on' }, 6).sheriff, true);
    const timed = ww.rulesFromRoom({ ...o, clock: '90' }, 8);
    assert.equal(timed.speechSeconds, 90);
    assert.equal(timed.nightSeconds, 30);
    for (let n = ww.MIN_PLAYERS; n <= ww.MAX_PLAYERS; n++) {
        const roles = ww.boardRoles(n);
        assert.equal(roles.length, n);
        const wolves = roles.filter(r => r === 'wolf').length;
        assert.ok(wolves >= 2 && wolves <= 4);
        assert.ok(roles.includes('seer') && roles.includes('witch'));
        assert.ok(roles.filter(r => r === 'villager').length >= 2);
    }
    const s = ww.createWerewolfGame(seats(12), rules, ww.seededRng(1));
    assert.equal(ww.turnInfo(s).limitMs, 0);
    assert.deepEqual([...s.players.map(p => p.role)].sort(), [...rules.roles].sort());
});

for (let n = ww.MIN_PLAYERS; n <= ww.MAX_PLAYERS; n++) {
    for (const variant of [{}, { fourth: 'guard', sheriff: 'on', witch: 'first' }, { win: 'all', sheriff: 'off', witch: 'always', clock: '60' }]) {
        test(`狼人殺 ${n} 人 · 電腦對局能打完（${JSON.stringify(variant)}）`, () => {
            for (let seed = 1; seed <= 6; seed++) {
                const rules = ww.rulesFromRoom(variant as Record<string, string>, n);
                const start = ww.createWerewolfGame(seats(n), rules, ww.seededRng(seed * 31 + n));
                const { state, steps } = play(start);
                assert.equal(state.phase, 'ended', `${n} 人第 ${seed} 局沒有結束（${steps} 步）`);
                const result = ww.checkWinner(state);
                assert.ok(result);
                assert.equal(state.winner, result.winner);
                assert.equal(state.log.at(-1)?.type, 'end');
                // 死者都有死因、出局天數
                for (const p of state.players.filter(x => !x.alive)) assert.ok(p.deathCause && p.deathDay >= 1, `${p.seat} 號沒有死因`);
            }
        });
    }
}

test('狼人殺 · 女巫不能自救、首夜可自救、同一晚只能用一瓶', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'villager', 'villager'];
    for (const [mode, allowed] of [['never', false], ['first', true], ['always', true]] as const) {
        let s = toNight(fixed(roles, { witch: mode }));
        for (const w of [1, 2]) s = step(ww.wolfPick(s, id(s, w), id(s, 4)), '刀女巫');
        s = step(ww.seerCheck(s, id(s, 3), id(s, 1)), '查驗');
        assert.equal(ww.witchAct(s, id(s, 4), false, ''), null, '狼人還沒行動完，女巫不能先動');
        s = step(ww.advance(s), '女巫回合');
        assert.equal(s.night.kill, id(s, 4));
        assert.equal(ww.witchCanSave(s, id(s, 4)), allowed, mode);
        assert.equal(ww.witchAct(s, id(s, 4), true, id(s, 1)), null, '不能同時用兩瓶');
        assert.equal(ww.witchAct(s, id(s, 4), false, id(s, 4)), null, '不能毒自己');
        const after = ww.witchAct(s, id(s, 4), true, '');
        assert.equal(!!after, allowed, mode);
    }
});

test('狼人殺 · 同守同救仍會死亡、守衛擋刀、毒藥無視守衛', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'wolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager'];
    const base = toNight(fixed(roles, { sheriff: 'off', fourth: 'guard' }));
    const a = night(base, { kill: id(base, 8), guard: id(base, 8), save: true });
    assert.equal(a.players[7].alive, false, '同守同救');
    const b = night(base, { kill: id(base, 8), guard: id(base, 8) });
    assert.equal(b.players[7].alive, true, '守衛擋刀');
    const c = night(base, { kill: id(base, 8), save: true });
    assert.equal(c.players[7].alive, true, '女巫救');
    const d = night(base, { kill: id(base, 9), guard: id(base, 10), poison: id(base, 10) });
    assert.equal(d.players[8].alive, false);
    assert.equal(d.players[9].alive, false, '毒藥無視守衛');
    assert.equal(d.poison, false);
    // 不能連守
    let e = clearDeaths(b);
    e = talk(e);
    e = vote(e, {});
    assert.equal(e.phase, 'night');
    assert.equal(ww.guardProtect(e, id(e, 7), id(e, 8)), null, '不能連續兩晚守同一人');
    assert.ok(ww.guardProtect(e, id(e, 7), id(e, 7)));
});

test('狼人殺 · 被毒的獵人不能開槍、被刀的獵人可以開槍，第一夜有遺言', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'off' }));
    s = night(s, { kill: id(s, 5) });
    assert.equal(s.phase, 'death');
    assert.deepEqual(s.deaths[0], { id: id(s, 5), words: true, shoot: true, badge: false, wait: true });
    assert.equal(ww.finishDeath(s, id(s, 5), { shoot: id(s, 5) }), null, '不能射自己');
    s = step(ww.finishDeath(s, id(s, 5), { shoot: id(s, 1) }), '開槍');
    assert.equal(s.players[0].alive, false);
    assert.equal(s.players[0].deathCause, 'shot');
    assert.equal(s.players[4].revealed, true);
    // 被帶走的人有遺言
    assert.equal(s.phase, 'death');
    assert.equal(s.deaths[0].id, id(s, 1));
    assert.equal(s.deaths[0].words, true);
    s = clearDeaths(s);
    assert.equal(s.phase, 'speech');

    let p = toNight(fixed(roles, { sheriff: 'off' }));
    p = night(p, { kill: id(p, 6), poison: id(p, 5) });
    const hunterTask = p.deaths.find(t => t.id === id(p, 5));
    assert.equal(hunterTask?.shoot, false, '被毒不能開槍');
    assert.equal(hunterTask?.wait, true, '沒有事要做也要稍等，不暴露身分');
    // 第二夜出局沒有遺言
    p = talk(clearDeaths(p));
    p = vote(p, {});
    p = night(p, { kill: id(p, 3) });
    assert.equal(p.phase, 'death');
    assert.equal(p.deaths[0].words, false);
});

test('狼人殺 · 放逐投票：警長 1.5 票、平票 PK、再平票無人出局、白痴翻牌', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'wolf', 'seer', 'witch', 'hunter', 'idiot', 'villager', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'on' }));
    s = night(s, { kill: '', check: id(s, 1) });
    assert.equal(s.phase, 'sheriff_signup');
    for (const p of s.players) s = step(ww.signup(s, p.id, p.seat === 4 || p.seat === 1), '上警');
    assert.equal(s.phase, 'sheriff_speech');
    s = talk(s);
    assert.equal(s.phase, 'sheriff_vote');
    assert.equal(s.voters.length, 8, '警下的人投票');
    assert.equal(ww.castVote(s, id(s, 1), id(s, 4)), null, '上警的人不能投票');
    s = vote(s, { 2: 1, 3: 1, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4, 10: 1 });
    assert.equal(s.sheriff, id(s, 4));
    s = clearDeaths(s);
    assert.equal(s.phase, 'order');
    assert.equal(ww.orderPreview(s, 1), id(s, 5));
    s = step(ww.chooseOrder(s, id(s, 4), 1), '警長選順序');
    assert.equal(ww.currentSpeaker(s), id(s, 5));
    assert.equal(s.speakers.at(-1), id(s, 4), '警長最後發言');
    s = talk(s);
    assert.equal(s.phase, 'vote');
    // 4 號（警長，1.5 票）+ 5 號投 1 號；2、3 號投 5 號：1 號 2.5 票 > 5 號 2 票
    s = vote(s, { 4: 1, 5: 1, 2: 5, 3: 5 });
    assert.equal(s.players[0].alive, false);
    assert.equal(s.players[0].deathCause, 'vote');
    const ballot = s.log.filter(e => e.type === 'ballot').at(-1)!;
    assert.equal(ballot.ballots.find(b => b.from === id(s, 4))?.weight, 1.5);
    assert.match(ww.logText(s, ballot), /1 號 2\.5 票（4（警）、5）/);
    s = clearDeaths(s);
    assert.equal(s.phase, 'night');
    // 警長被刀：移交警徽
    s = night(s, { kill: id(s, 4) });
    assert.equal(s.deaths[0].badge, true);
    assert.equal(s.deaths[0].words, false, '第二夜沒有遺言');
    assert.equal(ww.finishDeath(s, id(s, 4), { badge: id(s, 4) }), null, '警徽不能給自己');
    s = step(ww.finishDeath(s, id(s, 4), { badge: id(s, 6) }), '移交警徽');
    assert.equal(s.sheriff, id(s, 6));
    assert.equal(s.phase, 'order');
});

test('狼人殺 · 平票進入 PK，PK 的人不能投票，再平票無人出局', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'off' }));
    s = night(s, {});
    s = talk(clearDeaths(s));
    assert.equal(s.phase, 'vote');
    s = vote(s, { 1: 6, 2: 6, 3: 1, 4: 1 });
    assert.equal(s.phase, 'pk_speech');
    assert.deepEqual(s.targets, [id(s, 1), id(s, 6)]);
    s = talk(s);
    assert.equal(s.phase, 'pk_vote');
    assert.ok(!s.voters.includes(id(s, 1)) && !s.voters.includes(id(s, 6)));
    assert.equal(ww.castVote(s, id(s, 3), id(s, 2)), null, 'PK 只能投台上的人');
    s = vote(s, { 2: 6, 3: 1 });
    assert.equal(s.phase, 'night');
    assert.equal(s.log.some(e => e.type === 'noExile' && e.text === 'tie'), true);
    assert.ok(s.players.every(p => p.alive));
});

test('狼人殺 · 白痴被投出翻牌免死、不能再投票，警徽流失', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'wolf', 'seer', 'witch', 'hunter', 'idiot', 'villager', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'on' }));
    s = night(s, {});
    for (const p of s.players) s = step(ww.signup(s, p.id, p.seat === 7), '上警');
    assert.equal(s.sheriff, id(s, 7), '只有一人上警直接當選');
    s = clearDeaths(s);
    s = talk(step(ww.chooseOrder(s, id(s, 7), 1), '順序'));
    s = vote(s, { 1: 7, 2: 7, 3: 7 });
    const idiot = s.players[6];
    assert.equal(idiot.alive, true);
    assert.equal(idiot.revealed, true);
    assert.equal(s.sheriff, '');
    assert.equal(s.phase, 'night');
    assert.equal(ww.canVote(idiot), false);
    s = talk(clearDeaths(night(s, {})));
    assert.ok(!s.voters.includes(idiot.id) && !s.targets.includes(idiot.id));
});

test('狼人殺 · 競選時自爆延到明天，延期後再自爆警徽流失；白天自爆直接天黑', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'wolf', 'wolf', 'seer', 'witch', 'hunter', 'idiot', 'villager', 'villager', 'villager', 'villager'];
    let s = toNight(fixed(roles));
    s = night(s, { kill: id(s, 9) });
    assert.equal(s.phase, 'sheriff_signup');
    assert.equal(s.players[8].alive, true, '死訊在競選之後才公布');
    s = step(ww.explode(s, id(s, 1)), '自爆');
    assert.equal(s.electionDay, 2);
    assert.equal(s.players[8].alive, false, '自爆後公布昨晚死訊');
    assert.equal(s.deaths[0]?.words, true, '第一夜死者有遺言');
    s = clearDeaths(s);
    assert.equal(s.phase, 'night', '自爆後直接天黑');
    assert.equal(s.day, 2);
    s = night(s, { kill: id(s, 10) });
    assert.equal(s.phase, 'sheriff_signup', '第二天競選');
    s = step(ww.explode(s, id(s, 2)), '再自爆');
    assert.equal(s.electionDay, 0);
    assert.equal(s.log.some(e => e.type === 'noSheriff' && e.text === 'explode'), true);
    s = clearDeaths(s);
    assert.equal(s.phase, 'night');
    s = clearDeaths(night(s, {}));
    assert.equal(s.phase, 'speech');
    assert.equal(ww.explode(s, id(s, 9)), null, '平民不能自爆');
    s = step(ww.explode(s, id(s, 3)), '白天自爆');
    s = clearDeaths(s);
    assert.equal(s.phase, 'night');
    assert.equal(s.players[2].deathCause, 'explode');
});

test('狼人殺 · 屠邊：神職全滅狼人獲勝；屠城要殺光好人；狼人全滅好人獲勝', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'off' }));
    s = night(s, { kill: id(s, 3), poison: '' });
    s = talk(clearDeaths(s));
    s = vote(s, { 1: 4, 2: 4, 5: 4 });
    assert.equal(s.phase, 'ended');
    assert.equal(s.winner, 'wolf');
    assert.equal(s.winReason, 'gods');

    let all = toNight(fixed(roles, { sheriff: 'off', win: 'all' }));
    all = night(all, { kill: id(all, 3) });
    all = talk(clearDeaths(all));
    all = vote(all, { 1: 4, 2: 4 });
    assert.notEqual(all.phase, 'ended', '屠城：還有平民');

    let good = toNight(fixed(roles, { sheriff: 'off' }));
    good = night(good, { poison: id(good, 1) });
    good = talk(clearDeaths(good));
    good = vote(good, { 3: 2, 4: 2, 5: 2, 6: 2 });
    assert.equal(good.phase, 'ended');
    assert.equal(good.winner, 'good');
});

test('狼人殺 · 電腦狼人跟著真人隊友刀人，狼人的決定只給狼人看', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager', 'villager'];
    const ids = ['human', 'bot_2', 'bot_3', 'bot_4', 'bot_5', 'bot_6', 'bot_7', 'bot_8', 'bot_9'];
    let s = toNight(fixed(roles, { sheriff: 'off' }, ids));
    s = step(ww.runBotStep(s, 'bot_2'), '電腦狼人先選');
    s = step(ww.wolfPick(s, 'human', 'bot_8'), '真人選');
    assert.equal(s.players[1].wolfPick, 'bot_8');
    assert.equal(s.players[2].wolfPick, 'bot_8');
    assert.equal(ww.wolfConsensus(s), 'bot_8');
    s = step(ww.runBotStep(s, 'bot_4'), '預言家');
    s = step(ww.advance(s), '女巫回合');
    const wolfLog = s.log.find(e => e.type === 'wolfKill')!;
    assert.equal(ww.logVisible(wolfLog, ww.viewerKind(s, 'human')), true);
    assert.equal(ww.logVisible(wolfLog, ww.viewerKind(s, 'bot_7')), false);
    assert.equal(ww.knownRole(s, 'bot_7', s.players[0]), null);
    assert.equal(ww.knownRole(s, 'human', s.players[1]), 'wolf');
    assert.equal(ww.knownRole(s, undefined, s.players[0]), 'wolf', '觀戰者是上帝視角');
});

test('狼人殺 · 角色圖：知道身分才看得到，預言家查殺的人是狼人，金水沒有圖', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'off' }));
    const art = (viewer: string | undefined, seat: number) => ww.portraitRole(s, viewer, s.players[seat - 1]);
    const all = (viewer: string | undefined) => s.players.map(p => ww.portraitRole(s, viewer, p));
    assert.deepEqual(all(id(s, 6)), [null, null, null, null, null, 'villager', null], '平民只看得到自己');
    assert.deepEqual(all(id(s, 1)), ['wolf', 'wolf', null, null, null, null, null], '狼人看得到隊友');
    assert.deepEqual(all(id(s, 3)), [null, null, 'seer', null, null, null, null], '預言家還沒查驗');
    assert.deepEqual(all(undefined), roles, '觀戰者是上帝視角');

    s = step(ww.seerCheck(s, id(s, 3), id(s, 2)), '查驗狼人');
    assert.equal(art(id(s, 3), 2), 'wolf', '查殺的人顯示狼人');
    assert.equal(art(id(s, 3), 1), null, '沒查驗的狼人看不到');
    assert.equal(art(id(s, 6), 2), null, '其他人看不到預言家的查驗');
    const gold = { ...s, checks: [...s.checks, { day: 1, target: id(s, 4), wolf: false }] };
    assert.equal(ww.portraitRole(gold, id(s, 3), gold.players[3]), null, '金水只知道是好人');

    s = { ...s, players: s.players.map(p => (p.seat === 5 ? { ...p, revealed: true } : p)) };
    assert.equal(art(id(s, 6), 5), 'hunter', '公開的身分大家都看得到');
    s = { ...s, players: s.players.map(p => (p.seat === 6 ? { ...p, alive: false } : p)) };
    assert.deepEqual(all(id(s, 6)), roles, '出局後是上帝視角');
});

test('狼人殺 · 逾時與代打：保守選擇，離開後電腦接手', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager'];
    const ids = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7'];
    let s = toNight(fixed(roles, { sheriff: 'off', clock: '60' }, ids));
    assert.equal(ww.turnInfo(s).limitMs, 30_000);
    for (const actor of ww.turnInfo(s).actors) s = step(ww.runTimeoutStep(s, actor), '逾時');
    assert.equal(ww.wolfConsensus(s), '', '狼人逾時空刀');
    s = step(ww.advance(s), '女巫');
    s = step(ww.runTimeoutStep(s, 'h4'), '女巫逾時');
    s = step(ww.advance(s), '天亮');
    assert.equal(s.phase, 'speech');
    assert.equal(ww.turnInfo(s).limitMs, 60_000);
    const speaker = ww.currentSpeaker(s);
    s = step(ww.runBotStep(s, speaker, true), '代打略過發言');
    assert.equal(s.log.at(-2)?.type, 'skip');
    s = step(ww.leaveSeat(s, 'h1'), '離開');
    assert.equal(s.players[0].botControl, true);
    assert.equal(ww.leaveSeat(s, 'h1'), null);
    assert.equal(ww.isAiSeat(s.players[0]), true);
    const { state } = play(s);
    assert.equal(state.phase, 'ended');
});

test('狼人殺 · 宣稱查驗只能在自己發言時，紀錄和聊天依序合併', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'off' }));
    s = clearDeaths(night(s, { check: id(s, 1) }));
    const speaker = ww.currentSpeaker(s);
    const other = s.players.find(p => p.id !== speaker)!.id;
    assert.equal(ww.claimCheck(s, other, id(s, 1), true), null);
    const target = s.players.find(p => p.id !== speaker)!.id;
    s = step(ww.claimCheck(s, speaker, target, true), '宣稱');
    assert.equal(ww.claimCheck(s, speaker, target, true), null, '重複宣稱');
    assert.deepEqual(ww.seerClaimants(s), [speaker]);
    const after = s.logSeq;
    const chat = [
        { id: 'b', from: speaker, channel: 'public' as const, text: '第二句', after, at: 20, day: 1 },
        { id: 'a', from: speaker, channel: 'public' as const, text: '第一句', after, at: 10, day: 1 },
        { id: 'w', from: id(s, 1), channel: 'wolf' as const, text: '狼人頻道', after, at: 5, day: 1 },
    ];
    s = step(ww.endSpeech(s, speaker), '結束');
    const items = ww.timeline(s, chat, id(s, 6));
    const texts = items.map(i => (i.kind === 'chat' ? i.chat.text : i.entry.type));
    const claimAt = texts.indexOf('claim');
    assert.deepEqual(texts.slice(claimAt, claimAt + 4), ['claim', '第一句', '第二句', 'speak']);
    assert.equal(texts.includes('狼人頻道'), false, '平民看不到狼人頻道');
    assert.equal(ww.timeline(s, chat, id(s, 1)).some(i => i.kind === 'chat' && i.chat.channel === 'wolf'), true);
    const normalized = ww.normalizeWerewolfChat(persisted({ x: { from: 'a', channel: 'evil', text: '嗨', after: '3', at: 1 } }));
    assert.equal(normalized[0].channel, 'public');
    assert.equal(normalized[0].after, 3);
});

test('狼人殺 · 發言頻道：遺言用公開頻道，出局後是亡者頻道，狼人晚上有狼人頻道', () => {
    const roles: WwRole[] = ['wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager'];
    let s = toNight(fixed(roles, { sheriff: 'off' }));
    assert.equal(ww.chatChannel(s, id(s, 1)), 'wolf');
    assert.equal(ww.chatChannel(s, id(s, 6)), null, '平民晚上不能說話');
    assert.equal(ww.chatChannel(s, undefined), 'dead', '觀戰者用亡者頻道');
    s = night(s, { kill: id(s, 6) });
    assert.equal(s.phase, 'death');
    assert.equal(s.players[5].alive, false);
    assert.equal(ww.chatChannel(s, id(s, 6)), 'public', '第一夜出局的人發表遺言，大家都聽得到');
    s = step(ww.finishDeath(s, id(s, 6), {}), '結束遺言');
    assert.equal(ww.chatChannel(s, id(s, 6)), 'dead', '遺言結束後只能在亡者頻道說話');
    const speaker = ww.currentSpeaker(s);
    assert.equal(ww.chatChannel(s, speaker), 'public');
    const listener = s.players.find(p => p.alive && p.id !== speaker)!.id;
    assert.equal(ww.chatChannel(s, listener), null, '還沒輪到的人不能說話');
});

test('狼人殺 · 讀回 Firebase 資料後可以接著進行', () => {
    const rules = ww.rulesFromRoom({ sheriff: 'on' }, 12);
    let s = ww.createWerewolfGame(seats(12), rules, ww.seededRng(5));
    for (let i = 0; i < 40; i++) {
        const turn = ww.turnInfo(s);
        s = (turn.actors.length ? ww.runBotStep(s, turn.actors[0]) : ww.advance(s))!;
        const back = ww.normalizeWerewolfState(persisted(s));
        assert.deepEqual(ww.turnInfo(back), ww.turnInfo(s));
        assert.deepEqual(back.players.map(p => [p.role, p.alive, p.vote, p.wolfPick]), s.players.map(p => [p.role, p.alive, p.vote, p.wolfPick]));
        assert.equal(back.phase, s.phase);
    }
});
