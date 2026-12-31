import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool, judgePoolShot, normalizePool, onEight, resignPool, shootPool, type PoolState } from '../src/games/pool/game';
import { play, readAim } from '../src/games/pool/match';
import { canPlace, simulate } from '../src/games/pool/physics';

const seats = [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }];
const now = 100_000;
const start = () => createPool(seats);
const assigned = (): PoolState => ({ ...start(), shot: 1, breakShot: false, groups: ['solid', 'stripe'] });
const onBlack = (): PoolState => {
    const state = assigned();
    return { ...state, balls: state.balls.map(b => ({ ...b, down: b.id >= 1 && b.id <= 7 })) };
};
const judge = (s: PoolState, first: number | null, potted: number[], rail = false) =>
    judgePoolShot(s, { first, potted, rail });

test('8 號球開局有兩個不同的席位及完整球組，開球順序可交換', () => {
    const s = createPool(seats, 1);
    assert.equal(s.turn, 1);
    assert.equal(s.winner, null);
    assert.equal(s.breakShot, true);
    assert.equal(s.inHand, false);
    assert.deepEqual(s.groups, ['open', 'open']);
    assert.deepEqual(s.balls.map(b => b.id), Array.from({ length: 16 }, (_, id) => id));
    assert.ok(s.balls.every(b => !b.down));
    assert.throws(() => createPool([seats[0], seats[0]]));
    assert.throws(() => createPool([seats[1]]));
});

test('開球合法進球立即分色，同桿兩種球以先進的為準', () => {
    const s = start();
    const solid = judge(s, 1, [7, 15]);
    assert.deepEqual(solid.groups, ['solid', 'stripe']);
    assert.equal(solid.turn, 0);
    assert.equal(solid.breakShot, false);
    const stripe = judge(s, 2, [9, 1]);
    assert.deepEqual(stripe.groups, ['stripe', 'solid']);
    assert.equal(stripe.turn, 0);
    assert.deepEqual(s.groups, ['open', 'open']);
    const noBall = judge(s, 1, [], true);
    assert.equal(noBall.turn, 1);
    assert.equal(noBall.inHand, false);
    assert.deepEqual(noBall.groups, ['open', 'open']);
    const delayed = judge({ ...s, ...noBall }, 12, [15, 4]);
    assert.deepEqual(delayed.groups, ['solid', 'stripe']);
    assert.equal(delayed.turn, 1);
});

test('開球黑 8 落袋重排，若同時洗袋則對方自由球開球；一般洗袋不分色', () => {
    const black = judge(start(), 1, [15, 8]);
    assert.equal(black.breakShot, true);
    assert.equal(black.turn, 0);
    assert.equal(black.winner, null);
    assert.deepEqual(black.groups, ['open', 'open']);
    const foul = judge(start(), 1, [8, 0]);
    assert.equal(foul.breakShot, true);
    assert.equal(foul.turn, 1);
    assert.equal(foul.inHand, true);
    const scratch = judge(start(), 2, [2, 0]);
    assert.equal(scratch.inHand, true);
    assert.equal(scratch.breakShot, false);
    assert.deepEqual(scratch.groups, ['open', 'open']);
});

test('開放球桌先碰 8、未碰球、未碰庫、先碰對方球、白球落袋均為犯規', () => {
    for (const r of [
        judge(start(), 8, [3]),
        judge(assigned(), null, [], true),
        judge(assigned(), 1, []),
        judge(assigned(), 9, [1]),
        judge(assigned(), 1, [0, 1], true),
        judge(onBlack(), 15, [15]),
    ]) {
        assert.equal(r.turn, 1);
        assert.equal(r.inHand, true);
        assert.equal(r.status, 'playing');
    }
});

