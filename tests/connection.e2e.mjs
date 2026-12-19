// Use only a local production preview. Intercept every external request and socket before navigating.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const browser = await chromium.launch({channel:'chrome', headless:true});
const url = 'http://127.0.0.1:5391/chess/';
const shots = 'tests/.build/screens';
await mkdir(shots, {recursive:true});
const btn = (p,name) => p.getByRole('button',{name,exact:true});
const offline = {error:"The Firebase database 'demo' has been deactivated."};

async function scenario(kind) {
    const p = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    p.setDefaultTimeout(15000);
    let probes = 0;
    let loads = 0;
    const errors = [];
    p.on('pageerror', e => errors.push(e));
    p.on('load', () => loads++);
    await p.routeWebSocket(/.*/, ws => { void ws.close(); });
    await p.route('**/*', r => {
        const target = new URL(r.request().url());
        if (target.origin === new URL(url).origin) return r.continue();
        if (/^\/users\/chessConnectionProbe_\d+\.json$/.test(target.pathname)) {
            probes++;
            const recovered = kind === 'resume' && probes>1;
            const body = recovered ? null : kind === 'generic' ? {error:'Temporarily locked'} : offline;
            return r.fulfill({status:recovered ? 200 : 423, contentType:'application/json',
                body:JSON.stringify(body),headers:{'Access-Control-Allow-Origin':'*'}});
        }
        return r.abort();
    });
    await p.goto(url);
    await p.getByLabel('玩家 ID').fill('offlineTest');
    await btn(p,'進入大廳').click();
    if (kind === 'generic') {
        await p.getByRole('heading',{name:'連線失敗'}).waitFor();
        assert.equal(await p.getByText('線上服務暫停').count(),0);
        await btn(p,'回到登入頁').click();
        await btn(p,'進入大廳').waitFor();
    } else {
        await p.getByRole('heading',{name:'線上服務暫停'}).waitFor();
        if (kind === 'resume') {
            await p.waitForEvent('load',{timeout:40000});
            assert.equal(loads,2);
            assert.equal(probes,2);
            assert.equal(await p.evaluate(() => localStorage.getItem('chess_userId')),'offlineTest');
        } else {
            await p.screenshot({path:shots+'/poolDisabled.jpg',quality:88,animations:'disabled'});
            await btn(p,'單機試打撞球').click();
            await btn(p,'同機雙人').click();
            await btn(p,'出桿').click();
            await p.getByText('球滾動中').waitFor();
        }
    }
    assert.ok(probes>0);
    assert.deepEqual(errors,[]);
    await p.close();
}
try {
    await Promise.all(['disabled','resume','generic'].map(scenario));
    console.log('停用訊息、同機雙人入口、恢復重載與其他 423 錯誤區分通過');
} finally { await browser.close(); }
