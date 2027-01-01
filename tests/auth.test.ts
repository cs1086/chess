import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as tick, setTimeout as delay } from 'node:timers/promises';
import { Script } from 'node:vm';
import { build } from 'esbuild';

// 每個分頁載入獨立的瀏覽器版 SDK。只有彈窗選帳號改為使用測試登入端點。
const bundle = await build({
    platform: 'browser', bundle: true, write: false, format: 'iife', globalName: 'client',
    define: {
        'import.meta.env.DEV': 'false',
        'import.meta.env.VITE_DB_EMULATOR_PORT': 'undefined',
        'import.meta.env.VITE_FIREBASE_PROJECT_ID': '"demo-chess-login"',
        'import.meta.env.VITE_FIREBASE_AUTH_DOMAIN': '"login.invalid"',
        'import.meta.env.VITE_FIREBASE_DATABASE_URL': '"https://demo-chess-login.firebaseio.com"',
        'import.meta.env.VITE_FIREBASE_API_KEY': '"demo"',
        'import.meta.env.VITE_FIREBASE_STORAGE_BUCKET': '"demo.invalid"',
        'import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID': '"123"',
        'import.meta.env.VITE_FIREBASE_APP_ID': '"demo"',
    },
    stdin: {
        resolveDir: process.cwd(),
        contents: `
            import { getApps } from 'firebase/app';
            import { getAuth, signOut } from 'firebase/auth';
            import { onValue, ref } from 'firebase/database';
            import { db } from './src/firebase/config';
            export { login, logout, observeLogin } from './src/firebase/config';
            export const connect = () => onValue(ref(db, 'v2/version/probe'), () => {});
            export const current = () => getAuth(getApps().at(-1)).currentUser?.uid ?? null;
            export const ready = () => Promise.all(getApps().map(app => getAuth(app).authStateReady()));
            export const sdkLogout = () => signOut(getAuth(db.app));
        `,
    },
    plugins: [{
        name: 'test-popup',
        setup(builder) {
            builder.onResolve({ filter: /^firebase\/auth$/ }, ({ importer }) =>
                importer.endsWith('config.ts') ? { path: 'popup', namespace: 'test' } : undefined);
            builder.onLoad({ filter: /^popup$/, namespace: 'test' }, () => ({
                resolveDir: process.cwd(),
                contents: `
                    export * from 'firebase/auth';
                    import { signInWithCustomToken } from 'firebase/auth';
                    export async function signInWithPopup(auth) {
                        return signInWithCustomToken(auth, await window.chooseAccount());
                    }
                `,
            }));
        },
    }],
});
const script = new Script('globalThis.window = globalThis.self = globalThis;\n' + bundle.outputFiles[0].text + '\nclient');

interface Client {
    login(): Promise<void>;
    logout(): Promise<void>;
    sdkLogout(): Promise<void>;
    observeLogin(changed: (uid: string | null) => void): void;
    connect(): void;
    current(): string | null;
    ready(): Promise<void>;
}

function hold<T>() {
    let release!: (value: T) => void;
    const promise = new Promise<T>(resolve => { release = resolve; });
    return { promise, release };
}

async function until(condition: () => boolean, message: string) {
    const deadline = Date.now() + 3000;
    while (!condition()) {
        assert.ok(Date.now() < deadline, message);
        await delay(2);
    }
}

function storage(data: Map<string, string>, changed?: (key: string | null, before: string | null, after: string | null) => void) {
    const capacity = 8192;
    const used = () => [...data].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    let quotaErrors = 0;
    function write(key: string, value: string | null) {
        // 短連線不會累積到 SDK 判定 WebSocket 正常的時間，測試一律使用下方的假 WebSocket。
        if (key === 'firebase:previous_websocket_failure') return;
        const before = data.get(key) ?? null;
        if (before === value) return;
        if (value === null) data.delete(key);
        else {
            const growth = before === null ? key.length + value.length : value.length - before.length;
            if (growth > 0 && used() + growth > capacity) {
                quotaErrors++;
                throw new DOMException('Storage full', 'QuotaExceededError');
            }
            data.set(key, value);
        }
        changed?.(key, before, value);
    }
    return {
        get quotaErrors() { return quotaErrors; },
        fill() {
            const key = 'filler';
            write(key, 'x'.repeat(capacity - used() - key.length));
            return () => write(key, null);
        },
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => write(key, value),
        removeItem: (key: string) => write(key, null),
        clear() {
            if (!data.size) return;
            data.clear();
            changed?.(null, null, null);
        },
    };
}

