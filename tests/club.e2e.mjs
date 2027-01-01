import { playStep } from './playStep.mjs';
// Run against Vite with VITE_DB_EMULATOR_PORT set. Never enter an ID on a live site.
import { ui, url, signIn, resumeAccount, landing, loginButton, startLogin, controlConnection } from './login.mjs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const output = 'tests/.build/screens';
await mkdir(output,{recursive:true});
await ui.reset();
const browser = await chromium.launch({channel:'chrome',headless:true});
const stamp = Date.now().toString(36);
const desktop = {width:1280,height:800};
const phone = {width:390,height:844};
const errors = [];
const btn = (p,name) => p.getByRole('button',{name,exact:true});
const shot = (page,name) => page.screenshot({path:output+'/'+name+'.jpg', quality:86, animations:'disabled'});
async function loginFlow() {
    for (const viewport of [desktop, phone]) {
        const p = await browser.newPage({ viewport });
        try {
            await landing(p);
            await shot(p, 'login-' + viewport.width);
            await btn(p, '玩法說明').click();
            await btn(p.getByRole('dialog'), '知道了').click();
            await btn(p, '五子棋').click();
            await p.getByRole('dialog', { name: /五子棋/ }).waitFor();
            await p.keyboard.press('Escape');
            await startLogin(p);
            await shot(p, 'id-' + viewport.width);
            assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await p.getByLabel('玩家 ID').fill('bot_invalid');
            await btn(p, '進入大廳').click();
            await p.getByRole('alert').waitFor();
            await p.getByLabel('玩家 ID').fill('人馬王');
            await btn(p, '進入大廳').click();
            await p.getByText('這個 ID 已經有人使用，或是保留給別人，請換一個').waitFor();
            await btn(p, '登出並切換 Google 帳號').click();
            await btn(p, loginButton).waitFor();
            await startLogin(p);
        } finally { await p.close(); }
    }
    for (const ua of ['Line/14.0', 'FBAN/FBIOS', 'Messenger', 'Instagram', 'MicroMessenger', 'Android 13; wv)']) {
        const p = await browser.newPage({ viewport: phone, userAgent: 'Mobile ' + ua });
        try {
            await landing(p);
            await p.getByText(/內建瀏覽器無法使用/).waitFor();
            assert.equal(await btn(p, loginButton).count(), 0);
            assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            if (ua.startsWith('Line')) {
                const href = await p.getByRole('link').getAttribute('href');
                assert.equal(href, url + '?openExternalBrowser=1');
                await shot(p, 'line');
            } else {
                await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
                await btn(p, '複製網址').click();
                await btn(p, '已複製網址').waitFor();
                assert.equal(await p.evaluate(() => navigator.clipboard.readText()), url);
            }
        } finally { await p.close(); }
    }
    for (const interrupted of [false, true]) await tabLogout(interrupted);
    await offlineLogout();
    await hiddenTab();
    await fullSessionTakeover();
    await deniedLeave();
    console.log('登入、取名、保留名稱、跨分頁與離線登出、背景分頁、分頁儲存已滿時換裝置、內建瀏覽器和 390px 手機檢查通過');
}

async function waitOffline(id) {
    // 登入畫面可先顯示，斷線登記稍後才會反映在伺服器。
    const deadline = Date.now() + 8500;
    while (await ui.admin('v2/users/' + id + '/isOnline') !== false) {
        assert.ok(Date.now() < deadline, id + ' 未離線');
        await new Promise(resolve => setTimeout(resolve, 50));
    }
}

async function openRoom(page, id) {
    await btn(page, '五子棋').click();
    await btn(page.getByRole('dialog'), '建立房間').click();
    await btn(page, '離開房間').waitFor();
    const members = await ui.admin('v2/members');
    const room = Object.keys(members).find(r => members[r][id]?.role === 'player');
    assert.ok(room);
    return room;
}

async function checkSeat(room, id) {
    assert.equal(await ui.admin('v2/rooms/' + room + '/hostId'), id);
    assert.equal(await ui.admin('v2/members/' + room + '/' + id + '/role'), 'player');
}

async function clearRoom(room) {
    if (!room) return;
    await ui.admin('v2/members/' + room, null);
    await ui.admin('v2/rooms/' + room, null);
}

