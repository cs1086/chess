import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { ui, landing, loginButton, url } from './login.mjs';

await ui.reset();
const browser = await chromium.launch({channel:'chrome', headless:true});
const shots = 'tests/.build/screens';
await mkdir(shots, {recursive:true});
const btn = (p,name) => p.getByRole('button',{name,exact:true});
const offline = {error:"The Firebase database 'demo' has been deactivated."};

async function scenario(kind) {
    const p = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    p.setDefaultTimeout(16000);
    let probes = 0;
    const errors = [];
    p.on('pageerror', e => errors.push(e));
    await p.routeWebSocket(/^ws:\/\/127[.]0[.]0[.]1:\d+\/[.]ws/, ws => { void ws.close(); });
    await p.route('**/*', r => {
        const target = new URL(r.request().url());
        if (target.origin === new URL(url).origin) return r.continue();
        if (target.hostname === '127.0.0.1' && target.pathname === '/v2/version/probe.json') {
            probes++;
            const recovered = kind === 'resume' && probes > 1;
            const body = recovered ? {error:'Permission denied'} : kind === 'generic' ? {error:'Temporarily locked'} : offline;
            return r.fulfill({status:recovered ? 401 : 423, contentType:'application/json',
                body:JSON.stringify(body),headers:{'Access-Control-Allow-Origin':'*'}});
        }
        return r.abort();
    });
    await landing(p);
    await btn(p,loginButton).click();
    if (kind === 'generic') {
        await p.getByRole('heading',{name:'連線失敗'}).waitFor();
        assert.equal(await p.getByText('線上服務暫停').count(),0);
        await btn(p,'回到登入頁').click();
        await btn(p,loginButton).waitFor();
    } else {
        await p.getByRole('heading',{name:'線上服務暫停'}).waitFor();
        if (kind === 'resume') {
            await p.waitForEvent('load',{timeout:40000});
            assert.equal(probes,2);
            assert.ok(await p.evaluate(() => localStorage.getItem('chess_emulator_uid')));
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

async function accountPause() {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
        await landing(p);
        await ui.admin('.settings/rules', { rules: { '.read': false, '.write': false } });
        await btn(p, loginButton).click();
        await p.getByRole('heading', { name: '線上服務暫停' }).waitFor();
        assert.equal(await p.getByText('連線失敗').count(), 0);
        await ui.reset();
        await p.getByLabel('玩家 ID').waitFor({ timeout: 18000 });
    } finally {
        await p.close();
        await ui.reset();
    }
}

try {
    await accountPause();
    for (const kind of ['disabled', 'resume', 'generic']) await scenario(kind);
    console.log('帳號暫停重試、停用訊息、同機雙人、401 恢復重載和其他 423 錯誤區分通過');
} finally { await browser.close(); }
