import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArmy, draftSetup, gameOf, lockSetup } from '../src/games/army/game';
import { peekTypes, viewFor } from '../src/games/army/view';
import { PRESETS, SETUP_POINTS, setupType } from '../src/games/army/setup';
import { PIECES_PER_SIDE, parseBoard, typeOf } from '../src/games/army/pieces';
import * as sh from '../src/games/showhand';
import { createPool, type PoolState } from '../src/games/pool/game';
import { poolBot } from '../src/games/pool/bot';
import { H, W, simulate } from '../src/games/pool/physics';

/*
 * 貓哥（人馬王專用）：有隱藏資訊的遊戲是透視，其他遊戲是電腦提示。
 * 這裡測畫面用到的純函式：透視看到的一定是牌局裡真正的牌，提示的一桿真的打得進。
 */

const at = 1_700_000_000_000;
const players = [{ id: 'player1', name: '甲' }, { id: 'player2', name: '乙' }];

test('貓哥透視 · 陸軍棋佈陣中看得到對手目前的草稿，自己那一邊不重複列出', () => {
    let s = createArmy(players, {}, at);
    s = draftSetup(s, 1, PRESETS[2].setup) ?? s;
    const draft = s.pos.setups[1];
    assert.equal(draft.length, PIECES_PER_SIDE);
    const peek = peekTypes(s.pos, null, 0);
    for (let k = 0; k < PIECES_PER_SIDE; k++) assert.equal(peek[SETUP_POINTS[1][k]], setupType(draft, k), `第 ${k} 個位置`);
    for (const p of SETUP_POINTS[0]) assert.equal(peek[p], undefined);
    // 觀戰者兩邊都看得到（雙方都有草稿以後）
    s = draftSetup(s, 0, PRESETS[3].setup) ?? s;
    const watcher = peekTypes(s.pos, null, -1);
    assert.equal(Object.keys(watcher).length, SETUP_POINTS[0].length + SETUP_POINTS[1].length);
});

test('貓哥透視 · 陸軍棋開戰後，蓋著的敵子都對得上完整盤面', () => {
    let s = createArmy(players, {}, at);
    s = lockSetup(s, 0, PRESETS[0].setup, at + 100)!;
    s = lockSetup(s, 1, PRESETS[1].setup, at + 200)!;
    assert.equal(s.pos.phase, 'play');
    const view = viewFor(gameOf(s), 0);
    const peek = peekTypes(s.pos, view, 0);
    const full = parseBoard(s.pos.board);
    const hidden = [...view.board].flatMap((ch, p) => (ch === 'X' || ch === 'x' ? [p] : []));
    assert.equal(hidden.length, PIECES_PER_SIDE);
    assert.deepEqual(Object.keys(peek).map(Number).sort((a, b) => a - b), hidden);
    for (const p of hidden) assert.equal(peek[p], typeOf(full[p]));
});

test('貓哥透視 · 梭哈預知下一輪明牌：真的發下去就是這幾張', () => {
    const three = ['A', 'B', 'C'].map(id => ({ id, name: id }));
    let s = sh.createShowHandGame(three, {}, sh.seededRng(643));
    const street = s.street;
    const next = sh.peekNextCards(s);
    assert.equal(next.size, 3);
    // 別人的整手牌型（觀看者自己看不到別人的底牌，透視才看得到）
    const other = s.players.find(p => p.id !== 'A')!;
    assert.equal(sh.viewFor(s, 'A').players.find(p => p.id === other.id)!.hole, null);
    assert.match(sh.peekHandText(s, other.id), /^透視：/);
    // 大家都過牌，發下一輪
    for (let guard = 0; s.street === street && s.currentTurn && guard < 10; guard++) s = sh.runTimeoutStep(s, s.currentTurn)!;
    assert.equal(s.street, street + 1);
    for (const p of s.players) assert.deepEqual(p.up.at(-1), next.get(p.id), p.id);
});

test('貓哥提示 · 撞球建議的一桿不加瞄準誤差，模擬打得進', () => {
    const base = createPool(players);
    // 只剩黑 8：白球在中間，黑 8 在下方中袋正上方
    const balls = base.balls.map(b => ({ ...b, down: b.id !== 0 && b.id !== 8 }));
    balls[0] = { ...balls[0], x: W / 2, y: H / 2 - 40 };
    balls[8] = { ...balls[8], x: W / 2, y: H - 80 };
    const s: PoolState = { ...base, balls, shot: 7, breakShot: false, groups: ['solid', 'stripe'], turn: 0, inHand: false };
    const hint = poolBot(s, true);
    const result = simulate(s.balls, hint.angle, hint.power);
    assert.equal(result.first, 8);
    assert.ok(result.potted.includes(8));
    assert.ok(!result.potted.includes(0));
    // 電腦自己打的時候會加上瞄準誤差
    assert.notEqual(poolBot(s).angle, hint.angle);
});

test('貓哥提示 · 撞球最便宜的方案打不進時，往下挑試算打得進的一桿', () => {
    const base = createPool(players);
    // 只剩黑 8 在球桌另一頭：照成本排第一的方案只會碰到庫邊，提示要改選真的進袋的那一桿
    const balls = base.balls.map(b => ({ ...b, down: b.id !== 0 && b.id !== 8 }));
    balls[0] = { ...balls[0], x: 44, y: 281 };
    balls[8] = { ...balls[8], x: 949, y: 362 };
    const s: PoolState = { ...base, balls, shot: 3, breakShot: false, groups: ['solid', 'stripe'], turn: 0, inHand: false };
    const hint = poolBot(s, true);
    const result = simulate(s.balls, hint.angle, hint.power);
    assert.equal(result.first, 8);
    assert.ok(result.potted.includes(8));
    assert.ok(!result.potted.includes(0));
});