async function deniedLeave() {
    const page = await browser.newPage({ viewport: desktop });
    const id = 'leave' + stamp;
    let room, attempts = 0;
    page.on('pageerror', error => errors.push(error));
    page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
        if (room && payload.toString().includes('"members/' + room + '/' + id + '":null')) attempts++;
    }));
    try {
        await signIn(page, id);
        room = await openRoom(page, id);
        const account = 'v2/accounts/' + await page.evaluate(() => localStorage.getItem('chess_emulator_uid'));
        // 暫用房外身分，保留大廳讀權，讓模擬器逐次拒絕離房寫入。
        await ui.admin(account, '旁人');
        try {
            await btn(page, '離開房間').click();
            await page.getByText('牌局已變更，請重新確認是否離開', { exact: true }).waitFor();
            assert.equal(attempts, 5);
            await btn(page, '離開房間').waitFor();
            await checkSeat(room, id);
        } finally { await ui.admin(account, id); }
        await btn(page, '離開房間').click();
        await btn(page, '建立房間').waitFor();
        assert.equal(attempts, 6);
        assert.equal(await ui.admin('v2/rooms/' + room), null);
        assert.equal(await ui.admin('v2/members/' + room), null);
    } finally {
        await page.close();
        await clearRoom(room);
    }
}

async function tabLogout(interrupted) {
    const context = await browser.newContext({ viewport: phone });
    const id = (interrupted ? 'tab' : 'live') + stamp;
    let room;
    try {
        const first = await context.newPage();
        await signIn(first, id);
        const second = await context.newPage();
        await second.goto(url);
        await btn(second, '登出').waitFor();
        await btn(first, '在這裡繼續').waitFor();
        if (interrupted) room = await openRoom(second, id);
        assert.equal(await ui.admin('v2/users/' + id + '/isOnline'), true);
        for (const page of [first, second]) await page.evaluate(() => { window.beforeLogout = true; });
        if (interrupted) await btn(first, '登出並切換 Google 帳號').click();
        else await btn(second, '登出').click();
        for (const page of [first, second]) {
            await btn(page, loginButton).waitFor();
            assert.equal(await page.evaluate(() => window.beforeLogout), true, '登出時不應重新載入');
        }
        await waitOffline(id);
        if (room) await checkSeat(room, id);
        // 不論哪一頁登出，被接手的那一頁再登入時都能直接回到大廳或原房間。
        await second.close();
        await resumeAccount(first, id);
        await btn(first, room ? '離開房間' : '登出').waitFor();
    } finally {
        await context.close();
        await clearRoom(room);
    }
}

async function offlineLogout() {
    const id = 'away' + stamp;
    const first = await browser.newPage({ viewport: phone });
    const second = await browser.newPage({ viewport: desktop });
    let room;
    try {
        await controlConnection(first);
        await signIn(first, id);
        room = await openRoom(first, id);
        const path = 'v2/users/' + id;
        const original = await ui.admin(path + '/sessionId');
        await first.drop();
        await first.getByRole('heading', { name: '正在重新連線' }).waitFor();
        await waitOffline(id);
        await landing(second);
        await resumeAccount(second, id);
        await btn(second, '離開房間').waitFor();
        const active = await ui.admin(path + '/sessionId');
        assert.ok(active && active !== original);
        await btn(first, '回到登入頁').click();
        await btn(first, loginButton).waitFor();
        await first.restore();
        await first.waitForFunction(() => navigator.onLine);
        // 給舊連線一次重連機會，再核對新裝置的工作階段和原來的房間。
        await first.waitForTimeout(1000);
        await btn(first, loginButton).waitFor();
        await btn(second, '離開房間').waitFor();
        await checkSeat(room, id);
        const profile = await ui.admin(path);
        assert.equal(profile.sessionId, active);
        assert.equal(profile.isOnline, true);
    } finally {
        await first.close();
        await second.close();
        await clearRoom(room);
    }
}

async function hiddenTab() {
    const context = await browser.newContext({ viewport: desktop });
    const id = 'hidden' + stamp;
    try {
        const first = await context.newPage();
        await signIn(first, id);
        await btn(first, '登出').click();
        await btn(first, loginButton).waitFor();
        await waitOffline(id);
        const second = await context.newPage();
        await second.addInitScript(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        });
        await landing(second);
        await first.bringToFront();
        // 兩頁都在登入畫面，第一頁登入已經取好 ID 的帳號。
        await Promise.all([second.waitForEvent('load'), resumeAccount(first, id)]);
        await btn(first, '登出').waitFor();
        await second.getByRole('heading', { name: '正在連線', exact: true }).waitFor();
        const path = 'v2/users/' + id + '/sessionId';
        const original = await ui.admin(path);
        await second.waitForTimeout(300);
        assert.ok(await btn(first, '登出').isVisible());
        assert.equal(await ui.admin(path), original);
        const changeVisibility = value => second.evaluate(value => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value });
            document.dispatchEvent(new Event('visibilitychange'));
        }, value);
        await changeVisibility('visible');
        await btn(second, '登出').waitFor();
        await btn(first, '在這裡繼續').waitFor();
        const active = await ui.admin(path);
        assert.ok(active && active !== original);
        await changeVisibility('hidden');
        await second.waitForTimeout(300);
        assert.ok(await btn(second, '登出').isVisible());
        assert.equal(await ui.admin(path), active);
        assert.equal(await ui.admin('v2/users/' + id + '/isOnline'), true);
    } finally { await context.close(); }
}

