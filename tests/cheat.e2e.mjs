// Run against Vite with VITE_DB_EMULATOR_PORT set. Never enter an ID on a live site.
// 貓哥：只有「人馬王」點了才有作弊。有隱藏資訊的七款是透視，其他五款是電腦提示最佳走法；
// 開關只存在這台瀏覽器。別的玩家點貓哥只會喵一聲。
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const output = 'tests/.build/screens';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const url = 'http://127.0.0.1:5390/chess/';
const BOSS = '人馬王';
const stamp = Date.now().toString(36);
const desktop = { width: 1280, height: 800 };
const phone = { width: 360, height: 740 };
const errors = [];
const btn = (p, name) => p.getByRole('button', { name, exact: true });
const cat = p => p.getByRole('button', { name: '貓哥', exact: true });
const shot = (p, name) => p.screenshot({ path: `${output}/cat-${name}.jpg`, quality: 82, animations: 'disabled' });
const only = process.env.CAT_ONLY ? process.env.CAT_ONLY.split(',') : null;

async function login(id, viewport = desktop) {
    const context = await browser.newContext({ viewport });
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { errors.push(e); console.error(id, e.message); });
    p.on('console', m => { if (m.type() === 'error') console.error(id, m.text().slice(0, 300)); });
    await p.goto(url);
    await p.locator('[data-emulator]').waitFor();
    await p.getByLabel('玩家 ID').fill(id);
    await btn(p, '進入大廳').click();
    await p.getByRole('heading', { name: '遊戲大廳' }).waitFor();
    return p;
}

async function start(p, game) {
    await btn(p, game).click();
    const form = p.getByRole('dialog');
    await form.getByLabel('電腦補位').check();
    await btn(form, '建立房間').click();
    await btn(p, '開始遊戲').click();
}

/** 離開牌局回到大廳（有的遊戲先回等待室） */
async function leave(p) {
    await btn(p, '離開').first().click();
    const confirm = p.getByRole('alertdialog').or(p.getByRole('dialog'));
    await confirm.getByRole('button', { name: /^(離開|認輸並離開)$/ }).last().click();
    await btn(p, '建立房間').or(btn(p, '離開房間')).first().waitFor({ timeout: 15000 });
    if (await btn(p, '離開房間').count()) await btn(p, '離開房間').click();
    await btn(p, '建立房間').waitFor();
}

/** 點貓哥，等泡泡說出 text */
async function tap(p, text) {
    await cat(p).click();
    await p.getByRole('status').filter({ hasText: text }).first().waitFor();
}

const count = (p, selector) => p.locator(selector).count();
async function until(p, selector, test, label, timeout = 15000) {
    const end = Date.now() + timeout;
    let n = await count(p, selector);
    while (!test(n)) {
        if (Date.now() > end) throw new Error(`${label}：${selector} 有 ${n} 個`);
        await p.waitForTimeout(150);
        n = await count(p, selector);
    }
    return n;
}

/** 透視：開之前看不到、開了看得到、關掉又看不到 */
async function peekGame(p, name, { stage, marker, expect, before }) {
    await start(p, name);
    await p.locator(stage).waitFor();
    await before?.();
    assert.equal(await cat(p).getAttribute('data-cat'), 'off', `${name}：作弊預設關閉`);
    assert.equal(await count(p, marker), 0, `${name}：還沒開透視就看得到`);
    await tap(p, '透視開啟');
    assert.equal(await cat(p).getAttribute('aria-pressed'), 'true');
    const n = await until(p, marker, expect, `${name} 透視`);
    await shot(p, name);
    await tap(p, '透視關閉');
    await until(p, marker, v => v === 0, `${name} 關閉透視`);
    console.log(`${name}：透視看到 ${n} 處，關掉後恢復`);
}

/** 提示：輪到人馬王時出現電腦建議的走法 */
async function hintGame(p, name, { stage, mark, note, timeout = 40000 }) {
    await start(p, name);
    await p.locator(stage).waitFor();
    assert.equal(await cat(p).getAttribute('data-cat'), 'off', `${name}：作弊預設關閉`);
    await tap(p, '提示開啟');
    assert.equal(await cat(p).getAttribute('data-cat-mode'), 'hint');
    const noteBox = p.locator('[data-cat-note]');
    await noteBox.filter({ hasText: note }).waitFor({ timeout });
    const text = await noteBox.innerText();
    if (mark && /貓哥建議/.test(text)) await p.locator(mark).first().waitFor();
    await shot(p, name);
    await tap(p, '提示關閉');
    await noteBox.waitFor({ state: 'detached' });
    assert.equal(await count(p, '.cat-hint'), 0);
    console.log(`${name}：${text}`);
}

