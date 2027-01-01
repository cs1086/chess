import assert from 'node:assert/strict';
import { after, before, beforeEach, test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { get, goOffline, goOnline, onValue, ref, serverTimestamp, set, update, type Database } from 'firebase/database';
import { clients, holdTransaction, waitFor } from './clients';
import { registerPlayer, resetStats } from '../src/firebase/accounts';
import { watchPlayer } from '../src/firebase/presenceSession';
import { sweepRoom } from '../src/firebase/roomPresence';
import { commitBoardAction, recordBoardResult } from '../src/firebase/board';
import { watchLobby, watchRestricted, type LobbyData } from '../src/firebase/subscriptions';
import { setMatchStatus } from '../src/firebase/setMatchStatus';
import { commitPoolAction } from '../src/firebase/gameSync';
import { createPool } from '../src/games/pool/game';
import {
    changeSettings, cleanRoom, clearGames, createRoom, joinRoom, kickPlayer, leaveRoom, resolveOverflow,
    returnToWaiting, sendMessage, startMatch, toggleReady,
} from '../src/firebase/roomActions';
import { composeRooms, overflow, collections } from '../src/firebase/roomLifecycle';
import { createMatch } from '../src/games/createMatch';
import { GAME_CONFIGS } from '../src/utils/gameConfig';
import { boardModuleFor, BOARD_KIND_OF } from '../src/games/registry';
import { createGomoku, normalizeGomoku } from '../src/games/gomoku/game';
import { claimAbandon, finish, resign } from '../src/games/common/envelope';
import { toFirebaseValue } from '../src/utils/firebaseValue';
import type { GameType, Room } from '../src/types';

const { client, admin, reset, close } = clients('demo-chess-rooms');
const a = client('a'), b = client('b'), c = client('c'), d = client('d'), manager = client('manager');
const missed = () => assert.fail('未完成計分');
const pair = ['甲', '乙'].map(id => ({ id, name: id }));
const initial = () => createGomoku(pair, {}, 500);
const path = (db: Database, key: string) => ref(db, 'v2/' + key);
const read = async (key: string) => admin('v2/' + key);

before(reset);
after(close);
beforeEach(async () => {
    await admin('v2', { reserved: { mouse530: 'manager' } });
    for (const [uid, id, db] of [
        ['a', '甲', a], ['b', '乙', b], ['c', '丙', c], ['d', '丁', d], ['manager', 'mouse530', manager],
    ] as const) {
        await registerPlayer(db, uid, id);
        await set(path(db, 'users/' + id + '/isOnline'), true);
    }
});

async function room(id: string) {
    const [data, members, users] = await Promise.all([read('rooms/' + id), read('members/' + id), read('users')]);
    const result = composeRooms({ [id]: data }, { [id]: members }, users)[0];
    assert.ok(result, '房間應存在');
    return result;
}

async function ready(game: GameType = 'gomoku') {
    const id = await createRoom(a, '甲', game, '', true);
    await joinRoom(b, await room(id), '乙');
    await toggleReady(b, await room(id), '乙');
    return room(id);
}

async function playing() {
    const waiting = await ready();
    await startMatch(a, waiting, initial(), missed);
    return room(waiting.id);
}

async function expire(r: Room, id: string, seconds: number) {
    const at = Date.now() - seconds * 1000;
    await admin('v2/users/' + id, { ...await read('users/' + id), isOnline: false, lastOnline: at });
    await admin('v2/rooms/' + r.id + '/createdAt', at);
}

test('監聽失去當局讀權後取消，重連與離場時不誤報錯誤', async t => {
    const r = await playing();
    const key = r.activeGameId!;
    await joinRoom(c, r, '丙', '', true);
    let events = 0, revoked = '', errors = 0;
    const target = path(c, 'games/' + key);
    const stop = onValue(target, () => events++, error => { revoked = error.message; });
    const guarded = watchRestricted(c, target, '丙', key, () => {}, () => { errors++; });
    t.after(() => { stop(); guarded(); });
    await waitFor(() => events === 1, '未訂閱對局');
    await leaveRoom(c, await room(r.id), '丙', missed);
    await set(path(a, 'games/' + key + '/step'), 1);
    await delay(400);
    console.log('移除成員後的取消回呼', revoked || '尚未撤回，重連再次核對讀權');
    if (!revoked) { goOffline(c); goOnline(c); }
    await waitFor(() => !!revoked, '未收到取消回呼');
    assert.match(revoked, /permission[_ ]denied/i);
    await delay(900);
    assert.equal(errors, 0);
    await joinRoom(c, await room(r.id), '丙', '', true);
    await set(path(a, 'games/' + key + '/step'), 2);
    await delay(100);
    assert.equal(events, 1);
    assert.equal((await get(target)).child('step').val(), 2);
});

test('密碼猜測分兩次寫入、限制頻率、觀戰入座、改設定、請出再加入和聊天', async () => {
    const id = await createRoom(a, '甲', 'gomoku', '123', true);
    const seen = await room(id);
    assert.equal(await joinRoom(b, seen, '乙', '456'), '密碼錯誤');
    assert.match(await joinRoom(b, seen, '乙', '123') ?? '', /稍後/);
    await delay(2050);
    await joinRoom(b, seen, '乙', '123', true);
    const watch = await room(id);
    assert.equal(watch.spectators[0].id, '乙');
    // 切換身分必須取得不同的伺服器時間，等模擬器時鐘往前走。
    await delay(30);
    await joinRoom(b, watch, '乙');
    const full = await room(id);
    assert.ok(full.members.乙.at > watch.members.乙.at);
    await sendMessage(b, full, '乙', '試試看');
    assert.equal((await get(path(a, 'chat/' + id))).size, 1);
    await toggleReady(b, full, '乙');
    const prepared = await room(id);
    assert.equal(prepared.members.乙.ready, '0:');
    await changeSettings(a, prepared, { options: { clock: 'std' } });
    const changed = await room(id);
    assert.equal(changed.rev, 1);
    assert.equal(changed.players.find(p => p.id === '乙')?.isReady, false);
    await assert.rejects(startMatch(a, prepared, initial(), missed));
    await toggleReady(b, changed, '乙');
    assert.equal((await room(id)).members.乙.ready, '1:');
    await kickPlayer(a, changed, '乙');
    const kicked = await room(id);
    assert.ok(kicked.kicked!.乙 > full.members.乙.at);
    await delay(2050);
    await joinRoom(b, kicked, '乙', '123');
    assert.ok((await room(id)).members.乙.at > kicked.kicked!.乙);
});

for (const watch of [true, false]) {
    test('兩人搶最後一位，超額後' + (watch ? '改觀戰' : '離房'), async () => {
        const id = await createRoom(a, '甲', 'gomoku', '', watch);
        // Windows 模擬器約每 15 毫秒才更新時間，讓房主先入座，再讓兩位玩家同時搶位。
        await delay(30);
        const seen = await room(id);
        await Promise.all([joinRoom(b, seen, '乙'), joinRoom(c, seen, '丙')]);
        const full = await room(id);
        assert.equal(full.players.length, 2);
        const [db, me] = overflow(full, '乙') ? [b, '乙'] : [c, '丙'];
        assert.ok(overflow(full, me));
        if (watch) await delay(30);
        const reason = watch ? '房間已滿，已改為觀戰' : '房間已滿';
        assert.equal(await resolveOverflow(db, full, me), reason);
        const result = await room(id);
        assert.equal(result.members[me]?.role, watch ? 'watch' : undefined);
        assert.equal(await joinRoom(d, result, '丁'), reason);
        if (watch) assert.equal(await joinRoom(db, result, me), '房間已滿');
    });

    test('桌子未滿但已開局，入座前後都提示開局' + (watch ? '並改為觀戰' : '且不留成員'), async () => {
        const id = await createRoom(a, '甲', 'gomoku', '', watch, true);
        if (watch) await joinRoom(c, await room(id), '丙', '', true);
        const waiting = await room(id);
        const state = await createMatch(waiting, Date.now());
        assert.notEqual(typeof state, 'string');
        await startMatch(a, waiting, state as object, missed);
        const active = await room(id);
        assert.ok(active.players.length < active.maxPlayers);
        const reason = watch ? '牌局已開始，已改為觀戰' : '牌局已開始';
        assert.equal(await joinRoom(b, active, '乙'), reason);
        assert.equal(await joinRoom(d, waiting, '丁'), reason);
        if (watch) {
            assert.equal(await joinRoom(c, waiting, '丙'), '牌局已開始');
            assert.equal(await joinRoom(c, active, '丙'), '牌局已開始');
            assert.deepEqual(await read('members/' + id + '/丙'), waiting.members.丙);
        }
        // 模擬房主讀完名單到發布牌局之間才入座的人。
        await admin('v2/members/' + id + '/mouse530', { role: 'player', at: waiting.createdAt });
        if (watch) await delay(30);
        assert.equal(await resolveOverflow(manager, await room(id), 'mouse530'), reason);
        const result = await room(id);
        for (const me of ['乙', '丁', 'mouse530']) assert.equal(result.members[me]?.role, watch ? 'watch' : undefined);
    });
}

test('超額處理不能移除已補上空位、已離開或重新排隊的玩家', async () => {
    const r = await ready();
    await delay(30);
    await joinRoom(c, { ...r, players: r.players.slice(0, 1) }, '丙');
    const stale = await room(r.id);
    assert.ok(overflow(stale, '丙'));
    await leaveRoom(b, stale, '乙', missed);
    await assert.rejects(resolveOverflow(c, stale, '丙'), /座位已變更/);
    await joinRoom(c, r, '丙'); // 另一頁仍看到甲乙滿座，不能把已入座的丙改為觀戰。
    assert.deepEqual((await room(r.id)).members.丙, stale.members.丙);
    await leaveRoom(c, await room(r.id), '丙', missed);
    await assert.rejects(resolveOverflow(c, stale, '丙'), /座位已變更/);
    assert.equal(await read('members/' + r.id + '/丙'), null);
    const seen = await room(r.id);
    await joinRoom(b, seen, '乙');
    await delay(30);
    await joinRoom(c, seen, '丙');
    const current = await room(r.id);
    assert.ok(overflow(current, '丙'));
    await assert.rejects(resolveOverflow(c, stale, '丙'), /座位已變更/);
    assert.deepEqual((await room(r.id)).members.丙, current.members.丙);
});

test('超額交易送出前重新入座，伺服器要求重試時保留新座位和入座時間', async t => {
    const r = await ready();
    await delay(30);
    await joinRoom(c, { ...r, players: r.players.slice(0, 1) }, '丙');
    const stale = await room(r.id);
    assert.ok(overflow(stale, '丙'));
    const key = 'members/' + r.id + '/丙';
    let at = 0;
    t.after(onValue(path(c, key), snap => { at = snap.val()?.at; }));
    await waitFor(() => at === stale.members.丙.at, '交易前未讀到原座位');
    const held = holdTransaction(c, 'v2/' + key);
    const outcome = assert.rejects(resolveOverflow(c, stale, '丙'), /座位已變更/);
    const transaction = await held; // 已通過交易前的名單和時間比對。
    const other = client('c');
    await leaveRoom(other, stale, '丙', missed);
    await leaveRoom(b, await room(r.id), '乙', missed);
    await joinRoom(other, await room(r.id), '丙');
    const seated = await room(r.id);
    assert.ok(!overflow(seated, '丙') && seated.members.丙.at > stale.members.丙.at);
    // 讓換成觀戰時的伺服器時間能不同於入座時間，避免規則因同一毫秒而拒絕。
    await delay(30);
    assert.equal(await transaction.send(), 'datastale');
    await outcome;
    await waitFor(() => at === seated.members.丙.at, '舊分頁未收到新座位');
    assert.deepEqual(await read(key), seated.members.丙);
    assert.ok((await room(r.id)).players.some(p => p.id === '丙'));
});

test('同時入座、開局與連按兩次開局，只有一盤可見，晚到者改觀戰', async () => {
    const r = await ready();
    // 讓已入座的甲、乙取得較早的時間，丙只和開局操作競爭。
    await delay(30);
    const seen = { ...r, players: r.players.slice(0, 1) };
    const results = await Promise.allSettled([
        startMatch(a, r, initial(), missed), startMatch(a, r, initial(), missed), joinRoom(c, seen, '丙'),
    ]);
    assert.equal(results.slice(0, 2).filter(s => s.status === 'fulfilled').length, 1);
    assert.equal(results[2].status, 'fulfilled');
    const active = await room(r.id);
    assert.equal(Object.keys(await read('games/' + r.id)).length, 1);
    assert.deepEqual(await read('rooms/' + r.id + '/match/seats'), { 甲: true, 乙: true });
    if (overflow(active, '丙')) {
        await delay(30);
        await resolveOverflow(c, active, '丙');
    }
    assert.equal((await room(r.id)).members.丙.role, 'watch');
});

test('開局時有人離開，拒絕開局不留殘局，成功開局只保留在房名單', async () => {
    const r = await ready();
    const [start, left] = await Promise.allSettled([startMatch(a, r, initial(), missed), leaveRoom(b, r, '乙', missed)]);
    assert.equal(left.status, 'fulfilled');
    const fresh = await room(r.id);
    assert.equal(fresh.players.length, 1);
    assert.equal(fresh.activeGameId, start.status === 'fulfilled' ? start.value : undefined);
    if (start.status === 'rejected') assert.equal(await read('games/' + r.id), null);
    await assert.rejects(startMatch(a, r, initial(), missed));
});

test('訂閱在確認前保留大廳與原房，拒絕的本機事件不進畫面，主動離開不誤報', async t => {
    const seen: Array<string | null> = [];
    const messages: string[] = [];
    let lobby: LobbyData | undefined;
    const feed = watchLobby(b, '乙', next => { lobby = next; seen.push(next.current?.id ?? null); },
        message => messages.push(message), error => assert.fail(error));
    t.after(feed.close);
    const id = await createRoom(a, '甲', 'gomoku', 'abc');
    await waitFor(() => !!lobby?.rooms.length, '未取得大廳');
    await feed.confirm(() => joinRoom(b, lobby!.rooms[0], '乙', 'bad'));
    assert.ok(seen.every(r => r === null));
    await delay(2050);
    await feed.confirm(async () => {
        await joinRoom(b, lobby!.rooms[0], '乙', 'abc');
        assert.equal(lobby!.current, null);
    });
    await waitFor(() => lobby?.current?.id === id, '未進入房間');
    await feed.confirm(async () => {
        await leaveRoom(b, lobby!.current!, '乙', missed);
        assert.equal(lobby!.current?.id, id);
    }, id);
    await waitFor(() => lobby?.current === null, '未回大廳');
    await delay(600);
    assert.deepEqual(messages, []);
});

test('房主的整理排隊時玩家重連，保留原座位、時間和準備狀態，也不發出提示', async t => {
    const r = await ready();
    const messages: string[] = [];
    let lobby: LobbyData | undefined;
    const feed = watchLobby(b, '乙', next => { lobby = next; }, message => messages.push(message), assert.fail);
    t.after(feed.close);
    await waitFor(() => lobby?.current?.id === r.id, '未訂閱原房間');
    await expire(r, '乙', 75);
    const stale = await room(r.id), users = await read('users');
    const target = path(b, 'users/乙');
    goOffline(a);
    const queued = cleanRoom(a, stale, users, Date.now(), '甲');
    try {
        await update(target, { isOnline: true, sessionId: 'new' });
    } finally { goOnline(a); }
    await queued;
    assert.deepEqual((await room(r.id)).members.乙, r.members.乙);
    // 舊連線的斷線登記較晚抵達，離線時間也要從這次重新算起。
    await update(target, { isOnline: false, lastOnline: serverTimestamp() });
    await cleanRoom(a, stale, users, Date.now(), '甲');
    await set(path(b, 'users/乙/isOnline'), true);
    await cleanRoom(a, stale, users, Date.now(), '甲');
    await delay(750);
    assert.deepEqual((await room(r.id)).members.乙, r.members.乙);
    assert.deepEqual(lobby?.current?.members.乙, r.members.乙);
    assert.equal(lobby?.current?.players.find(p => p.id === '乙')?.isReady, true);
    assert.deepEqual(messages, []);
});

for (const [who, db, id] of [
    ['房主', a, '甲'], ['同桌玩家', c, '丙'], ['管理員', manager, 'mouse530'], ['房外玩家', d, '丁'],
] as const) {
    test(who + '整理真正逾時的成員，當事人只收到離線提示', async t => {
        const r = await ready('big_two');
        await joinRoom(c, r, '丙');
        const messages: string[] = [];
        let present = false;
        const feed = watchLobby(b, '乙', next => { present = !!next.current; }, message => messages.push(message), assert.fail);
        t.after(feed.close);
        await waitFor(() => present, '未訂閱原房間');
        await expire(r, '乙', 75);
        const seen = await room(r.id);
        assert.ok(seen.players.some(p => p.id === '丙'));
        await cleanRoom(db, seen, await read('users'), Date.now(), id);
        await waitFor(() => !present, '逾時成員未回大廳');
        assert.equal(await read('members/' + r.id + '/乙'), null);
        assert.equal(await read('rooms/' + r.id + '/kicked/乙'), null);
        assert.deepEqual(messages, ['你離線太久，已被移出房間']);
    });
}

for (const [state, seconds] of [['在線', 0], ['剛離線', 5], ['離線逾時', 75]] as const) {
    test('房主手動請出' + state + '玩家，提示請出並允許重新加入', async t => {
        const r = await ready();
        const messages: string[] = [];
        let present = false;
        const feed = watchLobby(b, '乙', next => { present = !!next.current; }, message => messages.push(message), assert.fail);
        t.after(feed.close);
        await waitFor(() => present, '未訂閱原房間');
        if (seconds) await expire(r, '乙', seconds);
        await delay(30); // 讓模擬器的請出時間晚於入座。
        await kickPlayer(a, r, '乙');
        await waitFor(() => !present, '被請出後未回大廳');
        assert.deepEqual(messages, ['你已被房主請出房間']);
        await set(path(b, 'users/乙/isOnline'), true);
        await feed.confirm(async () => joinRoom(b, await room(r.id), '乙'));
        await waitFor(() => present, '未能重新加入');
        assert.ok((await room(r.id)).members.乙.at > r.members.乙.at);
    });
}

test('交棒前後的房主同時整理，批次中超額玩家已重連，下一輪只清理逾時的玩家和觀戰者', async () => {
    const r = await ready();
    await delay(30);
    await joinRoom(c, { ...r, players: r.players.slice(0, 1) }, '丙');
    await joinRoom(d, r, '丁', '', true);
    for (const id of ['乙', '丙', '丁']) await expire(r, id, 75);
    const stale = await room(r.id), users = await read('users');
    assert.ok(overflow(stale, '丙'));
    assert.equal(stale.members.丁.role, 'watch');
    await set(path(c, 'users/丙/isOnline'), true);
    await cleanRoom(a, stale, users, Date.now(), '甲');
    assert.deepEqual((await room(r.id)).members, stale.members);
    await cleanRoom(a, stale, await read('users'), Date.now(), '甲');
    const kept = await room(r.id);
    assert.deepEqual(kept.members, { 甲: r.members.甲, 丙: stale.members.丙 });
    await set(path(d, 'users/丁/isOnline'), true);
    await joinRoom(d, kept, '丁', '', true);
    await expire(kept, '丁', 75);
    const oldHost = await room(r.id), away = await read('users');
    await set(path(a, 'rooms/' + r.id + '/hostId'), '丙');
    const newHost = await room(r.id);
    await set(path(d, 'users/丁/isOnline'), true);
    await Promise.all([
        cleanRoom(a, oldHost, away, Date.now(), '甲'),
        cleanRoom(c, newHost, away, Date.now(), '丙'),
    ]);
    const handed = await room(r.id);
    assert.equal(handed.hostId, '丙');
    assert.deepEqual(handed.members, newHost.members);
});

test('管理員關閉新分頁後，舊分頁補登，依舊資料不能接手房主或移除座位', async t => {
    const host = 'mouse530', first = client('manager'), second = client('manager');
    const errors: string[] = [];
    const sessions = new Map<Database, string | undefined>();
    function listen(db: Database, name: string) {
        const session = watchPlayer(db, host, name, true, {
            setUser(profile) { sessions.set(db, profile.sessionId); },
            setConnected() {}, setServerOffset() {},
            setLoginError(error) { if (error) errors.push(error); },
            onKicked() { errors.push('被接手'); },
        });
        t.after(() => { session.close(); goOffline(db); });
        return session;
    }
    const old = listen(first, 'first');
    await waitFor(() => sessions.get(first) === 'first', '房主未上線');
    const id = await createRoom(first, host, 'gomoku', '');
    await joinRoom(b, await room(id), '乙');
    await admin('v2/rooms/' + id + '/createdAt', Date.now() - 90000);
    const r = await room(id);
    const recent = listen(second, 'second');
    await waitFor(() => sessions.get(first) === 'second' && sessions.get(second) === 'second', '新分頁未上線');
    recent.close();
    goOffline(second);
    await waitFor(() => sessions.get(first) === 'first', '舊分頁未補登');
    const users = await read('users'), now = Date.now();
    assert.ok(users[host].isOnline && users[host].sessionId === 'first');
    users[host] = { ...users[host], isOnline: false, lastOnline: now - 75000 };
    // 分開試交棒與移除，避免同一筆寫入只有其中一處被拒絕也能通過。
    assert.deepEqual(sweepRoom(r, users, now, '丁'), { ['members/' + id + '/' + host]: null });
    await cleanRoom(d, r, users, now, '丁');
    users[host].lastOnline = now - 25000;
    assert.deepEqual(sweepRoom(r, users, now, '乙'), { ['rooms/' + id + '/hostId']: '乙' });
    await cleanRoom(b, r, users, now, '乙');
    const kept = await room(id);
    assert.equal(kept.hostId, host);
    assert.deepEqual(kept.members, r.members);
    assert.deepEqual(errors, []);
    old.close();
    goOffline(first);
    await waitFor(async () => await read('users/' + host + '/isOnline') === false, '最後一頁關閉後未離線');
});

test('交棒、離線接手、多個瀏覽器整理、只剩觀戰者與最後離房', async () => {
    const r = await ready();
    await leaveRoom(a, r, '甲', missed);
    const handed = await room(r.id);
    assert.equal(handed.hostId, '乙');
    await joinRoom(a, handed, '甲');
    await expire(handed, '乙', 25);
    await cleanRoom(a, await room(r.id), await read('users'), Date.now(), '甲');
    const next = await room(r.id);
    assert.equal(next.hostId, '甲');
    await joinRoom(c, next, '丙', '', true);
    await expire(next, '甲', 70);
    await expire(next, '乙', 70);
    const readyToClean = await room(r.id);
    const users = await read('users');
    await Promise.all([cleanRoom(c, readyToClean, users, Date.now(), '丙'), cleanRoom(d, readyToClean, users, Date.now(), '丁')]);
    const empty = await room(r.id);
    assert.equal(empty.players.length, 0);
    assert.equal(empty.spectators[0].id, '丙');
    await leaveRoom(c, empty, '丙', missed);
    for (const key of collections) assert.equal(await read(key + '/' + r.id), null);
});

for (const watcher of [false, true]) {
    test((watcher ? '觀戰者剛入座' : '新玩家剛加入') + '，訂閱大廳的房主用舊名單離開仍交棒並保留聊天', async t => {
        const id = await createRoom(a, '甲', 'gomoku', '', true);
        if (watcher) await joinRoom(b, await room(id), '乙', '', true);
        let lobby: LobbyData | undefined;
        const feed = watchLobby(a, '甲', next => { lobby = next; }, assert.fail, assert.fail);
        t.after(feed.close);
        await waitFor(() => lobby?.current?.id === id, '未取得房主的名單');
        const seen = lobby!.current!;
        assert.equal(seen.members.乙?.role, watcher ? 'watch' : undefined);
        await sendMessage(a, seen, '甲', '交棒');
        const chat = await read('chat/' + id);
        if (watcher) await delay(30);
        await feed.confirm(async () => {
            await joinRoom(b, seen, '乙');
            const entry = await read('members/' + id + '/乙');
            assert.equal(entry.role, 'player');
            await leaveRoom(a, seen, '甲', missed);
            const handed = await room(id);
            assert.equal(handed.hostId, '乙');
            assert.deepEqual(handed.members, { 乙: entry });
            assert.deepEqual(handed.players.map(p => p.id), ['乙']);
            assert.deepEqual(await read('chat/' + id), chat);
        }, id);
        await waitFor(() => lobby?.current === null, '房主未回大廳');
    });
}

for (const ended of [false, true]) {
    test((ended ? '牌局已結束' : '等待中') + '只剩房主和觀戰者，房主離開清除八個集合', async () => {
        const id = await createRoom(a, '甲', 'gomoku', '123', true);
        const waiting = await room(id);
        await joinRoom(c, waiting, '丙', '123', true);
        await sendMessage(c, waiting, '丙', '觀戰');
        if (ended) {
            await joinRoom(b, waiting, '乙', '123');
            await toggleReady(b, await room(id), '乙');
            const game = await startMatch(a, await room(id), initial(), missed);
            await commitBoardAction(b, '乙', game, id, normalizeGomoku, s => resign(s, 1, 1200));
            await verifyScore(game, 'resign');
            await admin('v2/voice/' + game, { peers: { 甲: { session: 'old' } } });
            await leaveRoom(b, await room(id), '乙', missed);
        }
        const last = await room(id);
        assert.equal(last.status, ended ? 'ended' : 'waiting');
        assert.deepEqual(last.spectators.map(p => p.id), ['丙']);
        await leaveRoom(a, last, '甲', missed);
        for (const key of collections) assert.equal(await read(key + '/' + id), null, key);
    });
}

test('管理員按舊名單清理時已有新玩家，整筆保留，更新後只移除逾時者', async () => {
    const id = await createRoom(a, '甲', 'gomoku', '', true);
    await expire(await room(id), '甲', 75);
    const stale = await room(id);
    const users = await read('users');
    await joinRoom(b, stale, '乙');
    const before = await room(id);
    assert.equal(before.members.乙.role, 'player');
    await cleanRoom(manager, stale, users, Date.now(), 'mouse530');
    const kept = await room(id);
    assert.deepEqual(kept.members, before.members);
    assert.equal(kept.hostId, '甲');
    await cleanRoom(manager, kept, await read('users'), Date.now(), 'mouse530');
    const remaining = await room(id);
    assert.deepEqual(remaining.members, { 乙: before.members.乙 });
    await cleanRoom(b, remaining, await read('users'), Date.now(), '乙');
    assert.equal((await room(id)).hostId, '乙');
});

test('房主與三位觀戰者同時離房，最多再整理一次就清空八個集合', async () => {
    const id = await createRoom(a, '甲', 'gomoku', '', true);
    const waiting = await room(id);
    const watchers = [[b, '乙'], [c, '丙'], [d, '丁']] as const;
    for (const [db, me] of watchers) await joinRoom(db, waiting, me, '', true);
    await admin('v2/rooms/' + id + '/createdAt', Date.now() - 70000);
    await sendMessage(a, waiting, '甲', '離房');
    const seen = await room(id);
    assert.equal(seen.spectators.length, 3);
    await Promise.all([
        ...watchers.map(([db, me]) => leaveRoom(db, seen, me, missed)),
        leaveRoom(a, seen, '甲', missed),
    ]);
    if (await read('rooms/' + id)) {
        await cleanRoom(manager, await room(id), await read('users'), Date.now(), 'mouse530');
    }
    for (const key of collections) assert.equal(await read(key + '/' + id), null, key);
});

test('房主與接手玩家同時離房，旁人整理一次後八個集合都清空', async () => {
    const r = await ready();
    await admin('v2/rooms/' + r.id + '/createdAt', Date.now() - 70000);
    await sendMessage(a, r, '甲', '離房');
    await Promise.all([leaveRoom(a, r, '甲', missed), leaveRoom(b, r, '乙', missed)]);
    if (await read('rooms/' + r.id)) {
        await cleanRoom(c, await room(r.id), await read('users'), Date.now(), '丙');
    }
    for (const key of collections) assert.equal(await read(key + '/' + r.id), null, key);
});

test('接手玩家先離開，房主用原名單離房時重新確認後刪房', async () => {
    const r = await ready();
    await leaveRoom(b, r, '乙', missed);
    await leaveRoom(a, r, '甲', missed);
    for (const key of collections) assert.equal(await read(key + '/' + r.id), null, key);
});

test('全部逾時以逐人路徑和房間一起刪除', async () => {
    const r = await ready();
    await sendMessage(a, r, '甲', '測試');
    for (const id of ['甲', '乙']) await expire(r, id, 75);
    await cleanRoom(d, await room(r.id), await read('users'), Date.now(), '丁');
    for (const key of collections) assert.equal(await read(key + '/' + r.id), null);
});

test('結算、取消、再來一局、舊局延遲寫入、回等待室和新準備標記', async () => {
    const r = await playing();
    const first = r.activeGameId!;
    await setMatchStatus(b, r.id, first, 'ended');
    assert.equal((await room(r.id)).status, 'ended');
    await setMatchStatus(b, r.id, first, 'playing');
    assert.equal((await room(r.id)).status, 'playing');
    await admin('v2/voice/' + first, { peers: { 甲: { session: 'old' } } });
    const next = await startMatch(a, r, initial(), missed);
    assert.equal(await read('games/' + first), null);
    assert.equal(await read('voice/' + first), null);
    await setMatchStatus(b, r.id, first, 'ended');
    assert.equal((await room(r.id)).status, 'playing');
    await setMatchStatus(b, r.id, next, 'ended');
    await setMatchStatus(a, r.id, first, 'playing');
    assert.equal((await room(r.id)).status, 'ended');
    await returnToWaiting(b, r, '乙', missed);
    assert.equal((await room(r.id)).activeGameId, next);
    assert.equal((await room(r.id)).status, 'ended');
    await returnToWaiting(b, await room(r.id), '乙', missed);
    const reset = await room(r.id);
    assert.equal(reset.closed, next.split('/')[1]);
    assert.equal(reset.players.find(p => p.id === '乙')?.isReady, false);
    await toggleReady(b, reset, '乙');
    assert.equal((await room(r.id)).members.乙.ready, '0:' + reset.closed);
});

async function verifyScore(gameId: string, reason: string) {
    const last = { room: gameId.split('/')[0], game: gameId.split('/')[1] };
    assert.deepEqual(await read('results/' + gameId), { winner: '甲', loser: '乙', reason });
    const winner = await read('users/甲'), loser = await read('users/乙');
    assert.deepEqual(winner.last, last);
    assert.deepEqual(loser.last, last);
    assert.equal(winner.wins, 1);
    assert.equal(loser.losses, 1);
    assert.equal(loser.surrenders, Number(reason === 'resign'));
    assert.equal(loser.runaways, Number(reason === 'abandon'));
}

async function writeDuringRepair(t: TestContext, resetting = false) {
    const game = (await playing()).activeGameId!;
    const ended = finish(initial(), 0, 'five', 1000);
    await set(path(b, 'games/' + game), toFirebaseValue(ended));
    const uid = resetting ? 'manager' : 'a', id = resetting ? 'mouse530' : '甲';
    const db = client(uid), key = 'users/' + id;
    if (resetting) {
        await recordBoardResult(b, game, '乙', ended);
        await verifyScore(game, 'five');
        await admin('v2/' + key + '/wins', 3);
    }
    let connected = false;
    const errors: string[] = [];
    const session = watchPlayer(db, id, 'stats', resetting, {
        setUser() {}, setServerOffset() {},
        setConnected(value) { connected = value; },
        setLoginError(error) { if (error) errors.push(error); },
        onKicked() { errors.push('被接手'); },
    });
    t.after(async () => {
        session.close();
        goOffline(db);
        await waitFor(async () => await read(key + '/isOnline') === false, '收尾時仍在線上');
        assert.deepEqual(errors, []);
    });
    await waitFor(() => connected, '尚未上線');
    const users = await read('users');
    const held = holdTransaction(db, 'v2/' + key);
    await admin('v2/' + key + '/isOnline', false);
    const repair = await held;
    const write = resetting ? resetStats(db, Object.keys(users)) : recordBoardResult(db, game, id, ended);
    // 同一條連線再讀一個未訂閱的路徑，讓計分先讀完 last，走到寫入前的等待。
    assert.equal((await get(path(db, 'accounts/' + uid))).val(), id);
    const restored = (message: string) => waitFor(async () =>
        connected && await read(key + '/isOnline') === true, message);
    return { db, key, users, id, game, ended, repair, write, restored };
}

for (const resetting of [false, true]) {
    const action = resetting ? '重置戰績' : '計分';
    test('補登送出中同一條連線' + action + '，另一筆離線抵達後仍能補登', { timeout: 20000 }, async t => {
        const { key, users, id, game, repair, write, restored } = await writeDuringRepair(t, resetting);
        // 改變離線時間，讓原交易重試時中止，接著要按新的離線紀錄再次補登。
        await admin('v2/' + key + '/lastOnline', users[id].lastOnline + 1);
        const status = await repair.send();
        await restored(action + '後沒有恢復在線');
        assert.equal(status, 'datastale');
        await write;
        await admin('v2/' + key + '/isOnline', false);
        await restored(action + '後再次離線，沒有恢復在線');
        assert.equal(await read(key + '/sessionId'), 'stats');
        if (resetting) {
            const after = await read('users');
            for (const player of Object.keys(users)) {
                for (const field of ['wins', 'losses', 'surrenders', 'runaways', 'rejections']) {
                    assert.equal(after[player][field], 0);
                }
                assert.deepEqual(after[player].last, users[player].last);
            }
        } else await verifyScore(game, 'five');
    });
}

test('等候第二筆補登期間對方先計分，原請求完成且雙方只記一次', { timeout: 20000 }, async t => {
    const { db, key, users, id, game, ended, repair, write, restored } = await writeDuringRepair(t);
    await admin('v2/' + key + '/lastOnline', users[id].lastOnline + 1);
    const held = holdTransaction(db, 'v2/' + key);
    assert.equal(await repair.send(), 'datastale');
    const next = await held;
    await get(path(db, 'accounts/a'));
    assert.equal(await read('results/' + game), null, '只等了第一筆補登就計分');
    await recordBoardResult(b, game, '乙', ended);
    await next.send();
    await write;
    await restored('對方計分後沒有恢復在線');
    await verifyScore(game, 'five');
});

for (const disconnect of [false, true]) {
    test('補登交易' + (disconnect ? '因斷線取消' : '被拒絕') + '後仍會送出等候中的計分', { timeout: 20000 }, async t => {
        const { db, game, repair, write, restored } = await writeDuringRepair(t);
        if (disconnect) {
            assert.deepEqual(repair.disconnect(), ['disconnect']);
            goOnline(db);
        } else repair.reject();
        await write;
        await restored('補登失敗後沒有恢復在線');
        await verifyScore(game, 'five');
    });
}

for (const game of Object.keys(BOARD_KIND_OF) as GameType[]) {
    test(game + ' 認輸離開，戰績和結果各一次', async () => {
        const r = await ready(game);
        const board = boardModuleFor(game)!;
        const id = await startMatch(a, r, board.create(pair, r.options ?? {}, 500), missed);
        const ended = await commitBoardAction(b, '乙', id, r.id, board.normalize, s => resign(s, 1, 1200));
        assert.equal(ended?.status, 'ended');
        await leaveRoom(b, await room(r.id), '乙', missed);
        await recordBoardResult(a, id, '甲', ended!);
        await verifyScore(id, 'resign');
    });
}

test('終局尚未計分時雙方同時回等待室，兩人都成功且只計一次', async () => {
    const r = await playing();
    const id = r.activeGameId!;
    await set(path(b, 'games/' + id), toFirebaseValue(finish(initial(), 0, 'five', 1000)));
    await Promise.all([returnToWaiting(a, r, '甲', missed), returnToWaiting(b, r, '乙', missed)]);
    const current = await room(r.id);
    assert.equal(current.status, 'waiting');
    assert.equal(current.closed, id.split('/')[1]);
    assert.equal(await read('games/' + id), null);
    await verifyScore(id, 'five');
});

for (const action of ['回等待室', '再來一局', '雙方同時送出', '結束的人斷線']) {
    test('終局尚未記分，' + action + '仍只記一次', async () => {
        const r = await playing();
        const id = r.activeGameId!;
        const ended = finish(initial(), 0, 'five', 1000);
        await set(path(b, 'games/' + id), toFirebaseValue(ended));
        if (action === '回等待室') {
            await returnToWaiting(a, r, '甲', missed);
            assert.equal((await room(r.id)).status, 'waiting');
        } else if (action === '再來一局') {
            const next = await startMatch(a, r, initial(), missed);
            assert.equal((await room(r.id)).activeGameId, next);
        } else if (action === '雙方同時送出') {
            await Promise.all([recordBoardResult(a, id, '甲', ended), recordBoardResult(b, id, '乙', ended)]);
        } else {
            goOffline(b);
            try { await recordBoardResult(a, id, '甲', ended); }
            finally { goOnline(b); }
        }
        await verifyScore(id, 'five');
    });
}

test('對手離房或離線超過十分鐘被整理，留下的人仍可判勝並計分', async () => {
    const r = await playing();
    await expire(r, '乙', 610);
    await cleanRoom(c, await room(r.id), await read('users'), Date.now(), '丙');
    assert.equal(await read('members/' + r.id + '/乙'), null);
    const ended = await commitBoardAction(a, '甲', r.activeGameId!, r.id, normalizeGomoku, s => claimAbandon(s, 0, 1100));
    assert.equal(ended?.end?.reason, 'abandon');
    await verifyScore(r.activeGameId!, 'abandon');
});

test('計分無法完成時提示一次並允許回等待室', async () => {
    const r = await playing();
    await admin('v2/games/' + r.activeGameId, toFirebaseValue(finish(initial(), 0, 'five', 1000)));
    await admin('v2/users/乙', null);
    let warnings = 0;
    await returnToWaiting(a, r, '甲', () => { warnings++; });
    assert.equal(warnings, 1);
    assert.equal((await room(r.id)).status, 'waiting');
});

test('管理員歸零五項戰績保留 last，清掉八個遊戲集合保留帳號', async () => {
    const r = await playing();
    await commitBoardAction(b, '乙', r.activeGameId!, r.id, normalizeGomoku, s => resign(s, 1, 1200));
    await verifyScore(r.activeGameId!, 'resign');
    await resetStats(manager, Object.keys(await read('users')));
    for (const id of ['甲', '乙']) {
        const user = await read('users/' + id);
        for (const key of ['wins', 'losses', 'runaways', 'surrenders', 'rejections']) assert.equal(user[key], 0);
        assert.equal(user.last.room, r.id);
        assert.equal(user.isOnline, true);
    }
    await clearGames(manager);
    for (const key of collections) assert.equal(await read(key), null);
    assert.equal(await read('accounts/a'), '甲');
});

test('十二種遊戲依開桌設定補電腦，牌局和真人座位一起建立，回房後清空', async () => {
    for (const type of Object.keys(GAME_CONFIGS) as GameType[]) {
        const id = await createRoom(a, '甲', type, '', true, true);
        const waiting = await room(id);
        const state = await createMatch(waiting, Date.now());
        assert.notEqual(typeof state, 'string', type);
        const game = await startMatch(a, waiting, state as object, missed);
        assert.ok((await get(path(a, 'games/' + game))).exists(), type);
        assert.deepEqual(await read('rooms/' + id + '/match/seats'), { 甲: true });
        await returnToWaiting(a, await room(id), '甲', missed);
        await leaveRoom(a, await room(id), '甲', missed);
        assert.equal(await read('games/' + game), null);
    }
});

test('梭哈固定席位改回彈性桌恢復上下限和準備狀態', async () => {
    const id = await createRoom(a, '甲', 'show_hand', '', false, false, { seats: '2' });
    await joinRoom(b, await room(id), '乙');
    await toggleReady(b, await room(id), '乙');
    const fixed = await room(id);
    assert.equal(fixed.maxPlayers, 2);
    await changeSettings(a, fixed, { options: { seats: 'auto' } });
    const flexible = await room(id);
    assert.equal(flexible.maxPlayers, 6);
    assert.equal(flexible.minPlayers, 2);
    assert.equal(flexible.players.find(p => p.id === '乙')?.isReady, false);
});

test('名單暫時消失後恢復，不先回到大廳。稍後收到請出紀錄時只提示一次', async t => {
    const r = await ready();
    const messages: string[] = [];
    const states: Array<string | null> = [];
    const feed = watchLobby(b, '乙', state => states.push(state.current?.id ?? null),
        message => messages.push(message), error => assert.fail(error));
    t.after(feed.close);
    await waitFor(() => states[0] === r.id, '未接回房間');
    const key = 'v2/members/' + r.id + '/乙';
    await admin(key, null);
    await delay(120);
    await admin(key, r.members.乙);
    await delay(750);
    assert.deepEqual(messages, []);
    assert.ok(states.every(id => id === r.id));
    await admin(key, null);
    await delay(200);
    await admin('v2/rooms/' + r.id + '/kicked/乙', Date.now());
    await waitFor(() => states.at(-1) === null, '未回大廳');
    assert.deepEqual(messages, ['你已被房主請出房間']);
});

test('對手主動離房後，原座位仍可供留下的玩家提交離線勝負', async () => {
    const r = await playing();
    await leaveRoom(b, r, '乙', missed);
    assert.ok(!(await room(r.id)).members.乙);
    const state = await commitBoardAction(a, '甲', r.activeGameId!, r.id, normalizeGomoku, s => claimAbandon(s, 0, 1400));
    assert.equal(state?.status, 'ended');
    await verifyScore(r.activeGameId!, 'abandon');
});

test('撞球只能對已離房的真人申請離房勝，對方回到大廳仍可判勝', async () => {
    const waiting = await ready('pool');
    const game = await startMatch(a, waiting, createPool(pair, 1), missed);
    const claim = {
        type: 'claim' as const, opponentId: '乙', shot: 0, since: Infinity, away: Infinity, isCurrent: () => true,
    };
    assert.equal(await commitPoolAction(a, game, '甲', claim, 0), false);
    const active = await room(waiting.id);
    assert.equal(active.status, 'playing');
    await expire(active, '乙', 610);
    assert.equal(await commitPoolAction(a, game, '甲', claim, 0), false);
    await cleanRoom(c, await room(active.id), await read('users'), Date.now(), '丙');
    assert.equal(await read('members/' + active.id + '/乙'), null);
    await set(path(b, 'users/乙/isOnline'), true);
    assert.equal(await read('users/乙/isOnline'), true);
    assert.equal(await commitPoolAction(a, game, '甲', claim, 0), true);
    const result = await read('games/' + game);
    assert.equal(result.status, 'ended');
    assert.equal(result.winner, 0);
    assert.equal(result.message, '乙 已離開，甲 獲勝');
    assert.equal((await room(active.id)).status, 'ended');
});

test('撞球暫時離線判勝須符合目前的離線時間和桿數', async () => {
    const waiting = await ready('pool');
    const game = await startMatch(a, waiting, createPool(pair), missed);
    await expire(waiting, '乙', 65);
    const since = await read('users/乙/lastOnline');
    const claim = {
        type: 'claim' as const, opponentId: '乙', shot: 0, since, away: 65000, isCurrent: () => true,
    };
    assert.equal(await commitPoolAction(a, game, '甲', { ...claim, since: since - 1 }, 0), false);
    assert.equal(await commitPoolAction(a, game, '甲', { ...claim, shot: 1 }, 0), false);
    assert.equal(await commitPoolAction(a, game, '甲', { ...claim, isCurrent: () => false }, 0), false);
    assert.equal(await commitPoolAction(a, game, '甲', claim, 0), true);
    assert.equal((await room(waiting.id)).status, 'ended');
    assert.match(await read('games/' + game + '/message'), /離線超過一分鐘/);
});
