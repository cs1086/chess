import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer, type Socket } from 'node:net';
import { test, before, after, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectDatabaseEmulator, getDatabase, goOffline, goOnline, onValue, ref, type Database } from 'firebase/database';
import { coordinateLogout } from '../src/firebase/logout.ts';
import { emulator, port } from './emulator.mjs';
import { watchPlayer } from '../src/firebase/presenceSession.ts';
import { accountId, denied, registerPlayer } from '../src/firebase/accounts.ts';
import { clients, waitFor } from './clients.ts';
import type { UserProfile } from '../src/types';

const { client, admin, reset, close } = clients('demo-chess-presence');
before(reset);
after(close);

test('本機資料庫登入、斷線、自動重連、接手帳號及登出', { timeout: 30000 }, async t => {
    const first = client('u1'), second = client('u1'), third = client('u1'), observer = client('u2');
    const id = 'Player';
    assert.equal(await accountId(first, 'u1'), null);
    assert.equal(await accountId(second, 'u1'), null);
    assert.equal(await registerPlayer(first, 'u1', id), id);
    assert.equal(await registerPlayer(second, 'u1', 'New'), id);
    assert.equal(await accountId(second, 'u1'), id);
    assert.equal(await admin('v2/names/new'), null);
    assert.equal(await admin('v2/users/New'), null);
    await assert.rejects(registerPlayer(observer, 'u2', 'PLAYER'), /permission[_ ]denied/i);
    assert.equal(await accountId(observer, 'u2'), null);
    // 寫入和重讀都被拒時，不能把帳號讀取錯誤當成重名。
    await assert.rejects(registerPlayer(observer, 'u1', 'New'), error => error instanceof Error && !denied(error));
    await registerPlayer(observer, 'u2', '觀眾');
    const target = ref(observer, 'v2/users/' + id);
    const server: { player?: UserProfile } = {};
    const unsubscribe = onValue(target, snap => { server.player = snap.val(); });
    let errors: string | null = null;
    const kicked = new Set<string>();
    const listen = (db: Database, name: string) => {
        const state: { profile?: UserProfile; connected?: boolean } = {};
        const sub = watchPlayer(db, id, name, false, {
            setUser: profile => { state.profile = profile; },
            setConnected: connected => { state.connected = connected; },
            setLoginError: error => { if (error) errors = error; },
            setServerOffset() {},
            onKicked: () => { kicked.add(name); },
        });
        t.after(sub.close);
        return { state, sub };
    };
    try {
        const { state } = listen(first, 'first');
        await waitFor(() => !!state.connected && !!server.player?.isOnline, '登入後未上線');
        assert.equal(server.player?.sessionId, 'first');
        assert.equal(state.profile?.wins, 0);
        await admin('v2/users/' + id + '/wins', 3);
        await waitFor(() => state.profile?.wins === 3, '戰績沒有同步');
        goOffline(first);
        await waitFor(() => state.connected === false && server.player?.isOnline === false, '斷線後未標示離線');
        assert.ok(Number(server.player?.lastOnline) > 0);
        goOnline(first);
        await waitFor(() => !!state.connected && !!server.player?.isOnline, '斷線無法恢復');
        assert.equal(server.player?.wins, 3);
        goOffline(first);
        await waitFor(() => state.connected === false && server.player?.isOnline === false, '第二次斷線登記失敗');
        const replacement = listen(second, 'second');
        await waitFor(() => !!replacement.state.connected && server.player?.sessionId === 'second', '接手帳號失敗');
        goOnline(first);
        await waitFor(() => kicked.has('first'), '過期分頁沒有退出');
        assert.equal(server.player?.sessionId, 'second');
        assert.equal(server.player?.isOnline, true);
        assert.equal(replacement.state.profile?.wins, 3);
        const takeover = listen(third, 'third');
        await waitFor(() => kicked.has('second') && !!takeover.state.connected && server.player?.sessionId === 'third', '在線時無法切換分頁');
        await admin('v2/users/' + id + '/isOnline', false);
        await waitFor(() => server.player?.isOnline === true, '舊連線較晚寫入離線狀態，新的分頁沒有自動修正');
        assert.equal(server.player?.sessionId, 'third');
        await takeover.sub.logout();
        await waitFor(() => server.player?.isOnline === false, '登出後仍顯示在線上');
        const offlineAt = await admin('v2/users/' + id + '/lastOnline');
        goOffline(third);
        await delay(300);
        assert.equal(await admin('v2/users/' + id + '/lastOnline'), offlineAt);
        assert.equal(errors, null);
    } finally { unsubscribe(); }
});

