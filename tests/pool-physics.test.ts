import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poolBot } from '../src/games/pool/bot';
import { createPool, shootPool, type PoolState } from '../src/games/pool/game';
import {
    W, H, R, POCKETS, rack, canPlace, guide, simulate, powerForDistance, type Ball,
} from '../src/games/pool/physics';

function table(...positions: [number, number, number][]): Ball[] {
    const balls = rack().map(b => ({ ...b, down: true }));
    for (const [id, x, y] of positions) balls[id] = { id, x, y, down: false };
    return balls;
}

function checkLayout(balls: Ball[]) {
    assert.equal(balls.length, 16);
    balls.forEach((b, i) => {
        assert.equal(b.id, i);
        assert.ok(b.x >= 0 && b.x <= W && b.y >= 0 && b.y <= H);
        if (!b.down) {
            for (const other of balls.slice(i + 1)) {
                if (!other.down) assert.ok(Math.hypot(b.x - other.x, b.y - other.y) >= 2 * R - 1e-6);
            }
        }
    });
}

test('8 號球物理 · 開局黑 8 居中、底角一花一色、自由球不可放在袋口或壓到子球', () => {
    const balls = rack();
    checkLayout(balls);
    assert.equal(balls[8].y, H / 2);
    assert.equal(balls.filter(b => b.x === balls[8].x).length, 3);
    const row = balls.filter(b => b.x === Math.max(...balls.map(ball => ball.x))).sort((a, b) => a.y - b.y);
    assert.equal(row.length, 5);
    assert.notEqual(row[0].id < 8, row[4].id < 8);
    assert.ok(canPlace(balls, balls[0]));
    assert.ok(canPlace(balls, { x: balls[1].x - 2 * R, y: H / 2 }));
    assert.ok(!canPlace(balls, { x: balls[1].x - 2 * R + 0.01, y: H / 2 }));
    for (const point of [{ x: R, y: R }, { x: W / 2, y: R }, { x: W - R + 0.01, y: 100 }, { x: NaN, y: 100 }]) {
        assert.equal(canPlace(balls, point), false);
    }
    balls[1].down = true;
    assert.ok(canPlace(balls, balls[1]));
});

test('8 號球物理 · 瞄準線停在最先碰到的球、庫邊或袋角，忽略已進袋的球', () => {
    const balls = table([0, 250, 250], [2, 685, 250], [11, 450, 250]);
    assert.deepEqual(guide(balls, 0), { end: { x: 422, y: 250 }, target: 11 });
    assert.equal(simulate(balls, 0, 1).first, 11);
    balls[11].down = true;
    assert.equal(guide(balls, 0).target, 2);
    assert.deepEqual(guide(balls, Math.PI), { end: { x: R, y: 250 }, target: null });
    const jaw = table([0, 474, 180]);
    assert.ok(Math.abs(guide(jaw, -Math.PI / 2).end.y - Math.sqrt(R ** 2 - 8 ** 2)) < 1e-6);
    const bounce = simulate(jaw, -Math.PI / 2, powerForDistance(300), true);
    assert.ok(!bounce.balls[0].down && bounce.balls[0].x > 500);
    assert.equal(bounce.events[0].type, 'rail');
});

test('8 號球物理 · 力道換算、自然停止及貼庫越過中袋不被吸進去', () => {
    const balls = table([0, 100, R]);
    assert.equal(powerForDistance(-5), 0);
    assert.equal(powerForDistance(10000), 1);
    for (const distance of [10, 80, 240, 550, 750]) {
        const shot = simulate(balls, 0, powerForDistance(distance));
        assert.equal(shot.balls[0].down, false);
        assert.ok(Math.abs(shot.balls[0].x - 100 - distance) < 0.001);
        assert.equal(shot.balls[0].y, R);
        assert.ok(shot.duration > 0 && shot.duration < 3000);
    }
    for (const p of [0, -1, NaN]) {
        const shot = simulate(balls, 0, p, true);
        assert.equal(shot.duration, 0);
        assert.deepEqual(shot.frames, [balls]);
        assert.equal(shot.first, null);
    }
});

test('8 號球物理 · 任一袋口均可洗袋，入袋座標和時間可供動畫、音效使用', () => {
    const balls = table([0, 500, 250]);
    for (const pocket of POCKETS) {
        const angle = Math.atan2(pocket.y - 250, pocket.x - 500);
        const shot = simulate(balls, angle, 1, true);
        assert.deepEqual(shot.potted, [0]);
        assert.equal(shot.first, null);
        assert.equal(shot.rail, false);
        assert.deepEqual(shot.balls[0], { id: 0, x: pocket.x, y: pocket.y, down: true });
        assert.deepEqual(shot.events.map(e => e.type), ['pot']);
        assert.ok(shot.events[0].at > 0 && shot.events[0].at <= shot.duration);
        assert.deepEqual(shot.frames.at(-1), shot.balls);
    }
});