async function fullSessionTakeover() {
    const id = 'full' + stamp;
    const path = 'v2/users/' + id;
    const kicked = page => page.getByRole('heading', { name: '已在其他裝置登入' });
    const first = await browser.newPage({ viewport: desktop });
    first.setDefaultTimeout(8500);
    first.on('pageerror', error => errors.push(error));
    let second;
    try {
        // 只讓舊裝置的分頁儲存寫滿，重新載入後仍可從本機儲存恢復同一個帳號。
        await first.addInitScript(() => {
            const setItem = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (this === sessionStorage) {
                    if (key === 'chess_session_kicked') window.kickWriteFailed = true;
                    throw new DOMException('Storage full', 'QuotaExceededError');
                }
                return setItem.call(this, key, value);
            };
        });
        await signIn(first, id);
        const original = await ui.admin(path + '/sessionId');
        second = await player('full');
        const active = await ui.admin(path + '/sessionId');
        assert.ok(active && active !== original);
        await first.bringToFront();
        await kicked(first).waitFor();
        // 留時間給可能的自動重載和重新上線，再確認連線仍屬於新裝置。
        await first.waitForTimeout(500);
        assert.equal(await first.evaluate(() => window.kickWriteFailed), true);
        assert.ok(await kicked(first).isVisible());
        assert.ok(await btn(second, '登出').isVisible());
        const profile = await ui.admin(path);
        assert.equal(profile.sessionId, active);
        assert.equal(profile.isOnline, true);

        await btn(first, '在這裡繼續').click();
        await btn(first, '登出').waitFor();
        await kicked(second).waitFor();
        const resumed = await ui.admin(path);
        assert.ok(resumed.sessionId && resumed.sessionId !== active);
        assert.equal(resumed.isOnline, true);
    } finally {
        await first.close();
        await second?.close();
    }
}

async function player(id, viewport=desktop) {
    const page = await browser.newPage({viewport});
    page.setDefaultTimeout(8500);
    page.on('pageerror', e => {errors.push(e);console.error(id,e.message)});
    page.on('console', m => {if(m.type()==='error') console.error(id,m.text().slice(0,300))});
    if (id==='host') await controlConnection(page);
    await signIn(page, id + stamp);
    return page;
}
const games=['中國暗棋','象棋','五子棋','圍棋','陸軍棋','西洋棋','大老二','牌七','梭哈','台灣麻將'];
async function solo(i) {
    const p=await player('solo'+i,i===1?phone:desktop);
    let watcher;
    try {
        if (i<2) await shot(p,'lobby'+i);
        await p.getByLabel('篩選遊戲').selectOption('go');
        await p.getByLabel('搜尋房間').fill('impossible_'+stamp);
        assert.equal(await p.getByRole('article').count(),0);
        await p.getByLabel('搜尋房間').clear();
        await btn(p,games[i]).click();
        const modal = p.getByRole('dialog');
        assert.equal(await modal.getByLabel('開放觀戰').isChecked(), false);
        const clocks = modal.locator('option:checked').filter({hasText:'不計時'});
        assert.equal(await clocks.count(), i===4 ? 2 : 1, games[i]);
        await modal.getByLabel('開放觀戰').check();
        await modal.getByLabel('電腦補位').check();
        if (i===8 || i===1) await shot(p,'create'+i);
        await btn(modal,'建立房間').click();
        await btn(p,'開始遊戲').waitFor();
        if(i<2 || i===8) await shot(p,'room'+i);
        await btn(p,'開始遊戲').click();
        const stage=p.locator(i<6?'.bg-stage':'.mj-stage');
        await stage.waitFor();
        await p.setViewportSize(desktop);
        assert.equal(await stage.locator('.bg-clock, .ar-countdown, [style*="mj-ring"], [style*="mj-bar"]').count(), 0, games[i]);
        await shot(p,'game'+i);
        await p.setViewportSize(phone);
        await p.reload();
        await stage.waitFor();
        await shot(p,'phone'+i);
        await btn(p,'規則').click();
        await p.getByRole('dialog').waitFor();
        await shot(p,'rules'+i);
        await p.keyboard.press('Escape');
        await p.getByRole('dialog').waitFor({state:'hidden'});

        watcher = await player('eye'+i);
        const row = watcher.getByRole('article').filter({hasText:'solo'+i+stamp});
        await row.getByRole('button',{name:/觀戰/}).click();
        const spectatorStage = watcher.locator(i<6?'.bg-stage':'.mj-stage');
        await spectatorStage.waitFor();
        await watcher.reload();
        await spectatorStage.waitFor();
        await watcher.getByText(/觀戰中/).first().waitFor();
        await shot(watcher,'watch'+i);
        if (i<6) {
            assert.equal(await btn(watcher,'認輸').count(),0);
            await btn(watcher,'離開觀戰').first().click();
        } else {
            await btn(watcher,'離開').click();
            await btn(watcher.getByRole('alertdialog'),'離開').click();
        }
        await row.waitFor();
        await stage.waitFor();
        await playStep(p, 'solo' + i + stamp);
        console.log(games[i], '開局、恢復、規則、觀戰重連與退出成功');
    } catch(e) {
        await shot(p,'err'+i);
        if (watcher) {
            await shot(watcher,'watchErr'+i);
            console.error((await watcher.locator('body').innerText()).slice(0,300));
        }
        console.error((await p.locator('body').innerText()).slice(0,480));
        throw e;
    } finally { await watcher?.close(); await p.close(); }
}