function browser(t: TestContext) {
    const data = new Map<string, string>();
    const alerts: string[] = [];
    const tabs = new Set<EventTarget>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const unexpected: string[] = [];
    let pending = 0;
    t.after(() => {
        tabs.clear();
        for (const timer of timers) clearTimeout(timer);
        assert.deepEqual(unexpected, []);
    });

    function open(options: { check?: Promise<boolean>; practice?: boolean; blocked?: boolean } = {}) {
        const events = new EventTarget();
        const session = storage(new Map());
        const document = Object.assign(new EventTarget(), { readyState: 'complete', hidden: false, cookie: '' });
        tabs.add(events);
        const local = storage(data, (key, oldValue, newValue) => {
            for (const tab of tabs) {
                if (tab === events) continue;
                // 每個 storage 事件獨立派送，讓上一個事件的微任務先執行完。
                pending++;
                setImmediate(() => {
                    if (tabs.has(tab)) tab.dispatchEvent(Object.assign(new Event('storage'), { key, oldValue, newValue }));
                    pending--;
                });
            }
        });
        const states: (string | null)[] = [];
        const actions: string[] = [];
        let checking = false, reloads = 0, opened = 0, closed = 0;
        let choice: string | Promise<string>;
        const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
        async function fetch(input: string, init: RequestInit) {
            const url = new URL(input);
            if (url.origin === 'https://identitytoolkit.googleapis.com' && init.method === 'POST') {
                const body = JSON.parse(String(init.body));
                if (url.pathname === '/v1/accounts:signInWithCustomToken') {
                    const uid = body.token;
                    const now = Math.floor(Date.now() / 1000);
                    const claims = { sub: uid, user_id: uid, iat: now, exp: now + 3600, auth_time: now,
                        aud: 'demo-chess-login', iss: 'https://securetoken.google.com/demo-chess-login',
                        firebase: { sign_in_provider: 'google.com', identities: {} } };
                    const idToken = encode({ alg: 'none', typ: 'JWT' }) + '.' + encode(claims) + '.';
                    return Response.json({ idToken, refreshToken: 'demo', expiresIn: '3600' });
                }
                if (url.pathname === '/v1/accounts:lookup') {
                    const { sub } = JSON.parse(Buffer.from(body.idToken.split('.')[1], 'base64url').toString());
                    if (options.check && sub === 'first') {
                        checking = true;
                        if (!await options.check) throw new TypeError('Failed to fetch');
                    }
                    return Response.json({ users: [{ localId: sub, providerUserInfo: [] }] });
                }
            }
            unexpected.push(url.origin + url.pathname);
            throw new Error('未設定的登入端點');
        }

        // 讓資料庫 SDK 完成握手並記錄實際傳出的 auth、unauth 和訂閱請求。
        class Socket {
            onopen?: () => void;
            onmessage?: (message: { data: string }) => void;
            constructor(url: string) {
                const { host, protocol, pathname } = new URL(url);
                if (host !== 'demo-chess-login.firebaseio.com' || protocol !== 'wss:' || pathname !== '/.ws') {
                    unexpected.push(url);
                    throw new Error('未設定的資料庫端點');
                }
                opened++;
                queueMicrotask(() => {
                    this.onopen?.();
                    this.receive('c', { t: 'h', d: { ts: Date.now(), v: '5', h: host, s: 'demo' } });
                });
            }
            receive(t: string, d: object) {
                this.onmessage?.({ data: JSON.stringify({ t, d }) });
            }
            send(frame: string) {
                const { t, d } = JSON.parse(frame);
                if (t !== 'd') return;
                actions.push(d.a);
                queueMicrotask(() => this.receive('d', { r: d.r, b: { s: 'ok', d: {} } }));
            }
            close() { closed++; }
        }

        const api = script.runInNewContext({
            console, document, crypto, fetch, URL, URLSearchParams, Headers, Request, Response,
            atob, btoa, TextEncoder, TextDecoder, WebSocket: Socket,
            location: Object.assign(new URL('https://chess.invalid/'), { reload() { reloads++; } }),
            navigator: { userAgent: 'Chrome/130.0', onLine: true },
            alert(message: string) { alerts.push(message); },
            get localStorage() {
                if (options.blocked) throw new Error('Storage disabled');
                return local;
            },
            get sessionStorage() {
                if (options.blocked) throw new Error('Storage disabled');
                return session;
            },
            addEventListener: events.addEventListener.bind(events),
            removeEventListener: events.removeEventListener.bind(events),
            chooseAccount: () => choice,
            setTimeout(callback: () => void, ms: number) {
                const timer = setTimeout(callback, ms);
                timers.add(timer);
                return timer;
            },
            setInterval(callback: () => void, ms: number) {
                const timer = setInterval(callback, ms);
                timers.add(timer);
                return timer;
            },
            clearTimeout, clearInterval,
        }) as Client;
        if (!options.practice) api.observeLogin(uid => states.push(uid));
        return {
            states, actions, current: api.current, ready: api.ready, logout: api.logout, sdkLogout: api.sdkLogout,
            subscribe: api.connect,
            login(uid: string | Promise<string>) { choice = uid; return api.login(); },
            async connect() {
                api.connect();
                await until(() => actions.includes('auth') && actions.includes('q'), '未完成資料庫登入與訂閱');
            },
            get checking() { return checking; },
            get reloads() { return reloads; },
            get opened() { return opened; },
            get closed() { return closed; },
            background() { tabs.delete(events); },
            resume() { tabs.add(events); document.dispatchEvent(new Event('visibilitychange')); },
            clearStorage: local.clear,
            fillStorage: local.fill,
            get quotaErrors() { return local.quotaErrors; },
            blockWrites() { local.setItem = () => { throw new Error('Writes disabled'); }; },
        };
    }

    return {
        open, alerts,
        async settle() {
            await tick();
            await until(() => pending === 0, '分頁仍在互相寫入登入資料');
        },
        users() {
            return [...data].filter(([key]) => key.startsWith('firebase:authUser:')).map(([, value]) => JSON.parse(value).uid);
        },
    };
}

