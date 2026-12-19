import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Room, UserProfile } from '../src/types';
import {
    changeSettings, enterRoom, findRoom, leaveMember, normalizeRoom, publishGame,
    rematchSeats, returnToWaiting, roomMember,
} from '../src/firebase/roomLifecycle';
import {
    HOST_AWAY_MS, MEMBER_AWAY_MS, ROOM_ABANDONED_MS, playersAwayFor, sweepRoom,
} from '../src/firebase/roomPresence';

function player(id: string): UserProfile {
    return {
        id, name: id, isReady: true, isOnline: true, lastOnline: 0, inChatRoom: false,
        wins: 0, losses: 0, surrenders: 0, runaways: 0, rejections: 0,
    };
}

const host = player('主持');
const guest = player('玩家');
const watcher = player('觀眾');
const waiting: Room = {
    id: 'test', hostId: host.id, gameType: 'chess', status: 'waiting', createdAt: 0,
    players: [host, guest], spectators: [], allowSpectators: true, fillWithBots: false,
    minPlayers: 2, maxPlayers: 2,
};
const playing: Room = { ...waiting, status: 'playing', activeGameId: 'match' };
const live = { isOnline: true, lastOnline: 0 };
const offline = { isOnline: false, lastOnline: 0 };
const both = { [host.id]: live, [guest.id]: live };

test('房間名單處理缺少的陣列、稀疏陣列及物件，入座時不沿用上次的登入和準備狀態', () => {
    const raw = { ...waiting, players: { 0: host, 2: guest }, spectators: undefined } as unknown as Room;
    assert.deepEqual(normalizeRoom(raw), waiting);
    const sparse = [host];
    sparse[2] = guest;
    assert.deepEqual(normalizeRoom({ ...raw, players: sparse }), waiting);
    const joined = roomMember({ ...guest, activeGameId: 'other', sessionId: 'old' });
    assert.deepEqual(joined, { ...guest, isReady: false });
});

test('同時搶最後一席或剛開局時，後到者只能觀戰，並重新檢查密碼與權限', () => {
    const seen = { ...waiting, password: '123', players: [host] };
    const full = enterRoom(seen, guest, '123');
    assert.ok(typeof full !== 'string');
    assert.equal(enterRoom(full, watcher, '321'), '密碼錯誤');
    for (const room of [full, { ...playing, password: '123', players: [host] }]) {
        const result = enterRoom(room, watcher, '123');
        assert.ok(typeof result !== 'string');
        assert.deepEqual(result.players, room.players);
        assert.deepEqual(result.spectators, [roomMember(watcher)]);
        assert.equal(typeof enterRoom({ ...room, allowSpectators: false }, watcher, '123'), 'string');
    }
});

test('觀戰者重連仍在觀戰，不能重置牌桌，離開只移除自己', () => {
    const room = { ...playing, spectators: [watcher] };
    assert.equal(findRoom([room], watcher.id), room);
    assert.equal(returnToWaiting(room, room, watcher.id), undefined);
    assert.deepEqual(leaveMember(room, room, watcher.id), playing);
    const next = { ...room, activeGameId: 'new' };
    assert.deepEqual(leaveMember(next, room, watcher.id), { ...next, spectators: [] });
    assert.equal(leaveMember({ ...playing, players: [host, watcher] }, room, watcher.id), undefined);
});

test('等待室有空位時可從觀戰入座，玩家名單不會重複', () => {
    const room = { ...waiting, players: [host], spectators: [watcher], password: '123' };
    const seated = enterRoom(room, watcher);
    assert.ok(typeof seated !== 'string');
    assert.deepEqual(seated.players, [host, roomMember(watcher)]);
    assert.deepEqual(seated.spectators, []);
    assert.equal(enterRoom(seated, watcher), seated);
    assert.equal(findRoom([room, seated], watcher.id), seated);
});