async function multiplayer() {
    const [a,b,c] = await Promise.all([player('host'),player('guest'),player('watch',phone)]);
    const room = p => p.getByRole('article').filter({hasText:'host'+stamp});
    const password = async (p, watch, value='2468') => {
        await room(p).getByRole('button',{name:watch?/觀戰/:/加入房間/}).click();
        const dialog=p.getByRole('dialog');
        await dialog.getByLabel('房間密碼').fill(value);
        await btn(dialog,watch?'進入觀戰':'加入房間').click();
    };
    try {
        await btn(a,'五子棋').click();
        const form = a.getByRole('dialog');
        await form.getByLabel('開放觀戰').check();
        await form.getByLabel('時間').selectOption('std');
        await form.getByLabel(/房間密碼/).fill('2468');
        await btn(form,'建立房間').click();
        await password(b,false,'1234');
        await b.getByText('密碼錯誤').waitFor();
        await password(b,false);
        await b.getByText(/兩次輸入密碼/).waitFor();
        await b.waitForTimeout(2100);
        await password(b,false);
        await password(c,true);
        await c.getByText('你正在觀戰').waitFor();
        await c.getByLabel('聊天訊息').fill('一起玩');
        await btn(c,'傳送訊息').click();
        await a.getByText('一起玩').waitFor();
        await btn(b,'準備').click();
        assert.equal(await b.getByText('密碼錯誤').count(),0);
        await btn(a,'開始遊戲').click();
        for (const p of [a,b,c]) await p.locator('.gm-board').waitFor();
        await a.locator('.bg-clock').first().waitFor();
        assert.equal(await btn(c,'認輸').count(),0);
        const [first,second] = await a.locator('.gm-layer.is-live').count() ? [a,b] : [b,a];
        await first.locator('.gm-layer.is-live').click();
        for (const p of [a,b,c]) await p.locator('.gm-stone').waitFor();
        await a.drop();
        await a.getByText('正在重新連線').waitFor();
        await shot(a,'offline');
        await a.restore();
        await a.getByText('正在重新連線').waitFor({state:'hidden', timeout:18000});
        await a.locator('.gm-stone').waitFor();
        await c.reload();
        await c.locator('.gm-stone').waitFor();
        assert.equal(await btn(c,'認輸').count(),0);
        await shot(c,'spectator');
        await btn(c,'離開觀戰').first().click();
        await room(c).waitFor();
        await btn(first,'悔棋').click();
        await btn(second,'同意').click();
        await first.locator('.gm-stone').waitFor({state:'detached'});
        await c.waitForTimeout(2100);
        await password(c,true);
        await c.locator('.gm-board').waitFor();
        await btn(a,'認輸').click();
        await btn(a.getByRole('alertdialog'),'認輸').click();
        await c.getByRole('dialog').waitFor();
        assert.equal(await btn(c,'再來一盤').count(),0);
        await shot(b,'result');
        await btn(a,'再來一盤').click();
        await btn(b,'再來一盤').click();
        for (const p of [a,b,c]) await p.getByText('第 2 盤',{exact:true}).waitFor({state:'attached'});
        await btn(c,'離開觀戰').first().click();
        await btn(b,'離開').click();
        await btn(b,'認輸並離開').click();
        await btn(b,'建立房間').waitFor();
        await btn(a,'回到房間').click();
        await btn(a,'離開房間').click();
        await btn(a,'登出').click();
        await btn(a,loginButton).waitFor();
        console.log('密碼、入座、聊天、觀戰、落子、斷線後自動重連、悔棋、離開、再戰與登出成功');
    } catch(e) {
        for(const [i,p] of [a,b,c].entries()) {
            await shot(p,'error'+i);
            console.error((await p.locator('body').innerText()).slice(0,350));
        }
        throw e;
    } finally { await Promise.all([a,b,c].map(p=>p.close())); }
}
async function waitingRoom() {
    const [a,b,c] = await Promise.all([player('east'),player('west'),player('south',phone)]);
    const row = p => p.getByRole('article').filter({hasText:'east'+stamp});
    let takeover;
    try {
        await btn(a,'大老二').click();
        const form = a.getByRole('dialog');
        assert.equal(await form.getByLabel('開放觀戰').isChecked(), false);
        await btn(form,'建立房間').click();
        await btn(row(b),'加入房間').click();
        await btn(b,'準備').click();
        await btn(b,'取消準備').waitFor();
        await shot(a,'waiting');
        await a.getByLabel('對手').selectOption('bot');
        await btn(b,'準備').waitFor();
        await btn(a,'請出 west'+stamp).click();
        await btn(a,'確認請出').click();
        await b.getByText('你已被房主請出房間').waitFor();
        await btn(row(b),'加入房間').click();
        await btn(b,'準備').click();
        await btn(a,'開始遊戲').click();
        await btn(row(c),'未開放觀戰').waitFor();
        assert.equal(await row(c).getByRole('button',{name:/觀戰/}).isDisabled(),true);
        for (const p of [a,b]) await p.locator('.mj-stage').waitFor();
        await btn(a,'離開').click();
        await btn(a.getByRole('alertdialog'),'離開').click();
        await btn(a,'建立房間').waitFor();
        await btn(b,'離開').click();
        await btn(b.getByRole('alertdialog'),'離開').click();
        await btn(b,'開始遊戲').waitFor();
        await btn(b,'離開房間').click();
        await btn(b,'建立房間').waitFor();
        await btn(c,'排行榜').click();
        // 排行榜僅列前十名，重跑時測試玩家可能已不在榜上。
        await c.getByRole('dialog').locator('tbody tr').first().waitFor();
        assert.ok(await c.locator('tbody tr').count() <= 10);
        await c.keyboard.press('Escape');
        const path = 'v2/users/east' + stamp + '/sessionId';
        await a.evaluate(() => { window.beforeTakeover = true; });
        takeover=await player('east');
        await btn(a,'在這裡繼續').waitFor();
        assert.equal(await a.evaluate(() => window.beforeTakeover), true, '被接手時不應重新載入');
        const active = await ui.admin(path);
        await a.reload();
        await a.getByRole('heading', { name: '已在其他裝置登入' }).waitFor();
        assert.equal(await ui.admin(path), active);
        await shot(a,'session');
        await btn(a,'在這裡繼續').click();
        await btn(takeover,'登出並切換 Google 帳號').click();
        await btn(a,'建立房間').waitFor();
        await btn(takeover,loginButton).waitFor();
        console.log('設定後重置準備、請出玩家、禁止觀戰、房主移交、排行榜和換裝置通過');
    } catch(e) {
        for(const [i,p] of [a,b,c].entries()) {
            await shot(p,'roomErr'+i);
            console.error((await p.locator('body').innerText()).slice(0,350));
        }
        throw e;
    } finally {
        await takeover?.close();
        await Promise.all([a,b,c].map(p=>p.close()));
    }
}

try {
    if (!process.env.MULTI_ONLY) await loginFlow();
    if (!process.env.SOLO_ONLY) { await multiplayer(); await waitingRoom(); }
    if (!process.env.MULTI_ONLY) for (let i=Number(process.env.SOLO_START || 0);i<games.length;i++) await solo(i);
    assert.deepEqual(errors,[]);
} finally { await browser.close(); }