for (const scenario of [
    { name: '登出後核對成功', count: 1, succeed: true, swap: false },
    { name: '登出後核對遇到網路錯誤', count: 1, succeed: false, swap: false },
    { name: '登出後立刻換帳號', count: 1, succeed: true, swap: true },
    { name: '三個分頁同時核對', count: 3, succeed: true, swap: false },
    { name: '儲存已滿，登出後核對成功', count: 1, succeed: true, swap: false, full: true },
    { name: '儲存已滿，登出後核對遇到網路錯誤', count: 1, succeed: false, swap: false, full: true },
    { name: '儲存已滿，登出後換帳號', count: 1, succeed: true, swap: true, full: true },
]) {
    test('恢復登入期間' + scenario.name + '，舊帳號不會回來', async t => {
        const { open, settle, users, alerts } = browser(t);
        const a = open();
        await a.ready();
        await a.login('first');
        await a.connect();
        const check = hold<boolean>();
        const restoring = Array.from({ length: scenario.count }, () => open({ check: check.promise }));
        await until(() => restoring.every(tab => tab.checking), '未開始核對原帳號');
        for (const tab of restoring) tab.subscribe();
        const pages = [a, ...restoring];
        const connections = pages.map(tab => tab.opened);
        const freeSpace = scenario.full ? a.fillStorage() : undefined;
        await a.logout();
        if (freeSpace) {
            assert.equal(a.quotaErrors, 1, '第一次寫入超過容量，移除登入資料後應能重試成功');
            // 放行核對前讓舊帳號有空間寫回，確認是登入版本隔開了帳號。
            freeSpace();
        }
        if (scenario.swap) await a.login('second');
        await settle();
        for (const tab of pages) {
            assert.equal(tab.states.at(-1), null, '不必等核對完成就能回到登入頁');
            assert.equal(tab.opened, tab.closed);
        }

        check.release(scenario.succeed);
        await Promise.all(pages.map(tab => tab.ready()));
        await settle();
        assert.deepEqual(alerts, []);
        assert.deepEqual(users(), scenario.swap ? ['second'] : []);
        for (const [i, tab] of pages.entries()) {
            if (!scenario.swap) assert.equal(tab.states.at(-1), null);
            assert.equal(tab.current(), scenario.swap ? 'second' : null);
            assert.equal(tab.reloads, scenario.swap ? 1 : 0);
            assert.equal(tab.opened, connections[i], '舊連線不應重開');
            assert.equal(tab.closed, tab.opened);
            assert.ok(!tab.actions.includes('unauth'));
        }
        for (const tab of restoring) assert.ok(!tab.states.includes('first'));
    });
}

