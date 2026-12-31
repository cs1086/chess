import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    composeRooms, findRoom, leavePatch, overflow, readyMark, rematchSeats, removalNotice, type RoomData,
} from '../src/firebase/roomLifecycle';
import {
    HOST_AWAY_MS, MEMBER_AWAY_MS, ROOM_ABANDONED_MS, TAKEOVER_STEP, playersAwayFor, sweepRoom,
} from '../src/firebase/roomPresence';
import {
    embeddedBrowser, externalLink, getKickedPlayer, loginProblem, readStorage, setKickedPlayer, writeStorage,
} from '../src/firebase/browser';
import { zeroStats } from '../src/firebase/accounts';
import { alreadyScored, scorePatch } from '../src/games/common/stats';
import { createGomoku } from '../src/games/gomoku/game';
import { finish } from '../src/games/common/envelope';
import { increment } from 'firebase/database';

const waiting: RoomData = {
    hostId: 'A', gameType: 'gomoku', allowSpectators: true, fillWithBots: false, rev: 0,
    maxPlayers: 2, minPlayers: 2, createdAt: 0, locked: true,
};
const match = { gameId: 'g', seats: { A: true, C: true } } as const;
const playing = { ...waiting, match };
const live = { ...zeroStats, isOnline: true, lastOnline: 0 };
const offline = { ...live, isOnline: false };
const users = { A: live, B: { ...live, wins: 3 }, C: live, D: live };
const player = (at: number) => ({ role: 'player' as const, at, ready: '0:' });
const members = { C: player(2), A: player(1), B: player(2), D: { role: 'watch' as const, at: 0 } };
const room = (data: RoomData = waiting) => composeRooms({ r: data }, { r: members }, users)[0];

test('登入環境與提示，LINE 連結保留其他參數和片段', () => {
    for (const agent of ['Line/15', 'Mobile Line/14.0']) assert.equal(embeddedBrowser(agent), 'line');
    for (const agent of ['FBAN/FBIOS', 'FB_IAB/MESSENGER', 'Instagram', 'MicroMessenger', 'Android 13; wv)',
        'Android Version/4.0 Chrome/100', 'Messenger']) assert.equal(embeddedBrowser(agent), 'embedded');
    for (const agent of ['Android Chrome/125', 'iOS Safari', 'Firefox/121']) assert.equal(embeddedBrowser(agent), null);
    assert.equal(externalLink('https://example.org/chess/?x=1#play'), 'https://example.org/chess/?x=1&openExternalBrowser=1#play');
    for (const code of ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']) {
        assert.equal(loginProblem({ code }), '');
    }
    assert.match(loginProblem({ code: 'auth/popup-blocked' }), /彈出/);
    assert.match(loginProblem({ code: 'auth/network-request-failed' }), /網路/);
    const message = '瀏覽器無法儲存登入資料，空間可能已滿或被封鎖。請調整設定後再試，或改用其他瀏覽器。';
    assert.equal(loginProblem({ code: 'auth/web-storage-unsupported' }), message);
    assert.equal(loginProblem(new DOMException('Storage full', 'QuotaExceededError')), message);
    assert.match(loginProblem({}), /稍後/);
});

test('網站儲存被封鎖或操作失敗時，讀取回傳空值，寫入和刪除不會中斷操作', t => {
    const fail = () => { throw new DOMException('Storage disabled', 'SecurityError'); };
    for (const name of ['localStorage', 'sessionStorage'] as const) {
        const original = Object.getOwnPropertyDescriptor(globalThis, name);
        t.after(() => {
            if (original) Object.defineProperty(globalThis, name, original);
            else Reflect.deleteProperty(globalThis, name);
        });
        for (const descriptor of [{ get: fail }, { value: { getItem: fail, setItem: fail, removeItem: fail } }]) {
            Object.defineProperty(globalThis, name, { configurable: true, ...descriptor });
            writeStorage(name, 'test', 'on');
            assert.equal(readStorage(name, 'test'), null);
            writeStorage(name, 'test', null);
        }
    }
    setKickedPlayer('A');
    assert.equal(getKickedPlayer(), null);
    setKickedPlayer(null);
});

