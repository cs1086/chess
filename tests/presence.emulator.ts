import { presence } from './mockIdentity.ts'; // 必須比 Firebase SDK 早載入。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer, type Socket } from 'node:net';
import { test, before, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { deleteApp, initializeApp, setLogLevel } from 'firebase/app';
import { initializeAuth, inMemoryPersistence, signInWithCustomToken, signOut, type Auth } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, goOffline, goOnline, onValue, ref, type Database } from 'firebase/database';
import { watchAuthConnection } from '../src/firebase/authConnection.ts';
import { port } from './emulator.mjs';
import { watchPlayer } from '../src/firebase/presenceSession.ts';
import { accountId, denied, registerPlayer } from '../src/firebase/accounts.ts';
import { waitFor } from './clients.ts';
import type { UserProfile } from '../src/types';

const { project, databaseURL, admin, reset } = presence;
const host = '127.0.0.1';
setLogLevel('error');
before(reset);

async function client(t: TestContext, uid: string, dbPort = port) {
    const app = initializeApp({ projectId: project, databaseURL, apiKey: 'demo' }, crypto.randomUUID());
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    const db = getDatabase(app);
    const connection = watchAuthConnection(auth, db);
    connectDatabaseEmulator(db, host, dbPort);
    t.after(async () => {
        // 先停掉 Auth 的權杖更新計時器。
        await signOut(auth);
        connection.stop();
        await deleteApp(app);
    });
    await signInWithCustomToken(auth, uid);
    return { auth, db, connection };
}

// 另一個分頁登出時，Auth SDK 收到 storage 事件後會走這條路。
function syncLogout(auth: Auth) {
    const sdk = auth as unknown as { _updateCurrentUser(user: null, skip: boolean): Promise<void> };
    return sdk._updateCurrentUser(null, true);
}

function listen(t: TestContext, db: Database, id: string, name: string, isAdmin = false) {
    const state = { profile: undefined as UserProfile | undefined, connected: false, kicked: false };
    const errors: string[] = [];
    const session = watchPlayer(db, id, name, isAdmin, {
        setUser(profile) { state.profile = profile; },
        setConnected(value) { state.connected = value; },
        setLoginError(error) { if (error) errors.push(error); },
        setServerOffset() {},
        onKicked() { state.kicked = true; },
    });
    t.after(() => {
        session.close();
        assert.deepEqual(errors, []);
    });
    return state;
}

const online = (id: string) => admin('v2/users/' + id + '/isOnline');
async function checkOffline(id: string) {
    await waitFor(async () => await online(id) === false, id + ' 登出後仍在線上');
    await delay(300);
    assert.equal(await online(id), false, id + ' 登出後又上線');
}

test('本機資料庫登入、斷線、自動重連、接手帳號及本頁登出', { timeout: 30000 }, async t => {
    const { db: first } = await client(t, 'u1');
    const { db: second } = await client(t, 'u1');
    const { db: third, auth } = await client(t, 'u1');
    const { db: observer } = await client(t, 'u2');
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
    t.after(onValue(target, snap => { server.player = snap.val(); }));
    const state = listen(t, first, id, 'first');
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
    const replacement = listen(t, second, id, 'second');
    await waitFor(() => !!replacement.connected && server.player?.sessionId === 'second', '接手帳號失敗');
    goOnline(first);
    await waitFor(() => state.kicked, '過期分頁沒有退出');
    assert.equal(server.player?.sessionId, 'second');
    assert.equal(server.player?.isOnline, true);
    assert.equal(replacement.profile?.wins, 3);
    const takeover = listen(t, third, id, 'third');
    await waitFor(() => replacement.kicked && !!takeover.connected && server.player?.sessionId === 'third', '在線時無法切換分頁');
    await admin('v2/users/' + id + '/isOnline', false);
    await waitFor(() => server.player?.isOnline === true, '舊連線較晚寫入離線狀態，新的分頁沒有自動修正');
    assert.equal(server.player?.sessionId, 'third');
    await signOut(auth);
    await checkOffline(id);
    assert.equal(server.player?.isOnline, false);
});

for (const swap of [false, true]) {
    test(swap ? '同頁直接換帳號，原帳號離線' : '別的分頁登出，本頁也會離線', async t => {
        const uid = swap ? 'swap' : 'sync';
        const id = swap ? '換帳號' : '分頁登出';
        const { db, auth, connection } = await client(t, uid);
        await registerPlayer(db, uid, id);
        const state = listen(t, db, id, uid);
        await waitFor(() => state.connected, '尚未上線');
        assert.equal(await online(id), true);
        if (swap) await signInWithCustomToken(auth, 'another');
        else await syncLogout(auth);
        assert.equal(auth.currentUser?.uid ?? null, swap ? 'another' : null);
        assert.equal(connection.closed, true);
        await checkOffline(id);
        assert.equal(state.connected, false);
    });
}

