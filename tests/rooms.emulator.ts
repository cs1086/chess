import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { get, goOffline, goOnline, onValue, ref, set, type Database } from 'firebase/database';
import { clients, waitFor } from './clients';
import { registerPlayer, resetStats } from '../src/firebase/accounts';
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
        assert.match(await resolveOverflow(db, full, me), /房間已滿/);
        const result = await room(id);
        assert.equal(result.members[me]?.role, watch ? 'watch' : undefined);
    });
}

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