test('分頁儲存寫滿後仍能讀取及清除接手標記，無法保存新標記時不丟錯', t => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    t.after(() => {
        if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
        else Reflect.deleteProperty(globalThis, 'sessionStorage');
    });
    const data = new Map<string, string>();
    let full = false;
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
        getItem: (key: string) => data.get(key) ?? null,
        setItem(key: string, value: string) {
            if (full) throw new DOMException('Storage full', 'QuotaExceededError');
            data.set(key, value);
        },
        removeItem: (key: string) => data.delete(key),
    } });
    setKickedPlayer('A');
    full = true;
    assert.equal(getKickedPlayer(), 'A');
    setKickedPlayer(null);
    assert.equal(getKickedPlayer(), null);
    setKickedPlayer('B');
    assert.equal(getKickedPlayer(), null);
});

test('依時間再依 ID 排位，最新戰績、等待室與對局超額、觀戰和缺少名單', () => {
    const r = room();
    assert.equal(r.name, 'A 的房間');
    assert.equal(r.status, 'waiting');
    assert.deepEqual(r.players.map(p => p.id), ['A', 'B']);
    assert.equal(r.players[1].wins, 3);
    assert.equal(overflow(r, 'C'), true);
    assert.equal(findRoom([r], 'C'), null);
    assert.equal(findRoom([r], 'D'), r);
    const active = room(playing);
    assert.equal(active.activeGameId, 'r/g');
    assert.equal(active.status, 'playing');
    assert.deepEqual(active.players.map(p => p.id), ['A', 'C']);
    assert.equal(overflow(active, 'B'), true);
    assert.equal(room({ ...playing, match: { ...match, ended: 'g' } }).status, 'ended');
    assert.equal(composeRooms({ r: playing }, {}, {})[0].players.length, 0);
    const [left] = composeRooms({ r: playing }, { r: { C: player(2) } }, {});
    assert.deepEqual(left.players.map(p => p.id), ['C']);
    assert.match(rematchSeats(left, active.players)[0].id, /^bot_/);
});

test('改設定或回等待室後舊準備標記失效。舊的請出時間不影響再加入', () => {
    assert.equal(readyMark(room()), '0:');
    assert.equal(room().players[1].isReady, true);
    for (const next of [{ ...waiting, rev: 1 }, { ...waiting, closed: 'g' }, playing]) {
        assert.equal(room(next).players[1].isReady, false);
    }
    assert.equal(readyMark({ rev: 3, closed: 'g' }), '3:g');
    assert.equal(removalNotice(room(), undefined, 'B'), '房間已經關閉');
    assert.match(removalNotice(room(), room({ ...waiting, kicked: { B: 2 } }), 'B'), /離線太久/);
    assert.match(removalNotice(room(), room({ ...waiting, kicked: { B: 3 } }), 'B'), /請出/);
});

test('房主離開交棒，觀戰者只移除自己，最後一人同時刪房', () => {
    assert.deepEqual(leavePatch(room(), 'A'), { 'rooms/r/hostId': 'B', 'members/r/A': null });
    assert.deepEqual(leavePatch(room(playing), 'D'), { 'members/r/D': null });
    const [last] = composeRooms({ r: waiting }, { r: { D: members.D } }, users);
    const patch = leavePatch(last, 'D');
    assert.equal(Object.keys(patch).length, 8);
    assert.equal(patch['members/r/D'], null);
    assert.equal(patch['rooms/r'], null);
});

test('房主關房逐一移除自己、觀戰者與開局後沒有座位的玩家', () => {
    const present = { A: members.A, D: members.D };
    const [lobby] = composeRooms({ r: waiting }, { r: present }, users);
    const [active] = composeRooms({ r: playing }, { r: { ...present, B: members.B } }, users);
    const patch = {
        'rooms/r': null, 'members/r/A': null, 'members/r/D': null, 'games/r': null,
        'chat/r': null, 'secrets/r': null, 'knocks/r': null, 'voice/r': null, 'results/r': null,
    };
    assert.deepEqual(leavePatch(lobby, 'A'), patch);
    assert.deepEqual(leavePatch(active, 'A'), { ...patch, 'members/r/B': null });
});

