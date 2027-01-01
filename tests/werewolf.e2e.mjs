// Run against Vite with VITE_DB_EMULATOR_PORT set. Never enter an ID on a live site.
// 狼人殺：電腦補位開局、預設不計時與不開放觀戰、手機版面、觀戰的上帝視角、
// 兩位真人和電腦打完整局（夜晚行動、上警、發言、投票、遺言）、再來一局、中途離開由電腦接手、
// 語音（按住說話：只有輪到發言的人送得出聲音、其他人收得到；關掉再開、重新載入後重新連線）。
import { ui, signIn, blockGameStorage } from './login.mjs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const output = 'tests/.build/screens';
await mkdir(output, { recursive: true });
// 假的麥克風和自動允許權限；本機測試用真實的區域網路位址連線（不用 mDNS）
await ui.reset();
const browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});
const stamp = Date.now().toString(36);
const desktop = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };
const errors = [];
const btn = (p, name) => p.getByRole('button', { name, exact: true });
const shot = (page, name) => page.screenshot({ path: `${output}/ww-${name}.jpg`, quality: 86, animations: 'disabled' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function player(id, viewport = desktop) {
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(8500);
    page.on('pageerror', e => { errors.push(e); console.error(id, e.message); });
    page.on('console', m => { if (m.type() === 'error') console.error(id, m.text().slice(0, 300)); });
    await signIn(page, id + stamp);
    return page;
}

/** 發身分的視窗：看過就關掉 */
async function closeRoleCard(p) {
    const card = p.getByRole('dialog', { name: '你的身分' });
    if (await card.isVisible()) await btn(card, '我知道了').click();
}

/**
 * 真人玩家的簡單策略：輪到自己就行動（刀人、查驗、空守、不用藥、上警、打字發言、投票、選發言順序、遺言）。
 * 回傳這次做了什麼；沒有事情做時回傳空字串。
 */
async function act(p, name, said, snapped = new Set()) {
    await closeRoleCard(p);
    // 每種行動第一次出現時截圖（檢查手機版的行動面板）
    const snap = async kind => {
        if (snapped.has(kind)) return;
        snapped.add(kind);
        await shot(p, `act-${name}-${kind}`);
    };
    const panel = p.locator('.ww-panel');
    const has = async label => (await btn(panel, label).count()) > 0 && btn(panel, label).isEnabled();
    const pickSeat = async () => {
        const seat = p.locator('.ww-seat.is-selectable:not(.is-mate):not(.is-me)').first();
        if (!(await seat.count())) return false;
        await seat.click({ timeout: 1500 });
        return true;
    };
    const press = async label => { await btn(panel, label).click({ timeout: 1500 }); return label; };
    try {
        if (await btn(panel, '先點選目標').count() || await btn(panel, '先點選座位').count()) {
            await snap(await btn(panel, '先點選目標').count() ? 'night' : 'vote');
            if (await btn(panel, '空守').count()) return await press('空守');
            if (await pickSeat()) {
                const go = panel.getByRole('button', { name: /^(擊殺|查驗|守護|投給) \d+ 號$/ }).first();
                await go.click({ timeout: 1500 });
                return 'target';
            }
        }
        if (await btn(panel, '都不用').count()) { await snap('witch'); return await press('都不用'); }
        if (await has('上警')) {
            const mine = await panel.getByText(/你選擇/).count();
            if (!mine) { await snap('signup'); return await press(name === 'host' ? '上警' : '不上警'); }
        }
        if (await has('結束發言')) {
            const text = `${name} 第 ${said.length + 1} 次發言：我是好人。`;
            await p.getByLabel('發言內容').fill(text);
            await btn(p, '送出發言').click({ timeout: 1500 });
            await p.locator('.ww-bubble.is-mine').filter({ hasText: text }).waitFor();
            said.push(text);
            await snap('speech');
            return await press('結束發言');
        }
        const order = panel.getByRole('button', { name: /^從 \d+ 號開始/ }).first();
        if (await order.count()) { await snap('order'); await order.click({ timeout: 1500 }); return 'order'; }
        if (await has('結束遺言')) {
            await snap('words');
            const text = `${name} 的遺言`;
            await p.getByLabel('發言內容').fill(text);
            await btn(p, '送出發言').click({ timeout: 1500 });
            await p.locator('.ww-bubble.is-mine').filter({ hasText: text }).waitFor();
            said.push(text);
            return await press('結束遺言');
        }
        if (await has('完成')) return await press('完成');
    } catch {
        // 局面剛好變了（電腦先動、換階段）：下一輪再看
    }
    return '';
}

/** 兩位真人一起玩到結束 */
async function playToEnd(pages, limitMs) {
    const said = pages.map(() => []);
    const snapped = pages.map(() => new Set());
    const done = new Set();
    const started = Date.now();
    const seen = new Set();
    while (Date.now() - started < limitMs) {
        for (const [i, p] of pages.entries()) {
            if (await p.getByRole('dialog', { name: '遊戲結束' }).isVisible()) { done.add(i); continue; }
            const did = await act(p, i === 0 ? 'host' : 'guest', said[i], snapped[i]);
            if (did) seen.add(did);
            const phase = await p.locator('.ww-root').getAttribute('data-phase');
            if (phase) seen.add(phase);
        }
        if (done.size === pages.length) return { said, seen };
        await sleep(250);
    }
    throw new Error('狼人殺沒有在時限內結束：' + [...seen].join('、'));
}

async function solo() {
    const p = await player('wolf');
    let eye;
    try {
        await blockGameStorage(p);
        await shot(p, 'lobby');
        await btn(p, '狼人殺').click();
        const form = p.getByRole('dialog');
        assert.equal(await form.getByLabel('開放觀戰').isChecked(), false, '預設不開放觀戰');
        assert.equal(await form.getByLabel('發言時間').inputValue(), 'none', '預設不計時');
        assert.equal(await form.getByLabel('人數').inputValue(), 'auto');
        await form.getByLabel('開放觀戰').check();
        await form.getByLabel('電腦補位').check();
        await shot(p, 'create');
        await btn(form, '建立房間').click();
        await btn(p, '開始遊戲').waitFor();
        await shot(p, 'room');
        await btn(p, '開始遊戲').click();
        await p.locator('.ww-root').waitFor();
        const card = p.getByRole('dialog', { name: '你的身分' });
        await card.waitFor();
        await shot(p, 'role');
        const mine = await card.locator('[data-role-art]').getAttribute('data-role-art');
        assert.ok(mine, '發身分時有角色圖');
        await btn(card, '我知道了').click();
        await card.waitFor({ state: 'hidden' });
        const voiceOn = p.getByRole('button', { name: /語音開啟中/ });
        await voiceOn.click();
        await btn(p, '語音已關閉，點一下開啟').waitFor();
        assert.equal(await p.locator('.ww-seat').count(), 12);
        assert.equal(await p.locator('.ww-seat.is-me [data-role-art]').getAttribute('data-role-art'), mine, '自己的座位翻開自己的角色圖');
        const mates = await p.locator('.ww-seat.is-mate').count();
        assert.equal(await p.locator('.ww-seat.is-mate [data-role-art="wolf"]').count(), mates, '狼人看得到隊友的角色圖');
        assert.equal(await p.locator('.ww-seat [data-role-art]').count(), 1 + mates, '其他人的身分是牌背');
        assert.equal(await p.locator('.ww-rolechip [data-role-art]').getAttribute('data-role-art'), mine);
        await p.locator('.ww-rolechip').click();
        assert.equal(await p.locator('.ww-seat.is-me [data-role-art]').count(), 0, '隱藏身分時自己的座位也蓋牌');
        assert.equal(await p.locator('.ww-seat.is-me .t-role').count(), 0);
        await p.locator('.ww-rolechip').click();
        await p.locator('.ww-seat.is-me [data-role-art]').waitFor();
        assert.equal(await p.locator('.ww-timer').count(), 0, '不計時就不顯示倒數');
        await p.locator('.ww-root[data-phase="night"]').waitFor({ timeout: 15000 });
        await shot(p, 'night');
        await btn(p, '規則').click();
        const rules = p.getByRole('dialog', { name: '狼人殺規則' });
        await rules.waitFor();
        assert.equal(await rules.locator('dt [data-role-art]').count(), await rules.locator('dt').count(), '規則裡每個角色都有圖');
        await shot(p, 'rules');
        await p.keyboard.press('Escape');
        await p.getByRole('dialog').waitFor({ state: 'hidden' });

        // 儲存被封鎖，重新載入同一局時仍會顯示身分牌，語音回到預設開啟。
        await p.setViewportSize(phone);
        await p.reload();
        await p.locator('.ww-root').waitFor();
        await btn(card, '我知道了').click();
        await card.waitFor({ state: 'hidden' });
        await voiceOn.waitFor();
        assert.equal(await p.locator('.ww-seat').count(), 12);
        await shot(p, 'phone');

        // 觀戰：上帝視角看得到所有身分，重新載入也一樣
        eye = await player('wolfeye', phone);
        const row = eye.getByRole('article').filter({ hasText: 'wolf' + stamp });
        await row.getByRole('button', { name: /觀戰/ }).click();
        await eye.locator('.ww-root').waitFor();
        await eye.getByText('觀戰中 · 上帝視角').waitFor();
        await eye.reload();
        await eye.locator('.ww-root').waitFor();
        await eye.getByText('觀戰中 · 上帝視角').waitFor();
        assert.equal(await eye.locator('.ww-seat .t-role').count(), 12, '觀戰者看得到所有人的身分');
        assert.equal(await eye.locator('.ww-seat [data-role-art]').count(), 12, '觀戰者看得到所有人的角色圖');
        assert.equal(await eye.getByLabel('發言內容').count(), 1, '觀戰者可以在亡者頻道聊天');
        await shot(eye, 'watch');
        await btn(eye, '離開').click();
        await btn(eye.getByRole('alertdialog'), '離開').click();
        await row.waitFor();

        // 最後一位真人離開：回到等待室
        await btn(p, '離開').click();
        const confirm = p.getByRole('alertdialog');
        await confirm.getByText('你是最後一位真人玩家').waitFor();
        await btn(confirm, '離開').click();
        await btn(p, '開始遊戲').waitFor();
        await btn(p, '離開房間').click();
        await btn(p, '建立房間').waitFor();
        console.log('狼人殺：電腦補到 12 人、預設不計時和不開放觀戰、規則、手機重新載入、觀戰上帝視角與離開成功');
    } catch (e) {
        await shot(p, 'err-solo');
        if (eye) await shot(eye, 'err-eye');
        console.error((await p.locator('body').innerText()).slice(0, 600));
        throw e;
    } finally { await eye?.close(); await p.close(); }
}

async function together() {
    const [a, b, c] = await Promise.all([player('wwhost'), player('wwguest', phone), player('wwwatch', phone)]);
    const row = p => p.getByRole('article').filter({ hasText: 'wwhost' + stamp });
    try {
        await btn(a, '狼人殺').click();
        const form = a.getByRole('dialog');
        await form.getByLabel('人數').selectOption('6');
        await form.getByLabel('警長').selectOption('on');
        await form.getByLabel('發言時間').selectOption('120');
        await form.getByLabel('開放觀戰').check();
        await form.getByLabel('電腦補位').check();
        await btn(form, '建立房間').click();
        await btn(row(b), '加入房間').click();
        await btn(b, '準備').click();
        await btn(a, '開始遊戲').click();
        for (const p of [a, b]) await p.locator('.ww-root').waitFor();
        await row(c).getByRole('button', { name: /觀戰/ }).click();
        await c.locator('.ww-root').waitFor();
        assert.equal(await c.locator('.ww-seat').count(), 6);
        await a.locator('.ww-timer').waitFor({ timeout: 15000 });

        // 自己看得到自己的身分，看不到另一位真人的（除非是狼隊友）
        const roleOf = async (p, who) => p.locator('.ww-seat').filter({ hasText: who + stamp }).locator('.t-role').count();
        await closeRoleCard(a);
        await closeRoleCard(b);
        assert.equal(await roleOf(a, 'wwhost'), 1);
        const artOf = async (p, who) => p.locator('.ww-seat').filter({ hasText: who + stamp }).locator('[data-role-art]').count();
        assert.equal(await artOf(a, 'wwhost'), 1);
        const mates = await a.locator('.ww-seat.is-mate').count();
        if (!mates) {
            assert.equal(await roleOf(a, 'wwguest'), 0, '看不到別人的身分');
            assert.equal(await artOf(a, 'wwguest'), 0, '看不到別人的角色圖');
        }
        assert.equal(await c.locator('.ww-seat [data-role-art]').count(), 6, '觀戰者看得到所有人的角色圖');

        const { said, seen } = await playToEnd([a, b], 6 * 60_000);
        for (const p of [a, b, c]) await p.getByRole('dialog', { name: '遊戲結束' }).waitFor({ timeout: 15000 });
        assert.equal(await a.getByRole('dialog', { name: '遊戲結束' }).locator('[data-role-art]').count(), 6, '結果畫面每個人都有角色圖');
        console.log('狼人殺整局經過：', [...seen].join('、'));
        // 真人的發言和遺言都在公開頻道，另一位真人也看得到
        const heard = async (p, text) => p.locator('.ww-bubble:not(.ch-dead)').filter({ hasText: text }).first().waitFor({ state: 'attached' });
        for (const text of said[0]) await heard(b, text);
        for (const text of said[1]) await heard(a, text);
        console.log('真人發言與遺言：', said.flat().join(' / '));
        await shot(a, 'result');
        await shot(c, 'watch-result');
        assert.equal(await btn(c, '再來一局').count(), 0, '觀戰者不能開下一局');
        assert.equal(await btn(b, '再來一局').count(), 0, '只有房主能開下一局');

        // 查看紀錄後再打開結果，房主開下一局
        await btn(a, '查看紀錄').click();
        await shot(a, 'log');
        await btn(a, '查看結果').click();
        await btn(a, '再來一局').click();
        for (const p of [a, b]) await p.getByRole('dialog', { name: '你的身分' }).waitFor({ timeout: 15000 });
        await closeRoleCard(a);
        await closeRoleCard(b);

        // 另一位真人中途離開：座位交給電腦
        await btn(b, '離開').click();
        const confirm = b.getByRole('alertdialog');
        await confirm.getByText('離開後由電腦接手你的座位和身分。').waitFor();
        await btn(confirm, '離開').click();
        await btn(b, '建立房間').waitFor();
        await a.locator('.ww-seat').filter({ hasText: 'wwguest' + stamp }).getByText('電腦接手').waitFor();
        await shot(a, 'takeover');
        await btn(c, '離開').click();
        await btn(c.getByRole('alertdialog'), '離開').click();
        await btn(a, '離開').click();
        await btn(a.getByRole('alertdialog'), '離開').click();
        await btn(a, '開始遊戲').waitFor();
        await btn(a, '離開房間').click();
        console.log('狼人殺：兩位真人和電腦打完整局、觀戰、結果、再來一局、中途離開由電腦接手成功');
    } catch (e) {
        for (const [i, p] of [a, b, c].entries()) {
            await shot(p, 'err-together' + i);
            console.error((await p.locator('body').innerText()).slice(0, 600));
        }
        throw e;
    } finally { await Promise.all([a, b, c].map(p => p.close())); }
}

/** 語音連線狀態：每個人都連上 expected 個人 */
const linked = (p, expected) => p.waitForFunction(n => {
    const b = document.querySelector('.ww-voice');
    return b?.dataset.voiceExpected === String(n) && b?.dataset.voiceConnected === String(n);
}, expected, { timeout: 25000 });
/** 從 who 收到的聲音（位元組）、是否靜音、是否播放中 */
const heardFrom = (p, who) => p.evaluate(async id => {
    const all = await window.__wwVoice?.stats();
    return all?.find(x => x.id === id) ?? null;
}, who);

/** 按住說話 1.5 秒：其他人收得到聲音、看到「說話中」，放開後就停止；不是發言的人沒有按鈕 */
async function talkCheck(speaker, speakerId, listeners) {
    for (const l of listeners) assert.equal(await l.page.locator('.ww-talk').count(), 0, '不是輪到發言的人不能說話');
    const before = await Promise.all(listeners.map(l => heardFrom(l.page, speakerId)));
    const talk = speaker.locator('.ww-talk');
    await shot(speaker, 'voice-ready');
    const box = await talk.boundingBox();
    await speaker.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await speaker.mouse.down();
    await speaker.getByRole('button', { name: /說話中，放開結束/ }).waitFor();
    for (const l of listeners) await l.page.locator('.ww-seat .t-talk').waitFor();
    await sleep(1500);
    await shot(listeners[0].page, 'voice-listen');
    await shot(speaker, 'voice-talk');
    const during = await Promise.all(listeners.map(l => heardFrom(l.page, speakerId)));
    await speaker.mouse.up();
    await speaker.getByRole('button', { name: '按住說話' }).waitFor();
    for (const [i, l] of listeners.entries()) {
        assert.ok(during[i] && before[i], `${l.name} 和發言的人有連線`);
        assert.ok(during[i].bytes - before[i].bytes > 2000, `${l.name} 收到聲音：${before[i].bytes} → ${during[i].bytes}`);
        assert.equal(during[i].muted, false, `${l.name} 沒有把發言的人靜音`);
        assert.equal(during[i].paused, false, `${l.name} 正在播放`);
        await l.page.locator('.ww-seat .t-talk').waitFor({ state: 'detached' });
    }
    // 放開之後不再送出聲音
    await sleep(600);
    const quiet = await heardFrom(listeners[0].page, speakerId);
    await sleep(1000);
    const later = await heardFrom(listeners[0].page, speakerId);
    assert.ok(later.bytes - quiet.bytes < 1500, `放開後停止送出：${quiet.bytes} → ${later.bytes}`);
}

async function voice() {
    const ids = { host: 'vchost' + stamp, guest: 'vcguest' + stamp, watch: 'vcwatch' + stamp };
    const [a, b, c] = await Promise.all([player('vchost'), player('vcguest', phone), player('vcwatch')]);
    const row = p => p.getByRole('article').filter({ hasText: ids.host });
    try {
        await btn(a, '狼人殺').click();
        const form = a.getByRole('dialog');
        await form.getByLabel('人數').selectOption('6');
        await form.getByLabel('警長').selectOption('off');
        await form.getByLabel('開放觀戰').check();
        await form.getByLabel('電腦補位').check();
        await btn(form, '建立房間').click();
        await btn(row(b), '加入房間').click();
        await btn(b, '準備').click();
        await btn(a, '開始遊戲').click();
        for (const p of [a, b]) await p.locator('.ww-root').waitFor();
        await row(c).getByRole('button', { name: /觀戰/ }).click();
        await c.locator('.ww-root').waitFor();
        for (const p of [a, b]) await closeRoleCard(p);
        // 玩家和每個人連線；觀戰者只和兩位玩家連線
        for (const p of [a, b, c]) await linked(p, 2);
        // 觀戰者關掉語音再打開、玩家重新載入：都會重新連上
        await c.getByRole('button', { name: /語音開啟中/ }).click();
        await c.getByRole('button', { name: '語音已關閉，點一下開啟' }).waitFor();
        await linked(a, 1);
        await c.getByRole('button', { name: '語音已關閉，點一下開啟' }).click();
        await b.reload();
        await b.locator('.ww-root').waitFor();
        await closeRoleCard(b);
        for (const p of [a, b, c]) await linked(p, 2);
        console.log('語音：三人連線、關閉再開啟、重新載入後重新連線成功');

        const pages = [{ page: a, name: 'host', id: ids.host }, { page: b, name: 'guest', id: ids.guest }];
        const said = pages.map(() => []);
        const snapped = pages.map(() => new Set(['night', 'vote', 'witch', 'signup', 'speech', 'order', 'words']));
        const checked = new Set();
        const started = Date.now();
        while (checked.size < 2 && Date.now() - started < 5 * 60_000) {
            for (const [i, who] of pages.entries()) {
                if (await who.page.getByRole('dialog', { name: '遊戲結束' }).isVisible()) continue;
                if (!checked.has(who.name) && await who.page.locator('.ww-talk').count()) {
                    const others = [...pages.filter(x => x !== who), { page: c, name: 'watch', id: ids.watch }];
                    await talkCheck(who.page, who.id, others);
                    // 發言的時候，其他沒在發言的人的聲音是靜音的
                    const other = pages.find(x => x !== who);
                    const fromOther = await heardFrom(c, other.id);
                    assert.equal(fromOther?.muted, true, '沒輪到的人的聲音不會播放');
                    checked.add(who.name);
                    console.log(`語音：${who.name} 按住說話，其他兩人收到聲音`);
                }
                await act(who.page, who.name, said[i], snapped[i]);
            }
            const over = await a.getByRole('dialog', { name: '遊戲結束' }).isVisible();
            if (over) break;
            await sleep(250);
        }
        assert.ok(checked.size >= 1, '至少一位真人輪到發言並用語音說話');
        const result = a.getByRole('dialog', { name: '遊戲結束' });
        if (await result.isVisible()) {
            // 結算視窗開啟時，觀戰者從視窗離開，不會出現中途離開的確認框。
            await btn(c.getByRole('dialog', { name: '遊戲結束' }), '離開觀戰').click();
            await btn(result, '回到房間').click();
        } else {
            await btn(c, '離開').click();
            await btn(c.getByRole('alertdialog'), '離開').click();
            await btn(b, '離開').click();
            await btn(b.getByRole('alertdialog'), '離開').click();
            await btn(b, '建立房間').waitFor();
            await btn(a, '離開').click();
            await btn(a.getByRole('alertdialog'), '離開').click();
        }
        await btn(a, '離開房間').click();
        console.log(`狼人殺語音：${[...checked].join('、')} 用按住說話發言成功`);
    } catch (e) {
        for (const [i, p] of [a, b, c].entries()) {
            await shot(p, 'err-voice' + i);
            console.error((await p.locator('body').innerText()).slice(0, 500));
        }
        throw e;
    } finally { await Promise.all([a, b, c].map(p => p.close())); }
}

try {
    if (!process.env.VOICE_ONLY) {
        await solo();
        await together();
    }
    await voice();
    assert.deepEqual(errors, []);
} finally { await browser.close(); }
