/**
 * 啟動 Firebase Realtime Database Emulator 後，使用 Node 22.18+ 執行
 * node --test tests/presence.emulator.ts
 * 預設連至 127.0.0.1:19037，可用 CHESS_EMULATOR_PORT 更改本機連接埠。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import {
    connectDatabaseEmulator, getDatabase, goOffline, goOnline, onValue, ref, remove, runTransaction, set,
} from 'firebase/database';
import { watchPlayer } from '../src/firebase/presenceSession.ts';
import { enterRoom, leaveMember, normalizeRoom, publishGame } from '../src/firebase/roomLifecycle.ts';
import type { Room, UserProfile } from '../src/types';

const projectId = 'demo-chess-presence';
const port = Number(process.env.CHESS_EMULATOR_PORT ?? process.env.VITE_DB_EMULATOR_PORT ?? 19037);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);

function client(name: string) {
    const app = initializeApp({ projectId, databaseURL: `https://${projectId}.firebaseio.com` }, name);
    const db = getDatabase(app);
    connectDatabaseEmulator(db, '127.0.0.1', port);
    return { db, app };
}

async function waitFor(read: () => boolean, message: string) {
    const end = Date.now() + 6000;
    while (!read()) {
        if (Date.now() > end) throw new Error(message);
        await new Promise(resolve => setTimeout(resolve, 20));
    }
}

test('本機資料庫登入、斷線、自動重連、接手帳號及登出', { timeout: 30000 }, async t => {
    const first = client('first');
    const second = client('second');
    const third = client('third');
    const observer = client('observer');
    const id = `test${Date.now()}`;
    const target = ref(observer.db, `users/${id}`);
    const server: { player?: UserProfile } = {};
    const unsubscribe = onValue(target, snap => { server.player = snap.val(); });
    let errors: string | null = null;
    const kicked = new Set<string>();
    const listen = ({ db, app }: ReturnType<typeof client>) => {
        const state: { profile?: UserProfile; connected?: boolean } = {};
        const sub = watchPlayer(db, id, app.name, false, {
            setUser: profile => { state.profile = profile; },
            setConnected: connected => { state.connected = connected; },
            setLoginError: error => { if (error) errors = error; },
            setServerOffset() {},
            onKicked: () => { kicked.add(app.name); },
        });
        t.after(sub.close);
        return { state, sub };
    };
    try {
        const { state } = listen(first);
        await waitFor(() => !!state.connected && !!server.player?.isOnline, '登入後未上線');
        assert.equal(server.player?.sessionId, 'first');
        assert.equal(state.profile?.wins, 0);
        await set(ref(observer.db, `users/${id}/wins`), 3);
        await waitFor(() => state.profile?.wins === 3, '戰績沒有同步');
        goOffline(first.db);
        await waitFor(() => state.connected === false && server.player?.isOnline === false, '斷線後未標示離線');
        assert.ok(Number(server.player?.lastOnline) > 0);
        goOnline(first.db);
        await waitFor(() => !!state.connected && !!server.player?.isOnline, '斷線無法恢復');
        assert.equal(server.player?.wins, 3);
        goOffline(first.db);
        await waitFor(() => state.connected === false && server.player?.isOnline === false, '第二次斷線登記失敗');
        const replacement = listen(second);
        await waitFor(() => !!replacement.state.connected && server.player?.sessionId === 'second', '接手帳號失敗');
        goOnline(first.db);
        await waitFor(() => kicked.has('first'), '過期分頁沒有退出');
        assert.equal(server.player?.sessionId, 'second');
        assert.equal(server.player?.isOnline, true);
        assert.equal(replacement.state.profile?.wins, 3);
        const takeover = listen(third);
        await waitFor(() => kicked.has('second') && !!takeover.state.connected && server.player?.sessionId === 'third', '在線時無法切換分頁');
        await set(ref(observer.db, `users/${id}/isOnline`), false);
        await waitFor(() => server.player?.isOnline === true, '舊連線較晚寫入離線狀態，新的分頁沒有自動修正');
        assert.equal(server.player?.sessionId, 'third');
        await takeover.sub.logout();
        await waitFor(() => server.player?.isOnline === false, '登出後仍顯示在線上');
        assert.equal(errors, null);
    } finally {
        unsubscribe();
        await Promise.all([deleteApp(first.app), deleteApp(second.app), deleteApp(third.app)]);
        if (server.player) await remove(target);
        await deleteApp(observer.app);
    }
});

test('本機資料庫同時入座、開局、觀戰者重連與退場', { timeout: 20000 }, async () => {
    const host = client('host');
    const guests = [client('guest-a'), client('guest-b')];
    const id = `room${Date.now()}`;
    const path = `rooms/${id}`;
    const player = (name: string): UserProfile => ({
        id: name, name, isOnline: true, wins: 0, losses: 0, surrenders: 0, runaways: 0, rejections: 0,
        inChatRoom: false, lastOnline: Date.now(),
    });
    const room: Room = {
        id, hostId: 'host', gameType: 'chess', allowSpectators: true, fillWithBots: false,
        players: [player('host')], spectators: [], minPlayers: 2, maxPlayers: 2,
        status: 'waiting', createdAt: Date.now(),
    };
    const hostRef = ref(host.db, path);
    let connected = false;
    const stopHost = onValue(ref(host.db, '.info/connected'), snap => { connected = snap.val() === true; });
    const state: Record<string, Room> = {};
    const unsub = [host, ...guests].map(({ db, app }) => onValue(ref(db, path), snap => {
        if (snap.exists()) state[app.name] = normalizeRoom(snap.val());
    }));
    try {
        await waitFor(() => connected, `請先於 127.0.0.1:${port} 啟動本機測試資料庫`);
        await set(hostRef, room);
        await waitFor(() => guests.every(g => !!state[g.app.name]), '讀取房間失敗');
        await Promise.all(guests.map(({ db, app }) => runTransaction(ref(db, path), raw => {
            const next = enterRoom(normalizeRoom(raw), player(app.name));
            assert.ok(typeof next !== 'string');
            return next;
        }, { applyLocally: false })));
        await waitFor(() => state.host.spectators.length === 1, '未加入觀戰');
        assert.equal(state.host.players.length, 2);
        const watcher = guests.find(g => g.app.name === state.host.spectators[0].id);
        assert.ok(watcher);
        goOffline(watcher.db);
        const seen = state.host;
        const created = await runTransaction(hostRef, raw => {
            const r = normalizeRoom(raw);
            r.players = r.players.map(p => ({ ...p, isReady: true }));
            return publishGame(r, seen, 'host', 'example');
        }, { applyLocally: false });
        assert.ok(created.committed);
        goOnline(watcher.db);
        const watching = () => state[watcher.app.name];
        await waitFor(() => watching().activeGameId === 'example', '重新連上後看不到牌局');
        await runTransaction(ref(watcher.db, path), raw => leaveMember(normalizeRoom(raw), watching(), watcher.app.name));
        await waitFor(() => state.host.spectators.length === 0, '觀戰者未離開');
        assert.equal(state.host.activeGameId, 'example');
        assert.equal(state.host.players.length, 2);
    } finally {
        stopHost();
        unsub.forEach(stop => stop());
        if (connected && state.host) await remove(hostRef);
        await Promise.all([host, ...guests].map(c => deleteApp(c.app)));
    }
});