test('連線期間立即登出，尚未完成的上線交易不會讓玩家留在線上', async t => {
    const db = client('rapid');
    const id = '早退';
    await registerPlayer(db, 'rapid', id);
    let connected = false;
    let interrupted = false;
    const errors: string[] = [];
    const stop = onValue(ref(db, '.info/connected'), snap => {
        if (connected && !snap.val()) interrupted = true;
        connected = snap.val() === true;
    });
    t.after(stop);
    await waitFor(() => connected, '未連上模擬器');
    const isOnline = () => admin('v2/users/' + id + '/isOnline');
    for (const ms of [0, 5, 15, 40, 100]) {
        const session = watchPlayer(db, id, 'rapid-' + ms, false, {
            setUser() {},
            setConnected() {},
            setServerOffset() {},
            setLoginError(error) { if (error) errors.push(error); },
            onKicked() { errors.push('工作階段被接手'); },
        });
        try {
            await delay(ms);
            await session.logout();
            assert.equal(await isOnline(), false, ms + 'ms 登出後仍在線上');
            await delay(300);
            assert.equal(await isOnline(), false, ms + 'ms 登出後又上線');
            assert.equal(interrupted, false, '測試期間不應斷線');
            assert.deepEqual(errors, []);
        } finally { session.close(); }
    }
});

test('上線確認後立刻登出，重建玩家監聽前也會寫入離線', { timeout: 15000 }, async t => {
    const db = client('confirmed');
    const id = '剛上線';
    await registerPlayer(db, 'confirmed', id);
    await new Promise<void>((resolve, reject) => {
        const session = watchPlayer(db, id, 'confirmed-session', false, {
            setUser() {},
            setConnected(connected) {
                // 在上線交易完成的同一個回呼內登出，不等新的監聽填回快取。
                if (connected) resolve(session.logout());
            },
            setServerOffset() {},
            setLoginError(error) { if (error) reject(new Error(error)); },
            onKicked() { reject(new Error('工作階段被接手')); },
        });
        t.after(session.close);
    });
    const isOnline = () => admin('v2/users/' + id + '/isOnline');
    assert.equal(await isOnline(), false, '上線確認後立刻登出仍在線上');
    await delay(300);
    assert.equal(await isOnline(), false, '登出後又上線');
});

// 只延遲模擬器回程，讓交易已寫到伺服器，但用戶端尚未收到確認。
async function delayedClient(t: TestContext, uid: string) {
    const host = '127.0.0.1';
    const sockets = new Set<Socket>();
    let slow = false;
    const proxy = createServer(browser => {
        const server = connect(port, host);
        const timers = new Set<ReturnType<typeof setTimeout>>();
        const closePair = () => {
            for (const timer of timers) clearTimeout(timer);
            browser.destroy();
            server.destroy();
        };
        for (const socket of [browser, server]) {
            sockets.add(socket);
            socket.on('error', closePair);
            socket.on('close', closePair);
        }
        browser.pipe(server);
        server.on('data', data => {
            if (!slow) { browser.write(data); return; }
            const timer = setTimeout(() => {
                timers.delete(timer);
                browser.write(data);
            }, 4000);
            timers.add(timer);
        });
    });
    proxy.listen(0, host);
    await once(proxy, 'listening');
    t.after(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>(resolve => proxy.close(() => resolve()));
    });
    const address = proxy.address();
    assert.ok(address && typeof address !== 'string');
    const { databaseURL, project } = emulator('demo-chess-presence');
    const app = initializeApp({ databaseURL, projectId: project }, 'delayed');
    t.after(() => deleteApp(app));
    const db = getDatabase(app);
    connectDatabaseEmulator(db, host, address.port, {
        mockUserToken: { sub: uid, firebase: { sign_in_provider: 'google.com', identities: {} } },
    });
    return { db, delayReplies(value: boolean) { slow = value; } };
}

