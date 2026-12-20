import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mj from '../src/utils/mahjongEngine';
import * as bt from '../src/utils/bigTwoEngine';
import * as sv from '../src/games/sevens';
import * as sh from '../src/games/showhand';
import { resolveOptions, tableSizeOf } from '../src/games/options';
import { toFirebaseValue } from '../src/utils/firebaseValue';
import { nextTurnStamp, tableTurnStart } from '../src/utils/tableClock';

const seats = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `bot_${i}`, name: `玩家${i}` }));
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

// Firebase 會刪掉空值、空陣列，並可能把陣列轉成具有數字鍵的物件。
function persisted(state: unknown) {
    return JSON.parse(JSON.stringify(toFirebaseValue(state), (_, value) => {
        if (value == null) return undefined;
        if (Array.isArray(value)) return value.length ? { ...value } : undefined;
        return value;
    }));
}

test('四款牌桌預設不計時，可選擇原有時限', () => {
    for (const game of ['big_two', 'mahjong'] as const) {
        assert.equal(resolveOptions(game, undefined).clock, 'none');
        assert.equal(resolveOptions(game, { clock: 'standard' }).clock, 'standard');
    }
    for (const timed of [false, true]) {
        const seven = sv.optionsFromRoom(resolveOptions('sevens', timed ? { turn: '15' } : undefined), 4);
        assert.equal(seven.spectators, false);
        assert.equal(sv.turnLimitMs(sv.createSevensGame(seats(4), seven)), timed ? 15_000 : 0);
        const rules = sh.rulesFromRoom(resolveOptions('show_hand', timed ? { turnSeconds: '20' } : undefined), 4);
        assert.equal(rules.spectators, false);
        const state = sh.normalizeShowHandState(persisted(sh.createShowHandGame(seats(4), rules)));
        assert.equal(sh.turnInfo(state).limitMs, timed ? 20_000 : 0);
        assert.equal(sh.turnInfo(state).bankMs, timed ? 60_000 : 0);
        const choosing = sh.createShowHandGame(seats(4), { ...rules, chooseUp: true });
        assert.equal(sh.turnInfo(choosing).limitMs, timed ? 10_000 : 0);
    }
});

test('牌桌重連 · 不同裝置依同一伺服器時間倒數，託管不重設時限', () => {
    const timestamp = 500_000;
    for (const normalize of [mj.normalizeMahjongState, bt.normalizeBigTwoState, sh.normalizeShowHandState, sv.normalizeSevensState]) {
        const s = normalize({ turnStartedAt: timestamp });
        assert.equal(s.turnStartedAt, timestamp);
        const serverNow = timestamp + 7_400;
        for (const offset of [-400, 1_800]) {
            const localNow = serverNow - offset;
            assert.equal(localNow - tableTurnStart('reconnect', s.turnStartedAt, offset), 7_400);
        }
    }
    const stamp = () => ({ stamp: true });
    assert.equal(nextTurnStamp(timestamp, 'turn1', 'turn1', stamp), timestamp);
    assert.deepEqual(nextTurnStamp(timestamp, 'turn1', 'turn2', stamp), stamp());
    assert.equal(tableTurnStart('legacy', undefined, 0), tableTurnStart('legacy', undefined, 0));
});

