// Run against Vite with VITE_DB_EMULATOR_PORT set. Never enter an ID on a live site.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const output = 'tests/.build/screens';
await mkdir(output,{recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true});
const url = 'http://127.0.0.1:5390/chess/';
const stamp = Date.now().toString(36);
const desktop = {width:1280,height:800};
const phone = {width:390,height:844};
const errors = [];
const btn = (p,name) => p.getByRole('button',{name,exact:true});
const shot = (page,name) => page.screenshot({path:output+'/'+name+'.jpg', quality:86, animations:'disabled'});
async function player(id, viewport=desktop) {
    const page = await browser.newPage({viewport});
    page.setDefaultTimeout(8500);
    page.on('pageerror', e => {errors.push(e);console.error(id,e.message)});
    page.on('console', m => {if(m.type()==='error') console.error(id,m.text().slice(0,300))});
    if (id==='host') {
        // Break just the emulator socket, keeping the dev server connected.
        let interrupted = false;
        let socket;
        await page.routeWebSocket(/^ws:\/\/127[.]0[.]0[.]1:\d+\/[.]ws/, ws => {
            if (interrupted) { void ws.close(); return; }
            socket = ws;
            ws.connectToServer();
        });
        page.drop = async () => {
            assert.ok(socket);
            interrupted=true;
            await page.context().setOffline(true);
            await socket.close();
        };
        page.restore = async () => {
            interrupted=false;
            await page.context().setOffline(false);
        };
    }
    await page.goto(url);
    await page.locator('[data-emulator]').waitFor();
    if (id==='solo0' || id==='solo1') {
        await shot(page,'home-'+id);
        await btn(page,'玩法說明').click();
        await btn(page.getByRole('dialog'),'知道了').click();
        await btn(page,'五子棋').click();
        await page.keyboard.press('Escape');
        await page.getByLabel('玩家 ID').fill('bot_invalid');
        await btn(page,'進入大廳').click();
        await page.getByRole('alert').waitFor();
    }
    await page.getByLabel('玩家 ID').fill(id+stamp);
    await btn(page,'進入大廳').click();
    await page.getByRole('heading',{name:'遊戲大廳'}).waitFor();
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
        await btn(a,'回到房間').click();
        await btn(a,'離開房間').click();
        await btn(a,'登出').click();
        await btn(a,'進入大廳').waitFor();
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
        takeover=await player('east');
        await btn(a,'在這裡繼續').waitFor();
        await shot(a,'session');
        await btn(a,'在這裡繼續').click();
        await btn(takeover,'換個 ID 登入').click();
        await btn(a,'建立房間').waitFor();
        await btn(takeover,'進入大廳').waitFor();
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
    if (!process.env.SOLO_ONLY) { await multiplayer(); await waitingRoom(); }
    if (!process.env.MULTI_ONLY) for (let i=Number(process.env.SOLO_START || 0);i<games.length;i+=2) await Promise.all([solo(i),solo(i+1)]);
    assert.deepEqual(errors,[]);
} finally { await browser.close(); }