test('離線接手只能填自己，依順位延後。新房與尚在線的玩家不能提早清理', () => {
    const r = room({ ...waiting, maxPlayers: 3 });
    const away = { ...users, A: offline };
    assert.equal(sweepRoom(r, away, HOST_AWAY_MS, 'B'), undefined);
    assert.deepEqual(sweepRoom(r, away, HOST_AWAY_MS + 2000, 'B'), { 'rooms/r/hostId': 'B' });
    assert.equal(sweepRoom(r, away, HOST_AWAY_MS + 2000, 'C'), undefined);
    assert.deepEqual(sweepRoom(r, away, HOST_AWAY_MS + TAKEOVER_STEP + 2000, 'C'), { 'rooms/r/hostId': 'C' });
    assert.equal(sweepRoom(r, away, HOST_AWAY_MS + 9000, 'D'), undefined);
    const absent = room({ ...waiting, hostId: 'missing' });
    assert.equal(sweepRoom(absent, users, 12000, 'B', 10000), undefined);
    assert.deepEqual(sweepRoom(absent, users, 15000, 'B', 10000), { 'rooms/r/hostId': 'B' });
    assert.equal(sweepRoom({ ...r, createdAt: 99999 }, {}, 100000, 'D'), undefined);
    assert.equal(playersAwayFor(r, away, 999999), 0);
});

test('重連時自己仍顯示逾時，整理不能代替本人離房或房主關房', () => {
    const [r] = composeRooms({ r: waiting }, { r: { A: members.A, D: members.D } }, users);
    const now = MEMBER_AWAY_MS + 2000;
    assert.equal(sweepRoom(r, { A: live, D: offline }, now, 'D'), undefined);
    assert.equal(sweepRoom(r, { A: offline, D: offline }, now, 'A'), undefined);
    assert.deepEqual(sweepRoom(r, { A: live, D: offline }, now, 'A'), { 'members/r/D': null });
});

test('空名單等待房間建立滿一分鐘和時鐘餘裕，避免清掉剛建立的房間', () => {
    const createdAt = 123456;
    const [empty] = composeRooms({ r: { ...waiting, createdAt } }, {}, users);
    const limit = createdAt + MEMBER_AWAY_MS + 1500;
    assert.equal(sweepRoom(empty, users, createdAt, '外'), undefined);
    assert.equal(sweepRoom(empty, users, limit - 1, '外'), undefined);
    const patch = sweepRoom(empty, users, limit, '外');
    assert.ok(patch);
    assert.equal(patch['rooms/r'], null);
    assert.equal(Object.keys(patch).length, 7);
});

test('逐人清除等待室與觀戰名單，對局中十分鐘才清，全部逾時才一併刪房', () => {
    const away = { A: live, B: offline, C: offline, D: offline };
    assert.equal(sweepRoom(room(), away, MEMBER_AWAY_MS, 'A'), undefined);
    assert.deepEqual(sweepRoom(room(), away, MEMBER_AWAY_MS + 2000, 'A'),
        { 'members/r/B': null, 'members/r/C': null, 'members/r/D': null });
    assert.deepEqual(sweepRoom(room(playing), away, ROOM_ABANDONED_MS, 'A'), { 'members/r/D': null });
    const patch = sweepRoom(room(playing), {}, ROOM_ABANDONED_MS + 2000, '外');
    assert.ok(patch);
    assert.equal(patch['rooms/r'], null);
    assert.equal(patch['members/r'], undefined);
    assert.equal(Object.keys(patch).length, 11);
});

test('真人勝負、認輸與離線計分同時包含雙方最後一盤，和棋與電腦不計分', () => {
    const start = createGomoku(room().players, {}, 0);
    assert.equal(scorePatch('r/g', start), undefined);
    assert.equal(scorePatch('r/g', finish(start, null, 'agreed', 1)), undefined);
    assert.equal(scorePatch('r/g', finish(createGomoku([{ id: 'bot_1', name: '電腦' }, { id: 'A', name: 'A' }], {}, 0), 0, 'five', 1)), undefined);
    const last = { room: 'r', game: 'g' };
    for (const reason of ['resign', 'abandon', 'five'] as const) {
        assert.deepEqual(scorePatch('r/g', finish(start, 1, reason, 1)), {
            'results/r/g': { winner: 'B', loser: 'A', reason },
            'users/B/wins': increment(1), 'users/A/losses': increment(1),
            'users/B/last': last, 'users/A/last': last,
            ...(reason === 'resign' ? { 'users/A/surrenders': increment(1) } : {}),
            ...(reason === 'abandon' ? { 'users/A/runaways': increment(1) } : {}),
        });
    }
    assert.ok(alreadyScored(last, 'r/g'));
    assert.ok(!alreadyScored(last, 's/g'));
});