for (const action of ['logout', 'sdkLogout'] as const) {
    const mode = action === 'logout' ? '按下登出' : 'SDK 自行登出';
    test('兩頁已經上線，' + mode + '時都先關閉連線，不傳 unauth', async t => {
        const { open, settle, users } = browser(t);
        const a = open();
        await a.ready();
        await a.login('first');
        await a.connect();
        const b = open();
        await b.ready();
        await b.connect();
        for (const tab of [a, b]) {
            assert.equal(tab.states.at(-1), 'first');
            assert.equal(tab.closed, 0);
        }
        await a[action]();
        await settle();
        for (const tab of [a, b]) {
            assert.equal(tab.opened, 1);
            assert.equal(tab.closed, 1);
            assert.ok(!tab.actions.includes('unauth'));
            assert.equal(tab.states.at(-1), null);
            assert.equal(tab.reloads, 0);
        }
        assert.deepEqual(users(), []);
    });
}

test('首次登入同步到另一頁，只有登出後再登入才重載，單機頁保持原樣', async t => {
    const { open, settle, users } = browser(t);
    const a = open(), b = open(), practice = open({ practice: true });
    await Promise.all([a.ready(), b.ready(), practice.ready()]);
    await a.login('first');
    await settle();
    for (const tab of [a, b]) {
        assert.equal(tab.states.at(-1), 'first');
        assert.equal(tab.reloads, 0);
    }
    await a.logout();
    await settle();
    assert.equal(a.reloads + b.reloads, 0);
    await a.login('second');
    await settle();
    for (const tab of [a, b]) {
        assert.equal(tab.current(), 'second');
        assert.equal(tab.reloads, 1);
    }
    assert.equal(practice.reloads, 0);
    assert.deepEqual(users(), ['second']);
});

test('彈窗選帳號期間，另一頁登入又登出，選好的帳號仍能登入', async t => {
    const { open, settle, users } = browser(t);
    const a = open(), b = open();
    await Promise.all([a.ready(), b.ready()]);
    const choice = hold<string>();
    const popup = a.login(choice.promise);
    await b.login('first');
    await settle();
    assert.equal(a.states.at(-1), 'first');
    await b.logout();
    await settle();
    assert.equal(a.states.at(-1), null);
    choice.release('second');
    await popup;
    await settle();
    assert.deepEqual(users(), ['second']);
    for (const tab of [a, b]) {
        assert.equal(tab.current(), 'second');
        assert.equal(tab.reloads, 1);
    }
});

test('背景分頁漏掉儲存通知，回到前景時跟隨目前帳號', async t => {
    const { open, settle, users } = browser(t);
    const a = open(), b = open();
    await Promise.all([a.ready(), b.ready()]);
    await a.login('first');
    await settle();
    b.background();
    await a.logout();
    await a.login('second');
    await settle();
    assert.equal(b.current(), 'first');
    b.resume();
    await b.ready();
    await settle();
    assert.equal(b.current(), 'second');
    assert.equal(b.reloads, 1);
    assert.deepEqual(users(), ['second']);
});

