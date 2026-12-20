import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Room } from '../src/types';
import { toFirebaseValue } from '../src/utils/firebaseValue';
import { boardModuleFor, BOARD_KIND_OF } from '../src/games/registry';
import { resolveOptions } from '../src/games/options';
import {
    GRACE_MS, acceptOffer, claimAbandon, deadlineOf, declineOffer, makeOffer, nextSeries, offerCooldown,
    rematchReady, resign, swappedSeats, timeout, wantRematch,
} from '../src/games/common/envelope';
import { seatInfo } from '../src/games/common/ui/seat';
import { createChess, normalizeChess, playChess } from '../src/games/chess/game';
import { createDarkChess, normalizeDarkChess, playDarkChess, seatColor } from '../src/games/darkchess/game';
import { publicView } from '../src/games/darkchess/view';
import { createXiangqi, normalizeXiangqi, playXiangqi, undoXiangqi } from '../src/games/xiangqi/game';
import { createGomoku, normalizeGomoku, playGomoku } from '../src/games/gomoku/game';
import { agreeGo, createGo, goClockPaused, goDeadline, normalizeGo, passGo, playGo, setInitialDead } from '../src/games/go/game';
import { armyDeadline, armyTimeout, createArmy, gameOf, lockSetup, normalizeArmy, playArmy } from '../src/games/army/game';
import { viewFor, viewLegalMoves } from '../src/games/army/view';
import { PRESETS } from '../src/games/army/setup';
import * as ar from '../src/games/army/ui/geometry';
import * as ch from '../src/games/chess/ui/geometry';
import * as dc from '../src/games/darkchess/ui/geometry';
import * as xq from '../src/games/xiangqi/ui/geometry';
import * as gm from '../src/games/gomoku/ui/geometry';
import * as go from '../src/games/go/ui/geometry';

const at = 1_700_000_000_000;
const players = [{ id: 'player1', name: '甲' }, { id: 'player2', name: '乙' }];
const room = { players } as Room;

// 模擬資料庫讀回的物件。Firebase 會省略空節點，再把部分陣列改成數字鍵。
function persisted(state: unknown) {
    return JSON.parse(JSON.stringify(toFirebaseValue(state), (_, value) => {
        if (value == null) return undefined;
        if (Array.isArray(value)) return value.length ? { ...value } : undefined;
        return value;
    }));
}

for (const type of Object.keys(BOARD_KIND_OF) as (keyof typeof BOARD_KIND_OF)[]) {
    const mod = boardModuleFor(type)!;
    test(`${mod.kind} · 預設不計時，重連後仍無截止時間`, () => {
        for (const options of [{}, resolveOptions(type, undefined)]) {
            const s = mod.normalize(persisted(mod.create(players, options, at)));
            assert.equal(mod.deadline ? mod.deadline(s) : deadlineOf(s), null);
        }
    });

    test(`${mod.kind} · 觀戰權限、離線判負、重連、雙方同意再戰`, () => {
        const original = mod.create(players, resolveOptions(type, {}, false), at);
        const s = mod.normalize(persisted(original));
        assert.deepEqual(s.seats, original.seats);
        assert.deepEqual(s.pos, original.pos);
        assert.equal(seatInfo(s, room, 'player1').myTurn, s.turn === 0);
        assert.deepEqual(seatInfo(s, room, 'observer'), { mySide: -1, spectating: true, playing: true, myTurn: false });
        assert.equal(seatInfo(s, { ...room, players: [] }, 'player1').spectating, true);
        assert.equal(resign(s, -1, at + 100), null);
        assert.equal(claimAbandon(s, -1, at + 70_000), null);
        assert.equal(makeOffer(s, -1, 'draw'), null);
        const finished = mod.normalize(persisted(claimAbandon(s, 1, at + 70_000)));
        assert.equal(finished.end?.winner, 1);
        assert.equal(finished.series.wins.player2, 1);
        assert.equal(wantRematch(finished, 'observer'), null);
        const one = wantRematch(finished, 'player1')!;
        assert.equal(rematchReady(one), false);
        const both = mod.normalize(persisted(wantRematch(one, 'player2')));
        assert.equal(rematchReady(both), true);
        const next = mod.create(mod.nextSeats?.(both) ?? swappedSeats(both), both.options, at + 80_000, nextSeries(both));
        assert.equal(next.series.no, 2);
        assert.equal(next.series.wins.player2, 1);
        assert.equal(next.status, 'playing');
        assert.equal(rematchReady(next), false);
    });

    test(`${mod.kind} · 入門電腦合法落子、重新讀取、單人再戰`, async () => {
        const botSeats = [{ id: 'bot_1', name: '電腦' }, players[1]];
        const initial = mod.create(botSeats, { ...resolveOptions(type, {}, true), level: '1' }, at);
        const s = mod.normalize(persisted(mod.kind === 'army'
            ? lockSetup(normalizeArmy(initial), 1, PRESETS[0].setup, at + 100)
            : initial));
        assert.equal(s.turn, 0);
        const act = await mod.botMove(s, 0);
        assert.ok(act);
        const moved = act(s, at + 1500);
        assert.ok(moved);
        assert.equal(moved.turn, 1);
        assert.equal(moved.ply, s.ply + 1);
        const restored = mod.normalize(persisted(moved));
        assert.deepEqual(restored.pos, moved.pos);
        assert.deepEqual(restored.history, moved.history);
        assert.equal(seatInfo(restored, room, 'player2').myTurn, true);
        const end = resign(restored, 1, at + 2000)!;
        assert.equal(rematchReady(wantRematch(end, 'player2')!), true);
    });
}

