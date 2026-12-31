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

export async function signIn(page, id, beforeRegister) {
    await landing(page);
    const uid = accounts.get(id);
    if (uid) {
        // 第二台裝置以相同 uid 連線，不重新取名。
        await page.evaluate(([key, uid]) => localStorage.setItem(key, uid), [key, uid]);
        await page.reload();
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