test('核對時漏掉儲存通知，Auth 回報時也會比對版本', async t => {
    const { open, settle, users } = browser(t);
    const a = open();
    await a.ready();
    await a.login('first');
    const check = hold<boolean>();
    const b = open({ check: check.promise });
    await until(() => b.checking, '未開始核對原帳號');
    b.background();
    await a.logout();
    await settle();
    check.release(true);
    await b.ready();
    await settle();
    assert.ok(!b.states.includes('first'));
    assert.equal(b.states.at(-1), null);
    assert.equal(b.reloads, 0);
    assert.deepEqual(users(), []);
});

test('另一頁清空網站資料後，重新登入的帳號能在新分頁恢復', async t => {
    const { open, settle, users } = browser(t);
    const a = open();
    await a.ready();
    await a.login('first');
    await a.logout();
    await settle();

    const b = open();
    await b.ready();
    await b.login('second');
    await settle();
    assert.equal(b.states.at(-1), 'second');
    a.clearStorage();
    await settle();
    await b.ready();
    assert.equal(b.states.at(-1), null);
    assert.equal(b.current(), null);
    assert.deepEqual(users(), []);

    await b.login('third');
    await settle();
    assert.equal(b.current(), 'third');
    const fresh = open();
    await fresh.ready();
    await settle();
    assert.equal(fresh.states.at(-1), 'third');
    assert.deepEqual(users(), ['third']);
});

test('原分頁登出後遇到網站資料清空，重用預設 Auth 時仍能保存登入', async t => {
    const { open, settle, users } = browser(t);
    const a = open();
    await a.ready();
    await a.login('first');
    await a.logout();
    await settle();

    const b = open();
    await b.ready();
    b.clearStorage();
    await settle();
    await a.login('second');
    await settle();
    assert.equal(a.reloads, 1);

    const fresh = open();
    await fresh.ready();
    await settle();
    assert.equal(fresh.states.at(-1), 'second');
    assert.deepEqual(users(), ['second']);
});

const storageWarning = '這一頁已登出，但瀏覽器的儲存空間無法寫入。棋聚若還開在其他分頁，請一併關閉。';

test('localStorage 和 sessionStorage 都被封鎖時仍能開啟、登入與登出，登出時提示一次', async t => {
    const { open, settle, users, alerts } = browser(t);
    const a = open({ blocked: true });
    await a.ready();
    assert.equal(a.states.at(-1), null);
    await a.login('first');
    assert.equal(a.states.at(-1), 'first');
    await a.logout();
    await settle();
    assert.equal(a.states.at(-1), null);
    assert.equal(a.current(), null);
    assert.equal(a.reloads, 1);
    assert.deepEqual(alerts, [storageWarning]);
    assert.deepEqual(users(), []);
});

test('共用儲存完全無法寫入時提示一次，兩頁都先斷線，新頁也不會恢復舊帳號', async t => {
    const { open, settle, users, alerts } = browser(t);
    const a = open(), b = open();
    await Promise.all([a.ready(), b.ready()]);
    await a.login('first');
    await settle();
    for (const tab of [a, b]) {
        assert.equal(tab.states.at(-1), 'first');
        await tab.connect();
        assert.equal(tab.closed, 0);
    }
    assert.deepEqual(users(), ['first']);
    // 只有甲頁的 setItem 失敗，removeItem 仍可刪除登入資料。
    a.blockWrites();
    await a.logout();
    await settle();
    assert.deepEqual(alerts, [storageWarning]);
    for (const tab of [a, b]) {
        assert.equal(tab.states.at(-1), null);
        assert.equal(tab.current(), null);
        assert.equal(tab.opened, 1);
        assert.equal(tab.closed, 1);
        assert.ok(!tab.actions.includes('unauth'));
        assert.equal(tab.reloads, tab === a ? 1 : 0);
    }
    assert.deepEqual(users(), []);
    const fresh = open();
    await fresh.ready();
    assert.equal(fresh.states.at(-1), null);
    assert.equal(fresh.current(), null);
});