async function boss() {
    const p = await login(BOSS);
    try {
        const games = [
            ['中國暗棋', () => peekGame(p, '中國暗棋', {
                stage: '.bg-stage', marker: '.dc-piece[data-peek]',
                expect: n => n > 0 && n >= 28,
            })],
            ['陸軍棋', () => peekGame(p, '陸軍棋', {
                stage: '.bg-stage', marker: '.ab-piece[data-peek]', expect: n => n === 25,
            })],
            ['大老二', () => peekGame(p, '大老二', {
                stage: '.mj-stage', marker: '[data-zone^="fan-"] [data-peek]', expect: n => n >= 2,
            })],
            ['牌七', () => peekGame(p, '牌七', {
                stage: '.mj-stage', marker: '[data-zone^="fan-"] [data-peek]', expect: n => n >= 2,
            })],
            ['梭哈', () => peekGame(p, '梭哈', {
                stage: '.mj-stage', marker: '[data-peek-next]', expect: n => n >= 2,
            })],
            ['台灣麻將', () => peekGame(p, '台灣麻將', {
                stage: '.mj-stage', marker: '[data-zone^="rack-"][data-peek], [data-peek-wall]', expect: n => n >= 3,
            })],
            ['狼人殺', async () => {
                await start(p, '狼人殺');
                await p.locator('.ww-root').waitFor();
                await btn(p.getByRole('dialog', { name: '你的身分' }), '我知道了').click();
                const mates = await count(p, '.ww-seat.is-mate');
                assert.equal(await count(p, '.ww-seat [data-role-art]'), 1 + mates);
                await tap(p, '透視開啟');
                await until(p, '.ww-seat [data-role-art]', n => n === 12, '狼人殺透視');
                // 重新整理後還是開著（存在這台瀏覽器）
                await p.reload();
                await p.locator('.ww-root').waitFor();
                const card = p.getByRole('dialog', { name: '你的身分' });
                if (await card.count()) await btn(card, '我知道了').click();
                assert.equal(await cat(p).getAttribute('data-cat'), 'on');
                await until(p, '.ww-seat [data-role-art]', n => n === 12, '狼人殺重新整理後透視');
                await shot(p, '狼人殺');
                await tap(p, '透視關閉');
                await until(p, '.ww-seat [data-role-art]', n => n === 1 + mates, '狼人殺關閉透視');
                console.log('狼人殺：透視看到 12 張角色圖，重新整理後仍開著，關掉後恢復');
            }],
            ['象棋', () => hintGame(p, '象棋', { stage: '.bg-stage', mark: '.cat-hint[data-hint="move"]', note: /貓哥建議/ })],
            ['西洋棋', () => hintGame(p, '西洋棋', { stage: '.bg-stage', mark: '.cat-hint[data-hint="move"]', note: /貓哥建議/ })],
            ['五子棋', () => hintGame(p, '五子棋', { stage: '.bg-stage', mark: '.cat-hint[data-hint="point"]', note: /貓哥建議|開局選擇/ })],
            ['圍棋', () => hintGame(p, '圍棋', { stage: '.bg-stage', mark: '.cat-hint[data-hint="point"]', note: /貓哥建議.*勝率/ })],
            ['撞球', async () => {
                await start(p, '撞球');
                await p.locator('.pool-surface').waitFor();
                await tap(p, '提示開啟');
                const aim = p.locator('[data-cat-aim]');
                await aim.waitFor({ timeout: 60000 });
                await p.locator('[data-hint="shot"]').waitFor();
                const angle = () => p.locator('.pool-aim span').innerText();
                const before = await angle();
                await aim.click();
                await p.waitForTimeout(200);
                const after = await angle();
                await shot(p, '撞球');
                await tap(p, '提示關閉');
                await p.locator('[data-hint="shot"]').waitFor({ state: 'detached' });
                console.log(`撞球：貓哥瞄準 ${before} → ${after}`);
            }],
        ];
        for (const [name, run] of games) {
            if (only && !only.includes(name)) continue;
            try {
                await run();
            } catch (e) {
                await shot(p, 'err-' + name);
                console.error(name, (await p.locator('body').innerText()).slice(0, 400));
                throw e;
            }
            await leave(p);
        }
    } finally {
        await p.context().close();
    }
}

/** 別人點貓哥只會喵一聲，沒有透視、也沒有提示 */
async function others() {
    const p = await login('cat' + stamp);
    try {
        await start(p, '中國暗棋');
        await p.locator('.bg-stage').waitFor();
        assert.equal(await cat(p).getAttribute('data-cat'), 'idle');
        assert.equal(await cat(p).getAttribute('aria-pressed'), null);
        await tap(p, '喵～');
        await p.waitForTimeout(400);
        assert.equal(await count(p, '[data-peek]'), 0);
        assert.equal(await p.evaluate(() => localStorage.getItem('cat_peek')), null);
        await leave(p);
        await start(p, '象棋');
        await p.locator('.bg-stage').waitFor();
        await tap(p, '喵～');
        await p.waitForTimeout(3000);
        assert.equal(await count(p, '[data-cat-note], .cat-hint'), 0);
        await leave(p);
        console.log('一般玩家：點貓哥只會喵一聲，沒有透視和提示');
    } finally {
        await p.context().close();
    }
}

/** 手機寬度：貓哥擠得進標題列 */
async function phones() {
    const p = await login(BOSS, phone);
    try {
        for (const [game, stage] of [['中國暗棋', '.bg-stage'], ['撞球', '.pool-surface'], ['狼人殺', '.ww-root']]) {
            await start(p, game);
            await p.locator(stage).waitFor();
            const card = p.getByRole('dialog', { name: '你的身分' });
            if (game === '狼人殺') await btn(card, '我知道了').click();
            const box = await cat(p).boundingBox();
            assert.ok(box && box.x >= 0 && box.x + box.width <= phone.width, `${game}：貓哥超出畫面`);
            const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            assert.ok(overflow <= 0, `${game}：手機版面橫向溢出 ${overflow}px`);
            await shot(p, 'phone-' + game);
            await leave(p);
        }
        console.log('手機 360px：中國暗棋、撞球、狼人殺的貓哥都在畫面內');
    } finally {
        await p.context().close();
    }
}

try {
    await boss();
    if (!only) {
        await others();
        await phones();
    }
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
}