test('象棋 · 換手、悔棋、拒絕冷卻、求和', () => {
    const start = createXiangqi(players, {}, at);
    assert.equal(playXiangqi(start, 1, 54, 45, at + 100), null);
    const red = playXiangqi(start, 0, 54, 45, at + 100)!;
    const black = playXiangqi(red, 1, 27, 36, at + 200)!;
    const offer = normalizeXiangqi(persisted(makeOffer(black, 0, 'undo')));
    const back = acceptOffer(offer, 1, at + 300, undoXiangqi)!;
    assert.deepEqual(back.pos, start.pos);
    assert.equal(back.turn, 0);
    assert.equal(back.undos[0], 1);
    const rejected = declineOffer(offer, 1)!;
    assert.equal(offerCooldown(rejected, 0, 'undo'), 2);
    assert.equal(makeOffer(rejected, 0, 'undo'), null);
    const draw = acceptOffer(makeOffer(rejected, 0, 'draw')!, 1, at + 400, undoXiangqi)!;
    assert.equal(draw.status, 'ended');
    assert.equal(draw.end?.winner, null);
});

test('暗棋 · 翻子定色、隱藏暗子、讀回後不能再翻同一格', () => {
    const s = createDarkChess(players, {}, at);
    assert.equal('deal' in publicView(s, -1), false);
    const flipped = normalizeDarkChess(persisted(playDarkChess(s, 0, 5, 5, at + 100)));
    assert.notEqual(seatColor(flipped, 0), seatColor(flipped, 1));
    assert.equal(flipped.pos.board[5], s.pos.deal[5]);
    assert.equal(playDarkChess(flipped, 1, 5, 5, at + 200), null);
});

test('西洋棋 · 每步重連，愚人將死', () => {
    let s = createChess(players, {}, at);
    for (const [from, to] of [[13, 21], [52, 36], [14, 30], [59, 31]]) {
        const next = playChess(s, s.turn, { from, to }, s.turnStartedAt + 100);
        assert.ok(next);
        s = normalizeChess(persisted(next));
    }
    assert.equal(s.end?.reason, 'checkmate');
    assert.equal(s.end?.winner, 1);
});

test('五子棋 · 五子連線、勝負、逾時寬限', () => {
    let s = createGomoku(players, { clock: 'std' }, at);
    const deadline = deadlineOf(s)!;
    assert.equal(timeout(s, deadline + GRACE_MS), null);
    assert.equal(timeout(s, deadline + GRACE_MS + 1)?.end?.winner, 1);
    for (const p of [0, 15, 1, 16, 2, 17, 3, 18, 4]) {
        s = normalizeGomoku(persisted(playGomoku(s, s.turn, p, s.turnStartedAt + 100)));
    }
    assert.equal(s.end?.reason, 'five');
    assert.equal(s.end?.winner, 0);
    assert.equal(s.pos.line.length, 5);
});

