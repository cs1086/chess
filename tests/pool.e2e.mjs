import { ui, url, signIn, landing, loginButton, controlConnection, blockGameStorage } from './login.mjs';
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

await ui.reset();
const browser = await chromium.launch({channel:'chrome',headless:true});
const output = 'tests/.build/screens';
await mkdir(output, {recursive:true});
const run = Date.now().toString(36);
const phone = {width:390,height:844};
const landscape = {width:844,height:390};
const desktop = {width:1280,height:800};
const errors = [];
const btn = (p,name) => p.getByRole('button',{name,exact:true});
const screen = (p,name) => p.screenshot({path:output+'/pool'+name+'.jpg',quality:88,animations:'disabled'});
const surface = p => p.locator('.pool-surface');
const order = (p,n) => p.locator('.pool-turn').getByText(new RegExp('第 '+n+' 桿')).waitFor({state:'attached'});
const balls = p => p.locator('[data-ball]').evaluateAll(nodes => nodes.map(n => n.getAttribute('transform').split(' rotate')[0]));
const shoot = p => btn(p,'出桿').click();
const weak = p => p.getByRole('slider',{name:'力道'}).press('Home');

async function home(viewport, name) {
    const p = await browser.newPage({viewport});
    p.setDefaultTimeout(12000);
    p.on('pageerror', e => { errors.push(e); console.error(e.message); });
    if (name === 'rack') await controlConnection(p);
    if (name) await signIn(p, name + run);
    else await landing(p);
    return p;
}

async function tablePoint(p,x,y) {
    const rect = await surface(p).boundingBox();
    const portrait = rect.width<rect.height;
    x=(x+60)/1120;
    y=(y+60)/620;
    await p.mouse.click(rect.x+rect.width*(portrait?1-y:x),rect.y+rect.height*(portrait?x:y));
}

function headerLayout(p) {
    return p.locator('.pool-header').evaluate(async header => {
        await document.fonts.ready;
        const viewport = document.documentElement;
        const wrapped = [...header.querySelectorAll('button')].filter(button => {
            const text = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
            const lines = new Set();
            const range = document.createRange();
            while (text.nextNode()) {
                range.selectNodeContents(text.currentNode);
                for (const rect of range.getClientRects()) {
                    if (rect.width > 0 && rect.height > 0) lines.add(Math.round(rect.top));
                }
            }
            return lines.size > 1;
        }).map(button => button.textContent.trim());
        const main = header.closest('main');
        const title = document.createRange();
        title.selectNode(header.querySelector('h1').lastChild);
        return {
            wrapped,
            headerOverflow:header.scrollWidth - header.clientWidth,
            pageOverflow:Math.max(viewport.scrollWidth - viewport.clientWidth, main.scrollWidth - main.clientWidth),
            titleWidth:title.getBoundingClientRect().width,
        };
    });
}

async function local() {
    const p = await home(phone);
    await btn(p,'撞球').click();
    await btn(p,'單機試打').click();
    await surface(p).waitFor();
    await screen(p,'Local');
    await weak(p);
    await shoot(p);
    await order(p,3);
    await btn(p,'同機雙人').click();
    await btn(p,'重新開局').click();
    await order(p,1);
    await weak(p);
    await shoot(p);
    await btn(p,'移動白球').waitFor();
    await p.getByText('玩家二 擊球').waitFor();
    await p.setViewportSize(landscape);
    await screen(p,'Wide');
    await btn(p,'離開').click();
    await btn(p.getByRole('dialog'),'離開').click();
    await btn(p,loginButton).waitFor();
    for (const width of [320,390,391,393]) {
        await p.setViewportSize({...phone,width});
        await p.goto(url+'?practice=pool');
        const layout = await headerLayout(p);
        assert.deepEqual(layout.wrapped, [], `${width}px 標題列按鈕斷行`);
        assert.equal(layout.headerOverflow, 0, `${width}px 標題列橫向溢出`);
        assert.equal(layout.pageOverflow, 0, `${width}px 頁面橫向溢出`);
        if (width === 393) assert.ok(layout.titleWidth > 0, `${width}px 應顯示美式撞球標題`);
    }
    await btn(p,'同機雙人').waitFor();
    await btn(p,'離開').click();
    await btn(p.getByRole('dialog'),'離開').click();
    await btn(p,loginButton).waitFor();
    await p.close();
    console.log('單機電腦出桿、同機輪流與橫向操作通過');
}

async function computer() {
    const p = await home(desktop,'cpu');
    await blockGameStorage(p);
    await btn(p,'撞球').click();
    const modal = p.getByRole('dialog');
    await modal.getByLabel('電腦補位').check();
    await btn(modal,'建立房間').click();
    await btn(p,'開始遊戲').click();
    await surface(p).waitFor();
    const angle = p.locator('.pool-aim span');
    const before = await angle.innerText();
    await btn(p,'順時針微調').click();
    assert.notEqual(await angle.innerText(), before);
    await weak(p);
    await shoot(p);
    await order(p,3);
    await btn(p,'離開').click();
    await btn(p,'認輸並離開').click();
    await btn(p,'建立房間').waitFor();
    await p.close();
    console.log('網站儲存被封鎖時，線上撞球瞄準、出桿與電腦回擊通過');
}