test('先碰己方球後碰庫或任何進球均合法，只有進自己球才可續桿', () => {
    const s = assigned();
    assert.equal(judge(s, 1, [2, 12]).turn, 0);
    for (const r of [judge(s, 1, [15]), judge(s, 1, [], true)]) {
        assert.equal(r.turn, 1);
        assert.equal(r.inHand, false);
        assert.deepEqual(r.groups, s.groups);
    }
    assert.equal(judge({ ...s, turn: 1 }, 15, [9]).turn, 1);
});

test('清空己方球後下一桿才可進黑 8，提早進、洗袋或先碰其他球均判負', () => {
    const s = onBlack();
    assert.equal(onEight(s, 0), true);
    assert.equal(onEight(s, 1), false);
    const win = judge(s, 8, [8]);
    assert.equal(win.winner, 0);
    assert.equal(win.status, 'ended');
    const last = { ...s, balls: s.balls.map(b => b.id === 7 ? { ...b, down: false } : b) };
    assert.equal(onEight(last, 0), false);
    for (const r of [
        judge(last, 7, [7, 8]),
        judge(s, 8, [8, 0]),
        judge(s, 15, [8]),
        judge({ ...start(), breakShot: false }, 1, [8]),
    ]) {
        assert.equal(r.winner, 1);
        assert.equal(r.inHand, false);
        assert.equal(r.status, 'ended');
    }
});

test('擊球拒絕觀戰者、非輪次、過期桿數、不合法力道及非有限值', () => {
    const s = start();
    const attempt = (id: string, shot: number, angle = 0, power = 1, time = now) =>
        shootPool(s, id, shot, angle, power, s.balls[0], time);
    assert.equal(attempt('watch', 0), null);
    assert.equal(attempt('b', 0), null);
    assert.equal(attempt('a', 1), null);
    assert.equal(attempt('a', 0, NaN), null);
    assert.equal(attempt('a', 0, 0, 0.04), null);
    assert.equal(attempt('a', 0, 0, 1.01), null);
    assert.equal(attempt('a', 0, 0, Infinity), null);
    assert.equal(attempt('a', 0, 0, 1, NaN), null);
});

test('真實擊球不修改原球桌，動畫可由初始球位重播，時間到後才可擊下一桿', () => {
    const s = start();
    const original = structuredClone(s);
    const r = shootPool(s, 'a', 0, 0, 0.05, { x: 300, y: 100 }, now);
    assert.ok(r?.last);
    assert.deepEqual(s, original);
    assert.deepEqual(r.last.balls, s.balls);
    assert.equal(r.last.by, 0);
    assert.equal(r.last.at, now);
    assert.equal(r.shot, 1);
    assert.ok(r.last.duration > 0);
    const replay = simulate(r.last.balls, r.last.angle, r.last.power, true);
    assert.deepEqual(replay.potted, r.last.potted);
    assert.equal(replay.duration, r.last.duration);
    const unlocked = now + r.last.duration;
    const shoot = (time: number, shot: number) => shootPool(r, r.players[r.turn].id, shot, 0, 1, r.balls[0], time);
    assert.equal(shoot(unlocked - 1, 1), null);
    assert.equal(shoot(unlocked, 0), null);
    assert.ok(shoot(unlocked, 1));
});

test('自由球不允許重疊或越界，合法擺球位置會保存在重播起點', () => {
    const s = { ...assigned(), inHand: true };
    const shoot = (point: { x: number; y: number }) => shootPool(s, 'a', 1, 0, 0.05, point, now);
    assert.equal(shoot({ x: -1, y: 100 }), null);
    assert.equal(shoot({ x: NaN, y: 100 }), null);
    assert.equal(shoot(s.balls[1]), null);
    const r = shoot({ x: 100, y: 100 });
    assert.ok(r?.last);
    assert.deepEqual(r.last.balls[0], { id: 0, x: 100, y: 100, down: false });
    assert.ok(r.inHand);
    assert.ok(!r.balls[0].down && canPlace(r.balls, r.balls[0]));
});

