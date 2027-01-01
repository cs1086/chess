import assert from 'node:assert/strict';
import { emulator, port } from './emulator.mjs';

export const ui = emulator('demo-chess-ui');
export const url = 'http://127.0.0.1:5390/chess/';
export const loginButton = '使用 Google 登入';
const accounts = new Map();
const key = 'chess_emulator_uid';

export async function landing(page) {
    await page.goto(url);
    await page.locator('[data-emulator="' + port + '"]').waitFor();
    assert.equal(await page.getByRole('button', { name: '排行榜' }).count(), 0);
}

export async function startLogin(page) {
    await page.getByRole('button', { name: loginButton, exact: true }).click();
    await page.getByLabel('玩家 ID').waitFor();
    await page.getByText('玩家 ID 取好後就不能更改。').waitFor();
}

// 已取名的帳號可能直接回到房間，由呼叫端確認目的地。
export async function resumeAccount(page, id) {
    const uid = accounts.get(id);
    assert.ok(uid);
    await page.evaluate(([key, uid]) => localStorage.setItem(key, uid), [key, uid]);
    await page.reload();
}

export async function signIn(page, id, beforeRegister) {
    await landing(page);
    if (accounts.has(id)) {
        await resumeAccount(page, id);
    } else {
        await startLogin(page);
        const fresh = await page.evaluate(key => localStorage.getItem(key), key);
        assert.ok(fresh);
        if (id === '人馬王') await ui.admin('v2/reserved/' + id, fresh);
        await beforeRegister?.();
        await page.getByLabel('玩家 ID').fill(id);
        await page.getByRole('button', { name: '進入大廳', exact: true }).click();
        accounts.set(id, fresh);
    }
    await page.getByRole('heading', { name: '遊戲大廳' }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('chess_userId')), null);
}

// 登入後重載大廳，讓 SDK 從初始化起就遇到儲存封鎖。只保留模擬器的登入資料。
export async function blockGameStorage(page) {
    await page.addInitScript(uidKey => {
        for (const method of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) {
            const original = Storage.prototype[method];
            Storage.prototype[method] = function (...args) {
                if (this === localStorage && args[0] === uidKey) return original.apply(this, args);
                throw new DOMException('Storage disabled', 'SecurityError');
            };
        }
    }, key);
    await page.reload();
    await page.getByRole('heading', { name: '遊戲大廳' }).waitFor();
}

// 中斷頁面和模擬器兩端，讓 onDisconnect 確實執行。重連時再放行新的連線。
export async function controlConnection(page) {
    let offline = false;
    let client, server;
    await page.routeWebSocket(/^ws:\/\/127[.]0[.]0[.]1:\d+\/[.]ws/, ws => {
        if (offline) { void ws.close(); return; }
        client = ws;
        server = ws.connectToServer();
    });
    page.drop = async () => {
        assert.ok(client && server);
        offline = true;
        await page.context().setOffline(true);
        await Promise.all([client.close(), server.close()]);
    };
    page.restore = async () => {
        offline = false;
        await page.context().setOffline(false);
    };
}