async function match() {
    const [a,b,c] = await Promise.all([home(desktop,'rack'),home(phone,'cue'),home(phone,'eye')]);
    const row = p => p.getByRole('article').filter({hasText:'rack'+run});
    await btn(a,'撞球').click();
    const watch = a.getByRole('dialog').getByLabel('開放觀戰');
    assert.equal(await watch.isChecked(), false);
    await watch.check();
    await btn(a.getByRole('dialog'),'建立房間').click();
    await btn(row(b),'加入房間').click();
    await btn(b,'準備').click();
    await btn(a,'開始遊戲').click();
    await surface(a).waitFor();
    await surface(b).waitFor();
    await row(c).getByRole('button',{name:/觀戰/}).click();
    await c.getByText('觀戰中').waitFor();
    const layout = await headerLayout(c);
    assert.deepEqual(layout.wrapped, [], `${phone.width}px 觀戰標題列按鈕斷行`);
    assert.equal(layout.headerOverflow, 0, `${phone.width}px 觀戰標題列橫向溢出`);
    assert.equal(layout.pageOverflow, 0, `${phone.width}px 觀戰頁面橫向溢出`);
    await screen(a,'Host');
    await screen(c,'Spect');
    await btn(c,'規則').click();
    await c.getByRole('dialog').waitFor();
    await c.keyboard.press('Escape');
    assert.equal(await btn(c,'出桿').count(),0);
    assert.equal(await btn(c,'認輸').count(),0);
    assert.equal(await btn(b,'出桿').count(),0);
    await tablePoint(a,250,100);
    await weak(a);
    await c.getByText('力道 5%').waitFor();
    const direction = await a.locator('.pool-aim span').innerText();
    await a.reload();
    await btn(a,'出桿').waitFor();
    assert.equal(await a.getByRole('slider',{name:'力道'}).inputValue(),'5');
    assert.equal(await a.locator('.pool-aim span').innerText(),direction);
    await shoot(a);
    await btn(b,'移動白球').waitFor();
    await order(c,2);
    await b.reload();
    await btn(b,'移動白球').click();
    await tablePoint(b,360,250);
    await btn(b,'確認位置').click();
    await tablePoint(b,750,250);
    const placed = await balls(b);
    await b.reload();
    await btn(b,'出桿').waitFor();
    await btn(b,'移動白球').waitFor();
    assert.deepEqual(await balls(b),placed);
    await screen(b,'Phone');
    await c.getByText('力道 48%').waitFor();
    await a.drop();
    await a.getByRole('heading',{name:'正在重新連線'}).waitFor();
    await shoot(b);
    await c.getByText('球滾動中').waitFor();
    await c.reload();
    await c.getByText('觀戰中').waitFor();
    await a.restore();
    await a.getByRole('dialog',{name:'連線狀態'}).waitFor({state:'hidden',timeout:20000});
    await Promise.all([a,b,c].map(p => order(p,3)));
    const snapshot = await balls(b);
    assert.ok(snapshot.length>0);
    assert.deepEqual(await balls(a),snapshot);
    assert.deepEqual(await balls(c),snapshot);
    await screen(a,'Next');
    await btn(c,'離開觀戰').click();
    await row(c).waitFor();
    await a.getByText('0 人觀戰').waitFor();
    await btn(b,'認輸').click();
    await btn(b.getByRole('dialog'),'認輸').click();
    await a.getByText('你贏了！').waitFor();
    await btn(a.getByRole('dialog'),'回到房間').click();
    await btn(b,'準備').click();
    await btn(a,'開始遊戲').click();
    await order(a,1);
    await btn(b,'離開').click();
    await btn(b,'認輸並離開').click();
    await btn(b,'建立房間').waitFor();
    await a.getByText('你贏了！').waitFor();
    await btn(a.getByRole('dialog'),'離開').click();
    await btn(a,'建立房間').waitFor();
    console.log('雙人對決、旁觀權限、即時力道、犯規與自由球、玩家斷線重連、觀戰重載、球位一致、退場與再戰通過');
    await c.close();
    await removedOpponent(a,b);
    await a.close();
    await b.close();
}

async function removedOpponent(a,b) {
    const host = 'rack' + run;
    await btn(a,'撞球').click();
    await btn(a.getByRole('dialog'),'建立房間').click();
    await btn(b.getByRole('article').filter({hasText:host}),'加入房間').click();
    await btn(b,'準備').click();
    await btn(a,'開始遊戲').click();
    await a.getByText('輪到你開球').waitFor();
    await surface(b).waitFor();
    const [id, room] = Object.entries(await ui.admin('v2/rooms')).find(([,r]) => r.hostId === host);
    await a.drop();
    await a.getByRole('heading',{name:'正在重新連線'}).waitFor();
    await b.getByText('對方暫時離線',{exact:true}).waitFor();
    const claim = btn(b,'對手已離開，申請獲勝');
    assert.equal(await claim.count(),0);
    await ui.admin('v2/members/' + id + '/' + host, null);
    await a.restore();
    await a.getByRole('dialog',{name:'連線狀態'}).waitFor({state:'hidden',timeout:20000});
    await a.getByRole('heading',{name:'遊戲大廳'}).waitFor();
    assert.equal(await ui.admin('v2/users/' + host + '/isOnline'), true);
    await b.getByText('對方已離開',{exact:true}).waitFor();
    await claim.waitFor();
    await screen(b,'OpponentLeft');
    await claim.click();
    const result = b.getByRole('dialog');
    await result.getByText('你贏了！').waitFor();
    await result.getByText(/已離開，.*獲勝/).waitFor();
    assert.equal(await ui.admin('v2/games/' + id + '/' + room.match.gameId + '/winner'),1);
    await btn(result,'離開').click();
    await btn(b,'建立房間').waitFor();
    console.log('對手被移出後重新上線回到大廳，留下的玩家仍可申請獲勝');
}
try {
    await match();
    await local();
    await computer();
    assert.deepEqual(errors,[]);
} catch (error) {
    for (const [i,ctx] of browser.contexts().entries()) {
        const p = ctx.pages()[0];
        if (!p) continue;
        console.error((await p.locator('body').innerText()).slice(0,400));
        await screen(p,'Error'+i);
    }
    throw error;
} finally {
    await browser.close();
}