test('認輸可在對方輪次或動畫中提出，觀戰者、重複認輸與結束後出桿不生效', () => {
    const s = start();
    assert.equal(resignPool(s, 'watch'), null);
    assert.equal(resignPool(s, 'b')?.winner, 0);
    const rolling = shootPool(s, 'a', 0, 0, 0.5, s.balls[0], now);
    assert.ok(rolling);
    const over = resignPool(rolling, 'a');
    assert.ok(over);
    assert.equal(over.winner, 1);
    assert.equal(resignPool(over, 'b'), null);
    assert.equal(shootPool(over, 'b', over.shot, 0, 1, over.balls[0], now + 50000), null);
});

test('Firebase 物件化球位、遺漏空進球名單與空 winner，數字 0 的勝方都正確還原', () => {
    const s = start();
    const r = shootPool(s, 'a', 0, 0, 0.05, s.balls[0], now);
    assert.ok(r?.last);
    assert.deepEqual(r.last.potted, []);
    const data = {
        ...r, winner: undefined, balls: { ...r.balls }, players: { ...r.players }, groups: { ...r.groups },
        last: { ...r.last, potted: undefined, balls: { ...r.last.balls } },
    };
    assert.deepEqual(normalizePool(data), r);
    const over = resignPool(r, 'b');
    assert.deepEqual(normalizePool(over), over);
    assert.throws(() => normalizePool({ ...r, balls: r.balls.slice(1) }));
});

test('只有目前出桿者的同桿瞄準會還原，自由球無法覆蓋其他球或放進袋口', () => {
    const s = start();
    const preview = {actor:'a',shot:0,point:{x:100,y:100},placing:true,power:.5,angle:1.15};
    assert.deepEqual(readAim(preview,s),{point:{x:s.balls[0].x,y:s.balls[0].y},placing:false,power:.5,angle:1.15});
    for (const changes of [{actor:'b'}, {actor:'watcher'}, {shot:1}, {power:0}, {point:null}, {angle:NaN}]) {
        assert.equal(readAim({...preview,...changes},s),undefined);
    }
    const free = {...s,inHand:true};
    assert.equal(readAim({...preview,point:s.balls[1]},free),undefined);
    assert.equal(readAim({...preview,point:{x:2,y:2}},free),undefined);
    assert.deepEqual(readAim(preview,free)?.point,preview.point);
    assert.equal(readAim(preview,free)?.placing,true);
});

test('觀眾不能出桿、申請獲勝或認輸，真人對手離房或離線滿一分鐘才能判勝', () => {
    const s = start();
    const aim = {angle:0,power:.9,point:s.balls[0],placing:false};
    const shot = {type:'shoot' as const,shot:0,aim};
    assert.equal(play(s,'watcher',shot,now),null);
    assert.equal(play(s,'watcher',{type:'resign'},now),null);
    assert.equal(play(s,'watcher',{type:'claim'},now,70_000),null);
    assert.equal(play(s,'b',shot,now),null);
    assert.equal(play(s,'a',{...shot,aim:{...aim,placing:true}},now),null);
    for (const age of [-Infinity,-1,0,59_999,NaN]) assert.equal(play(s,'a',{type:'claim'},now,age),null);
    const left = play(s,'b',{type:'claim'},now,Infinity)!;
    assert.equal(left.status,'ended');
    assert.equal(left.winner,1);
    assert.equal(left.message,'甲 已離開，乙 獲勝');
    const win = play(s,'a',{type:'claim'},now,60_000)!;
    assert.equal(win.status,'ended');
    assert.equal(win.winner,0);
    assert.match(win.message,/離線超過一分鐘/);
    assert.equal(play(win,'b',{type:'claim'},now,90_000),null);
    const bot = createPool([seats[0],{id:'bot_1',name:'電腦'}]);
    for (const age of [99_000,Infinity]) assert.equal(play(bot,'a',{type:'claim'},now,age),null);
});
