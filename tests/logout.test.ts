import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { coordinateLogout } from '../src/firebase/logout.ts';

function scenario() {
    const name = crypto.randomUUID();
    const calls: string[] = [];
    const record = (step: string) => async () => { calls.push(step); };
    const source = coordinateLogout(name, record('登出'));
    return { name, calls, record, source };
}

// 保留真正的分頁訊息傳遞，收到回報後才推進模擬時間。
function reports(t: TestContext, name: string, field: 'started' | 'finished', count = 1) {
    const channel = new BroadcastChannel(name);
    t.after(() => channel.close());
    const tabs = new Set<string>();
    return new Promise<void>(resolve => {
        channel.onmessage = ({ data }) => {
            if (typeof data?.[field] !== 'string') return;
            tabs.add(data.tab);
            if (tabs.size === count) resolve();
        };
    });
}

test('跨分頁登出等到每頁收尾，連點只執行一次，其他帳號不受影響', async t => {
    const { name, calls, record, source } = scenario();
    const slow = coordinateLogout(name, record('其他頁登出'));
    const separate = coordinateLogout(name + '-other', record('其他帳號登出'));
    t.after(source.handleLogoutRequests(record('本頁')));
    t.after(slow.handleLogoutRequests(async () => {
        await delay(450);
        calls.push('另一頁');
    }));
    t.after(separate.handleLogoutRequests(record('其他帳號')));
    await Promise.all([source.requestLogout(), source.requestLogout()]);
    assert.deepEqual(calls, ['本頁', '另一頁', '登出']);
});

test('單一分頁完成後只保留 300 毫秒的回報時間', { timeout: 2000 }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { name, calls, record, source } = scenario();
    t.after(source.handleLogoutRequests(record('本頁')));
    const finished = reports(t, name, 'finished');
    const done = source.requestLogout();
    await finished;
    t.mock.timers.tick(299);
    await nextTurn();
    assert.deepEqual(calls, ['本頁']);
    t.mock.timers.tick(1);
    await done;
    assert.deepEqual(calls, ['本頁', '登出']);
});

for (const sameTab of [true, false]) {
    test('等候登出時才載入的' + (sameTab ? '發起分頁' : '其他分頁') + '也會先收尾', async t => {
        const { name, calls, record, source } = scenario();
        const late = sameTab ? source : coordinateLogout(name, record('其他頁登出'));
        if (!sameTab) t.after(source.handleLogoutRequests(record('本頁')));
        const done = source.requestLogout();
        await delay(50);
        t.after(late.handleLogoutRequests(async () => {
            await delay(350);
            calls.push('晚到');
        }));
        await done;
        assert.deepEqual(calls, sameTab ? ['晚到', '登出'] : ['本頁', '晚到', '登出']);
    });
}

test('沒有玩家分頁回應時等一秒再登出', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { calls, source } = scenario();
    const done = source.requestLogout();
    t.mock.timers.tick(999);
    await nextTurn();
    assert.deepEqual(calls, []);
    t.mock.timers.tick(1);
    await done;
    assert.deepEqual(calls, ['登出']);
});

test('不支援 BroadcastChannel 時先完成本頁收尾', async t => {
    const original = globalThis.BroadcastChannel;
    t.after(() => { globalThis.BroadcastChannel = original; });
    Reflect.set(globalThis, 'BroadcastChannel', undefined);
    const { calls, record, source } = scenario();
    t.after(source.handleLogoutRequests(record('本頁')));
    await source.requestLogout();
    assert.deepEqual(calls, ['本頁', '登出']);
});

test('發起頁中途關閉，仍在的分頁自行登出，已卸載的分頁取消計時', { timeout: 2000 }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { name, calls, record, source } = scenario();
    const removed = coordinateLogout(name, record('已卸載'));
    t.after(source.handleLogoutRequests(async () => {}));
    const stop = removed.handleLogoutRequests(async () => {});
    t.after(stop);
    const finished = reports(t, name, 'finished', 2);
    const sender = new BroadcastChannel(name);
    sender.postMessage({ request: crypto.randomUUID() });
    sender.close();
    await finished;
    stop();
    t.mock.timers.tick(6499);
    assert.deepEqual(calls, []);
    t.mock.timers.tick(1);
    assert.deepEqual(calls, ['登出']);
});

test('分頁開始後未完成，整體最多等六秒', { timeout: 2000 }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { name, calls, source } = scenario();
    t.after(source.handleLogoutRequests(() => new Promise<void>(() => {})));
    const started = reports(t, name, 'started');
    const done = source.requestLogout();
    await started;
    await nextTurn();
    t.mock.timers.tick(5999);
    await nextTurn();
    assert.deepEqual(calls, []);
    t.mock.timers.tick(1);
    await done;
    assert.deepEqual(calls, ['登出']);
});