test('開局前比對房主、名單、設定和準備狀態，同時觀戰不影響開局', () => {
    const launch = (fresh: Room) => publishGame(fresh, waiting, host.id, 'match');
    const watchers = [watcher];
    assert.deepEqual(launch({ ...waiting, spectators: watchers }), { ...playing, spectators: watchers });
    assert.equal(launch({ ...waiting, hostId: guest.id }), undefined);
    assert.equal(launch({ ...waiting, players: [host, { ...guest, isReady: false }] }), undefined);
    assert.equal(launch({ ...waiting, players: [host, watcher] }), undefined);
    assert.equal(launch({ ...waiting, options: { clock: 'rapid' } }), undefined);
    assert.equal(launch({ ...waiting, fillWithBots: true }), undefined);
    assert.equal(launch(playing), undefined);
});

test('梭哈切回自動桌位時恢復人數範圍，只有變更規則才會清除準備狀態', () => {
    const fixed = { ...waiting, gameType: 'show_hand' as const, options: { seats: '2' } };
    const defaults = { minPlayers: 2, maxPlayers: 6 };
    const same = changeSettings(fixed, fixed.options, false, 2, defaults);
    assert.equal(same?.players[1].isReady, true);
    const flexible = changeSettings(fixed, { seats: 'auto' }, false, null, defaults);
    assert.equal(flexible?.minPlayers, 2);
    assert.equal(flexible?.maxPlayers, 6);
    assert.equal(flexible?.players[1].isReady, false);
    assert.equal(changeSettings(fixed, fixed.options, true, 2, defaults)?.players[1].isReady, false);
    const crowded = { ...fixed, players: [host, guest, watcher] };
    assert.equal(changeSettings(crowded, fixed.options, false, 2, defaults), undefined);
});

test('延遲送到的上一局退桌、回房或再戰不會影響下一盤', () => {
    const next = { ...playing, activeGameId: 'next' };
    assert.equal(returnToWaiting(next, playing, host.id), undefined);
    assert.equal(leaveMember(next, playing, host.id), undefined);
    assert.equal(publishGame(next, playing, host.id, 'duplicate'), undefined);
    const reset = returnToWaiting(playing, playing, guest.id);
    assert.deepEqual(reset, { ...waiting, players: [roomMember(host), roomMember(guest)] });
    assert.equal(leaveMember(playing, waiting, host.id), undefined);
});

test('切換房主時保留原局與玩家席位，再戰只以電腦補已離開的位置', () => {
    const users = { ...both, [host.id]: offline };
    assert.equal(sweepRoom(playing, users, HOST_AWAY_MS - 1), undefined);
    const transferred = sweepRoom(playing, users, HOST_AWAY_MS);
    assert.deepEqual(transferred, { ...playing, hostId: guest.id });
    assert.ok(transferred);
    assert.equal(sweepRoom(transferred, both, MEMBER_AWAY_MS), undefined);
    assert.equal(findRoom([transferred], host.id)?.activeGameId, 'match');
    const left = leaveMember(transferred, playing, host.id);
    assert.ok(left);
    const seats = rematchSeats(left, playing.players);
    assert.match(seats[0].id, /^bot_/);
    assert.equal(seats[1].id, guest.id);
});

test('等待、觀戰和對局中的離線寬限期各自生效，不會提早清除新房間', () => {
    const users = { ...both, [watcher.id]: offline };
    const room = { ...playing, spectators: [watcher] };
    assert.equal(sweepRoom(room, users, MEMBER_AWAY_MS - 1), undefined);
    assert.deepEqual(sweepRoom(room, users, MEMBER_AWAY_MS), playing);
    const missing = { [host.id]: offline, [guest.id]: offline };
    assert.equal(sweepRoom(waiting, missing, MEMBER_AWAY_MS), null);
    assert.equal(sweepRoom(playing, missing, ROOM_ABANDONED_MS - 1), undefined);
    assert.equal(sweepRoom(playing, missing, ROOM_ABANDONED_MS), null);
    assert.equal(sweepRoom({ ...waiting, createdAt: ROOM_ABANDONED_MS }, {}, ROOM_ABANDONED_MS + 1), undefined);
    assert.equal(playersAwayFor(playing, { ...missing, [guest.id]: live }, ROOM_ABANDONED_MS), 0);
});