for (const n of [3, 4]) {
    test(`麻將 ${n} 人 · 重讀進度、逾時代打、結算和下一局`, () => {
        const rng = sh.seededRng(n * 99);
        let s = mj.createMahjongGame(seats(n), rng);
        assert.equal(mj.runTimeoutStep(s, 'spectator'), null);
        for (let step = 0; step < 300 && s.gameStatus === 'playing'; step++) {
            if (step % 5 === 0) s = mj.normalizeMahjongState(persisted(s));
            const actor = mj.getPendingActorId(s);
            const next = step === 0 ? mj.runTimeoutStep(s, actor) : mj.runBotStep(s, actor, rng);
            assert.ok(next, `第 ${step} 步 · ${actor} 無法動作`);
            s = next;
        }
        assert.equal(s.gameStatus, 'ended');
        assert.equal(sum(s.roundDeltas!), 0);
        assert.equal(mj.startNextMahjongRound(mj.normalizeMahjongState(persisted(s)), rng)?.gameStatus, 'playing');
    });

    test(`大老二 ${n} 人 · 開局、跳過限制、兩局結算`, () => {
        const rng = sh.seededRng(n * 271);
        let s = bt.createBigTwoGame(seats(n), rng, 2);
        assert.equal(bt.passTurn(s, s.currentTurn), null);
        assert.equal(bt.runBotStep(s, 'spectator'), null);
        for (let round = 1; round <= 2; round++) {
            for (let step = 0; step < 220 && s.gameStatus === 'playing'; step++) {
                if (step % 4 === 0) s = bt.normalizeBigTwoState(persisted(s));
                const next = step === 0 ? bt.runTimeoutStep(s, s.currentTurn) : bt.runBotStep(s, s.currentTurn);
                assert.ok(next, `第 ${step} 步無法動作`);
                s = next;
            }
            assert.equal(s.gameStatus, 'ended');
            assert.equal(sum(s.roundDeltas!), 0);
            assert.equal(bt.isMatchOver(s), round === 2);
            if (round === 1) s = bt.startNextGame(s, rng)!;
        }
        assert.equal(bt.startNextGame(s, rng), null);
    });

    test(`牌七 ${n} 人 · 觀戰隱藏手牌、逾時代打、接牌與蓋牌`, () => {
        const rng = sh.seededRng(n + 17);
        let s = sv.createSevensGame(seats(n), {}, rng);
        assert.equal(sv.runBotStep(s, 'spectator'), null);
        for (let step = 0; step < 60 && s.gameStatus === 'playing'; step++) {
            s = sv.normalizeSevensState(persisted(s));
            const spectator = sv.viewFor(s, null);
            assert.equal(spectator.seat, -1);
            assert.deepEqual(spectator.hand, []);
            assert.deepEqual(spectator.covered, []);
            assert.deepEqual(spectator.playable, []);
            const next = step === 0 ? sv.runTimeoutStep(s, s.currentTurn) : sv.runBotStep(s, s.currentTurn, { level: 1 });
            assert.ok(next, `第 ${step} 步無法動作`);
            s = next;
        }
        assert.equal(s.gameStatus, 'ended');
        assert.equal(sum(s.players.map(p => p.score)), 0);
        assert.equal(sv.startNextGame(s, rng)?.gameStatus, 'playing');
    });
}

for (const n of [2, 3, 4, 5, 6]) {
    test(`梭哈 ${n} 人 · 桌位、下注、底牌保密、開牌與籌碼守恆`, () => {
        const rng = sh.seededRng(17 + n);
        const options = resolveOptions('show_hand', { seats: String(n), level: '1', chooseUp: 'on', totalHands: '10' }, true);
        assert.equal(tableSizeOf('show_hand', options), n);
        let s = sh.createShowHandGame(seats(n), sh.rulesFromRoom(options, n), rng);
        assert.equal(s.rules.deckSize, n === 6 ? 32 : 28);
        assert.equal(s.phase, 'choose');
        assert.equal(sh.runBotStep(s, 'spectator'), null);
        for (let step = 0; step < 900 && !sh.isMatchOver(s); step++) {
            s = sh.normalizeShowHandState(persisted(s));
            const spectator = sh.viewFor(s, null);
            assert.deepEqual(spectator.deck, []);
            for (const p of spectator.players) {
                assert.deepEqual(p.pending, []);
                if (!p.shown) assert.equal(p.hole, null);
            }
            const actor = sh.turnInfo(s).actors[0];
            const next = s.gameStatus === 'ended' ? sh.startNextHand(s, rng) : sh.runBotStep(s, actor);
            assert.ok(next, `第 ${step} 步 · ${actor} 無法動作`);
            s = next;
            assert.equal(sum(s.players.map(p => p.chips)) + sh.potTotal(s), sh.startChipsOf(s.rules) * n);
        }
        assert.ok(sh.isMatchOver(s));
        assert.equal(sh.startNextHand(s, rng), null);
    });
}

test('梭哈 · 真人預選、逾時、離開後電腦接手', () => {
    const players = ['A', 'B', 'C'].map(id => ({ id, name: id }));
    let s = sh.createShowHandGame(players, {}, sh.seededRng(643));
    const actor = s.currentTurn;
    assert.deepEqual(sh.preActionMove(s, actor, 'check_fold'), { type: 'check' });
    const next = sh.runTimeoutStep(s, actor);
    assert.ok(next);
    assert.equal(next.log.at(-1)?.action, 'check');
    s = next;
    const gone = s.currentTurn;
    const left = sh.leaveSeat(s, gone);
    assert.ok(left);
    const p = left.players.find(o => o.id === gone)!;
    assert.ok(p.left && p.folded && p.botControl);
    assert.equal(sh.runTimeoutStep(left, gone), null);
});