test('上線確認延遲時登出，保留斷線登記並在撤掉身分前關閉連線', { timeout: 25000 }, async t => {
    const id = '慢連線';
    const { db, delayReplies } = await delayedClient(t, 'slow');
    await registerPlayer(db, 'slow', id);
    let loaded = false, connected = false, confirmed = false;
    const path = 'v2/users/' + id;
    // 讓上線交易第一次送出時就帶有完整資料，不必先等快取同步。
    t.after(onValue(ref(db, path), snap => { loaded = snap.exists(); }));
    t.after(onValue(ref(db, '.info/connected'), snap => { connected = snap.val() === true; }));
    await waitFor(() => loaded && connected, '尚未讀到初始資料');
    delayReplies(true);
    const session = watchPlayer(db, id, 'slow-session', false, {
        setUser() {},
        setConnected(value) { if (value) confirmed = true; },
        setLoginError(error) { if (error) assert.fail(error); },
        setServerOffset() {},
        onKicked() { assert.fail('工作階段被接手'); },
    });
    t.after(session.close);
    await waitFor(async () => await admin(path + '/isOnline') === true, '伺服器未完成上線交易');
    assert.equal(confirmed, false);
    await session.logout();
    assert.equal(connected, false, '逾時後應先關閉連線');
    await waitFor(async () => await admin(path + '/isOnline') === false, '斷線登記未執行');
    delayReplies(false);
    assert.equal(await accountId(db, 'slow'), id);
    await waitFor(() => connected, '登出後無法重新連線');
    assert.equal(await admin(path + '/isOnline'), false);
});

// 模擬同一瀏覽器的 Google 登出，連線保留，只撤掉各分頁的登入身分。
function removeAuth(db: Database) {
    const sdk = db as unknown as { _repoInternal: { server_: { refreshAuthToken(token: null): void } } };
    sdk._repoInternal.server_.refreshAuthToken(null);
}

for (const sameBrowser of [true, false]) {
    test(sameBrowser ? '管理員從舊分頁登出，等兩頁都收尾才撤掉身分' : '管理員從舊分頁登出，另一台裝置的工作階段維持在線上', async t => {
        const uid = sameBrowser ? 'tabs' : 'devices';
        const id = sameBrowser ? '同瀏覽器' : '另一台';
        const first = client(uid), second = client(uid);
        await registerPlayer(first, uid, id);
        const listen = (db: Database, sessionId: string) => {
            let current: string | undefined;
            const session = watchPlayer(db, id, sessionId, true, {
                setUser(profile) { current = profile.sessionId; },
                setConnected() {},
                setServerOffset() {},
                setLoginError(error) { if (error) assert.fail(error); },
                onKicked() { assert.fail('管理員不應被請出'); },
            });
            t.after(session.close);
            return { session, current: () => current };
        };
        const old = listen(first, 'older');
        await waitFor(() => old.current() === 'older', '舊分頁未上線');
        const active = listen(second, 'active');
        await waitFor(() => old.current() === 'active' && active.current() === 'active', '新分頁未接手');
        let signOuts = 0;
        const channel = crypto.randomUUID();
        const source = coordinateLogout(channel, async () => {
            signOuts++;
            removeAuth(first);
            if (sameBrowser) removeAuth(second);
        });
        const other = coordinateLogout(sameBrowser ? channel : crypto.randomUUID(), async () => {
            assert.fail('登出應由發起的分頁執行');
        });
        t.after(source.handleLogoutRequests(old.session.logout));
        t.after(other.handleLogoutRequests(async () => {
            await delay(450); // 模擬使用中的分頁需要先離開房間。
            await active.session.logout();
        }));
        await source.requestLogout();
        assert.equal(signOuts, 1);
        const profile = await admin('v2/users/' + id);
        assert.equal(profile.isOnline, !sameBrowser);
        assert.equal(profile.sessionId, 'active');
        await delay(300);
        assert.equal(await admin('v2/users/' + id + '/isOnline'), !sameBrowser);
    });
}