test('圍棋 · 手動開啟計時後，數子仍有三分鐘確認時間', () => {
    let s = createGo(players, { size: '9', clock: 'auto' }, at);
    s = playGo(s, 0, 34, at + 100)!;
    s = passGo(s, 1, at + 200)!;
    s = passGo(s, 0, at + 300)!;
    assert.equal(goDeadline(s), at + 300 + 180_000);
});

test('圍棋 · 虛手、數子、重連後雙方同意結果', () => {
    let s = createGo(players, { size: '9' }, at);
    s = playGo(s, 0, 34, at + 100)!;
    s = playGo(s, 1, 22, at + 200)!;
    s = passGo(s, 0, at + 300)!;
    s = normalizeGo(persisted(passGo(s, 1, at + 400)));
    assert.ok(goClockPaused(s));
    assert.equal(goDeadline(s), null);
    assert.equal(agreeGo(s, 0, at + 450), null);
    s = setInitialDead(s, 1, [], at + 500)!;
    assert.equal(goDeadline(s), null);
    assert.equal(agreeGo(s, 0, at + 550, 'stale'), null);
    s = normalizeGo(persisted(agreeGo(s, 0, at + 600)));
    assert.equal(s.status, 'playing');
    const finished = agreeGo(s, 1, at + 700)!;
    assert.equal(finished.end?.reason, 'score');
    assert.deepEqual(finished.left, s.left);
});

test('陸軍棋 · 預設佈陣不會自動開戰，開戰後不跳步', () => {
    let s = createArmy(players, {}, at);
    assert.equal(armyTimeout(s, at + 180_000), null);
    s = lockSetup(s, 0, PRESETS[0].setup, at + 200_000)!;
    s = normalizeArmy(persisted(lockSetup(s, 1, PRESETS[1].setup, at + 210_000)));
    assert.equal(s.pos.phase, 'play');
    assert.equal(armyDeadline(s), null);
    assert.equal(armyTimeout(s, at + 300_000), null);
});

test('陸軍棋 · 隱藏敵方佈陣、觀戰無合法步、步時到跳過', () => {
    let s = createArmy(players, { setup: '90', step: '30' }, at);
    assert.equal(armyDeadline(s), at + 90_000);
    s = lockSetup(s, 0, PRESETS[0].setup, at + 100)!;
    s = normalizeArmy(persisted(lockSetup(s, 1, PRESETS[1].setup, at + 200)));
    const watcher = viewFor(gameOf(s), -1);
    assert.deepEqual(watcher.setups, ['', '']);
    assert.match(watcher.board, /^[Xx.]+$/);
    assert.deepEqual(viewLegalMoves(watcher), []);
    const move = viewLegalMoves(viewFor(gameOf(s), 0))[0];
    s = playArmy(s, 0, move.from, move.to, at + 300)!;
    const expired = armyTimeout(s, armyDeadline(s)! + GRACE_MS + 1)!;
    assert.equal(expired.turn, 0);
    assert.equal(expired.pos.timeouts[1], 1);
});

test('六種棋盤 · 各種尺寸與方向的每個棋子中心對應正確的點擊位置', () => {
    for (const flip of [true, false]) {
        for (let i = 0; i < 64; i++) assert.equal(ch.squareFromPoint(...ch.squareXY(i, flip), flip), i);
        for (let i = 0; i < 90; i++) assert.equal(xq.squareFromPoint(...xq.squareXY(i, flip), flip), i);
        for (let i = 0; i < 60; i++) assert.equal(ar.pointFromXY(...ar.pointXY(i, flip), flip), i);
    }
    for (let i = 0; i < 32; i++) assert.equal(dc.squareFromPoint(...dc.squareXY(i)), i);
    for (const n of [9, 13, 19]) {
        const grid = go.gridOf(n);
        for (let i = 0; i < n * n; i++) assert.equal(go.pointAt(grid, ...go.pointXY(grid, i)), i);
    }
    for (const n of [15, 19]) {
        const grid = gm.gridOf(n);
        for (let i = 0; i < n * n; i++) assert.equal(gm.pointAt(grid, ...gm.pointXY(grid, i)), i);
    }
});