for (const logout of [signOut, syncLogout]) {
    const label = logout === signOut ? '本頁' : '其他分頁';
    test('上線期間從' + label + '登出，不會留在線上', async t => {
        for (const ms of [0, 5, 15, 40, 100]) {
            const id = label + ms;
            const uid = (logout === signOut ? 'rapid' : 'sync') + ms;
            const { db, auth, connection } = await client(t, uid);
            await registerPlayer(db, uid, id);
            listen(t, db, id, 'rapid-' + ms);
            await delay(ms);
            await logout(auth);
            assert.equal(connection.closed, true);
            await checkOffline(id);
        }
    });
}

test('收到上線確認時立刻登出，玩家仍會離線', { timeout: 15000 }, async t => {
    const { db, auth } = await client(t, 'confirmed');
    const id = '剛上線';
    await registerPlayer(db, 'confirmed', id);
    await new Promise<void>((resolve, reject) => {
        const session = watchPlayer(db, id, 'confirmed-session', false, {
            setUser() {},
            setConnected(connected) { if (connected) resolve(signOut(auth)); },
            setServerOffset() {},
            setLoginError(error) { if (error) reject(new Error(error)); },
            onKicked() { reject(new Error('工作階段被接手')); },
        });
        t.after(session.close);
    });
    await checkOffline(id);
});

// 只延遲模擬器回程，讓交易已寫到伺服器，但用戶端尚未收到確認。
async function delayedClient(t: TestContext, uid: string) {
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
    return { ...await client(t, uid, address.port), delayReplies() { slow = true; } };
}

for (const repair of [false, true]) {
    const stage = repair ? '補登' : '上線';
    test(stage + '確認延遲四秒時登出，仍會執行斷線登記且不回報連線錯誤', { timeout: 25000 }, async t => {
        const id = '慢' + stage;
        const uid = repair ? 'repair' : 'slow';
        const { db, auth, connection, delayReplies } = await delayedClient(t, uid);
        await registerPlayer(db, uid, id);
        let loaded = false, connected = false;
        // 讓上線交易第一次送出時就帶有完整資料，不必先等快取同步。
        t.after(onValue(ref(db, 'v2/users/' + id), snap => { loaded = snap.exists(); }));
        t.after(onValue(ref(db, '.info/connected'), snap => { connected = snap.val() === true; }));
        await waitFor(() => loaded && connected, '尚未讀到初始資料');
        if (!repair) delayReplies();
        const state = listen(t, db, id, uid);
        if (repair) {
            await waitFor(() => state.connected, '尚未上線');
            delayReplies();
            // 模擬舊分頁的離線狀態晚到，讓使用中的分頁送出補登交易。
            await admin('v2/users/' + id + '/isOnline', false);
        }
        await waitFor(async () => await online(id) === true, '伺服器未完成' + stage + '交易');
        if (!repair) assert.equal(state.connected, false, '用戶端不應已收到確認');
        await signOut(auth);
        assert.equal(connection.closed, true);
        assert.equal(connected, false);
        await checkOffline(id);
    });
}

for (const sameBrowser of [true, false]) {
    test(sameBrowser ? '管理員從舊分頁登出，兩頁都離線' : '管理員從舊分頁登出，另一台裝置維持原工作階段', async t => {
        const uid = sameBrowser ? 'tabs' : 'devices';
        const id = sameBrowser ? '同瀏覽器' : '另一台';
        const first = await client(t, uid);
        const second = await client(t, uid);
        await registerPlayer(first.db, uid, id);
        const old = listen(t, first.db, id, 'older', true);
        await waitFor(() => old.profile?.sessionId === 'older', '舊分頁未上線');
        const active = listen(t, second.db, id, 'active', true);
        await waitFor(() => old.profile?.sessionId === 'active' && active.profile?.sessionId === 'active', '新分頁未接手');
        await signOut(first.auth);
        assert.equal(first.connection.closed, true);
        if (sameBrowser) {
            await delay(50);
            await syncLogout(second.auth);
            await checkOffline(id);
        } else {
            // 等舊連線的斷線登記抵達，讓使用中的裝置有機會修復上線狀態。
            await delay(300);
            await waitFor(async () => await online(id) === true, '另一台裝置沒有保持上線');
        }
        assert.equal(second.connection.closed, sameBrowser);
        assert.equal(old.connected, false);
        assert.equal(active.connected, !sameBrowser);
        assert.equal(old.kicked || active.kicked, false);
        assert.equal(await admin('v2/users/' + id + '/sessionId'), 'active');
    });
}