test('8 號球物理 · 接觸子球後才開始計碰庫，直接入袋也能判定第一顆球', () => {
    const balls = table([0, 250, 250], [4, 400, 250]);
    const soft = simulate(balls, 0, powerForDistance(225));
    assert.equal(soft.first, 4);
    assert.equal(soft.rail, false);
    assert.ok(soft.balls[4].x > 490 && soft.balls[4].x < 505);
    const kick = simulate(balls, Math.PI, powerForDistance(1300), true);
    assert.deepEqual(kick.events.map(e => e.type), ['rail', 'hit']);
    assert.equal(kick.first, 4);
    assert.equal(kick.rail, false);
    const direct = simulate(balls, 0, powerForDistance(900), true);
    assert.deepEqual(direct.events.map(e => e.type), ['hit', 'rail']);
    assert.equal(direct.rail, true);
    const pot = simulate(table([0, 500, 350], [7, 500, 210]), -Math.PI / 2, 0.35);
    assert.equal(pot.first, 7);
    assert.deepEqual(pot.potted, [7]);
    assert.equal(pot.rail, false);
});

test('8 號球物理 · 強力開球散開、回放等距、試算和重連重播結果一致', () => {
    const balls = rack();
    const shot = simulate(balls, 0, 1, true);
    assert.deepEqual(balls, rack());
    assert.equal(shot.first, 1);
    assert.equal(shot.rail, true);
    assert.ok(shot.balls.filter(b => b.id && Math.hypot(b.x - balls[b.id].x, b.y - balls[b.id].y) > 50).length >= 8);
    assert.equal(shot.duration, (shot.frames.length - 1) * 20);
    assert.deepEqual(shot.frames[0], balls);
    assert.deepEqual(shot.frames.at(-1), shot.balls);
    shot.frames.forEach(checkLayout);
    assert.ok(shot.events.length > 1);
    shot.events.forEach((e, i) => {
        assert.ok(e.at >= (shot.events[i - 1]?.at ?? 0) && e.at <= shot.duration);
        assert.ok(e.strength > 0 && e.strength <= 1);
    });
    assert.deepEqual(simulate([...balls].reverse(), 0, 1), { ...shot, frames: [], events: [] });
    assert.deepEqual(simulate(JSON.parse(JSON.stringify(balls)), 0, 1, true), shot);
});

test('8 號球物理 · 斜擊與連鎖碰撞不穿球、不穿庫、不重複進袋', () => {
    for (let i = 0; i < 32; i++) {
        const balls = rack();
        const angle = (i - 16) * 0.005;
        const shot = simulate(balls, angle, 1, true);
        assert.equal(shot.first, guide(balls, angle).target);
        assert.equal(shot.potted.length, new Set(shot.potted).size);
        assert.ok(shot.potted.every(id => shot.balls[id].down));
        assert.ok(shot.duration < 10000);
        shot.frames.forEach(checkLayout);
    }
});

function position(balls: Ball[]): PoolState {
    return {
        ...createPool([{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }]),
        balls, shot: 1, groups: ['solid', 'stripe'], breakShot: false,
    };
}

function playBot(state: PoolState): PoolState {
    const { point, angle, power } = poolBot(state);
    const result = shootPool(state, state.players[state.turn].id, state.shot, angle, power, point, state.shot * 11000);
    assert.ok(result?.last);
    return result;
}

test('8 號球電腦 · 選對己方球，能直進、切中袋、清台後進黑 8', () => {
    const direct = position(table([0, 500, 350], [3, 500, 160], [8, 500, 450], [10, 510, 410]));
    const copy = structuredClone(direct);
    const scored = playBot(direct);
    assert.deepEqual(direct, copy);
    assert.deepEqual(poolBot(direct), poolBot(copy));
    assert.equal(scored.inHand, false);
    assert.equal(scored.turn, 0);
    assert.deepEqual(scored.last?.potted, [3]);
    const cut = position(table([0, 300, 200], [2, 425, 100], [8, 500, 380], [11, 700, 170]));
    assert.deepEqual(playBot(cut).last?.potted, [2]);
    const black = position(table([0, 500, 350], [8, 500, 160], [10, 500, 410]));
    assert.equal(playBot(black).winner, 0);
});

test('8 號球電腦 · 被擋住時可以先碰庫解球，拿到自由球時另選合法球位', () => {
    const blocked = position(table([0, 200, 250], [8, 465, 240], [9, 570, 250], [4, 750, 260]));
    const { angle, power } = poolBot(blocked);
    const shot = simulate(blocked.balls, angle, power, true);
    assert.equal(shot.events[0].type, 'rail');
    assert.equal(shot.first, 4);
    assert.ok(shot.rail);
    assert.equal(playBot(blocked).inHand, false);
    const free = playBot({ ...blocked, inHand: true });
    assert.ok(free.last && canPlace(blocked.balls, free.last.balls[0]));
    assert.notDeepEqual(free.last.balls[0], blocked.balls[0]);
    assert.deepEqual(free.last.potted, [4]);
});

test('8 號球電腦 · 實戰反覆切換席位、分色、進球後繼續，直到有人合法獲勝', () => {
    let state = createPool([{ id: 'bot_a', name: '甲' }, { id: 'bot_b', name: '乙' }]);
    const played = new Set<number>();
    while (state.status === 'playing' && state.shot < 60) {
        played.add(state.turn);
        state = playBot(state);
        checkLayout(state.balls);
    }
    assert.equal(played.size, 2);
    assert.equal(state.status, 'ended');
    assert.equal(state.winner, state.last?.by);
    assert.ok(state.balls[8].down && !state.balls[0].down);
});
