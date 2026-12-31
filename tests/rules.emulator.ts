/** 只對獨立的本機 demo 專案執行。每個案例會重建整個測試資料庫。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeApp, deleteApp, setLogLevel } from 'firebase/app';
import {
    connectDatabaseEmulator, get, getDatabase, goOffline, increment, onDisconnect, push, ref,
    remove, runTransaction, serverTimestamp, set, update, type Database,
} from 'firebase/database';
import { rulesVersion, scoredBoards } from '../scripts/database-rules';
import { boardModuleOfKind } from '../src/games/registry';
import { createGomoku, normalizeGomoku, playGomoku } from '../src/games/gomoku/game';
import { claimAbandon, finish, resign } from '../src/games/common/envelope';
import { createPool, normalizePool, shootPool } from '../src/games/pool/game';
import { normalizeSevensState } from '../src/games/sevens/normalize';
import { runBotStep as stepSevens } from '../src/games/sevens/control';
import { createSevensGame } from '../src/games/sevens/engine';
import { normalizeShowHandState } from '../src/games/showhand/normalize';
import { createShowHandGame, runBotStep as stepShowHand, turnInfo } from '../src/games/showhand/game';
import { normalizeWerewolfState } from '../src/games/werewolf/normalize';
import { createWerewolfGame, advance } from '../src/games/werewolf/engine';
import { rulesFromRoom } from '../src/games/werewolf/rules';
import { resolveOptions } from '../src/games/options';
import { createBigTwoGame, normalizeBigTwoState, runBotStep as stepBigTwo } from '../src/utils/bigTwoEngine';
import { createMahjongGame, getPendingActorId, normalizeMahjongState, runBotStep as stepMahjong } from '../src/utils/mahjongEngine';
import { toFirebaseValue } from '../src/utils/firebaseValue';
import { GAME_CONFIGS } from '../src/utils/gameConfig';
import type { GameType } from '../src/types';

const project = 'demo-chess-rules';
const host = '127.0.0.1';
const port = Number(process.env.CHESS_EMULATOR_PORT ?? process.env.VITE_DB_EMULATOR_PORT ?? 19037);
assert.match(project, /^demo-[a-z0-9-]+$/);
assert.equal(host, '127.0.0.1');
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
const endpoint = host + ':' + port;
if (process.env.FIREBASE_DATABASE_EMULATOR_HOST !== undefined) {
    assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, endpoint, '只允許指定的本機模擬器');
}
const base = 'http://' + endpoint;
const ns = '?ns=' + project;

async function admin(path: string, data?: unknown) {
    const response = await fetch(base + '/' + path + '.json' + ns, {
        method: data === undefined ? 'GET' : 'PUT',
        redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(data),
    });
    const body = await response.text();
    assert.ok(response.ok, body);
    return JSON.parse(body);
}

setLogLevel('error'); // 預期拒絕另由 denied 核對錯誤碼
const clients: Database[] = [];
const passwordClient = new Map<Database, Database>();
type Provider = 'google.com' | 'anonymous' | 'password' | 'custom';
function client(uid?: string, provider: Provider = 'google.com') {
    const app = initializeApp({ projectId: project, databaseURL: base + ns }, 'rules-' + clients.length);
    const db = getDatabase(app);
    connectDatabaseEmulator(db, host, port, uid ? {
        mockUserToken: { sub: uid, firebase: { sign_in_provider: provider, identities: {} } },
    } : undefined);
    clients.push(db);
    if (uid && provider === 'google.com') passwordClient.set(db, client(uid, 'password'));
    return db;
}

const a = client('u1'), b = client('u2'), watch = client('u3'), outside = client('u4');
const extra = client('u5'), manager = client('u6'), fresh = client('new');
const accounts = { u1: '甲', u2: '乙', u3: '觀', u4: 'AbC', u5: '候', u6: 'mouse530' };
const zero = { wins: 0, losses: 0, surrenders: 0, runaways: 0, rejections: 0 };
const now = serverTimestamp;
const profile = () => ({ ...zero, isOnline: true, lastOnline: 123, sessionId: 'first' });
const seat = (id: string) => ({ id, name: id });
const pair = ['甲', '乙'].map(seat);
const four = [...pair, seat('bot_1'), seat('bot_2')];
const start = () => createGomoku(pair, {}, 500);
const ended = () => finish(start(), 0, 'resign', 1000);
const match = { gameId: 'g', seats: { 甲: true, 乙: true } };
const game = 'games/r/g', room = 'rooms/r', round = room + '/match';
const collections = ['rooms', 'members', 'secrets', 'knocks', 'chat', 'games', 'voice', 'results'];
const person = (role = 'player') => ({ role, at: 123 });
const join = (role = 'player') => ({ role, at: now() });
function lobby(gameType: GameType = 'gomoku', locked = false) {
    const { minPlayers, maxPlayers } = GAME_CONFIGS[gameType];
    return {
        hostId: '甲', gameType, minPlayers, maxPlayers, createdAt: 123, locked, rev: 0,
        allowSpectators: true, fillWithBots: false, options: resolveOptions(gameType, undefined),
    };
}
function fixture() {
    return {
        accounts, names: Object.fromEntries(Object.entries(accounts).map(([uid, id]) => [id.toLowerCase(), uid])),
        users: Object.fromEntries(Object.values(accounts).map(id => [id, profile()])),
        rooms: { r: lobby() }, members: { r: { 甲: person(), 乙: person(), 觀: person('watch'), 候: person() } },
    };
}
async function playing(state: unknown = start(), gameType: GameType = 'gomoku') {
    await admin('v2', {
        ...fixture(), rooms: { r: { ...lobby(gameType), match } }, games: { r: { g: state } },
    });
}
before(async () => {
    await admin('.settings/rules', JSON.parse(await readFile('database.rules.json', 'utf8')));
});
beforeEach(async () => { await admin('', { v2: fixture() }); });
after(async () => {
    await Promise.all(clients.map(db => deleteApp(db.app)));
});

const at = (db: Database, path: string) => ref(db, 'v2/' + path);
type Patch = Record<string, unknown>;
async function denied(operation: Promise<unknown>, label = '') {
    await assert.rejects(operation, /permission[_ ]denied/i, label);
}

// 同一個 uid、相同的資料和路徑，只換登入方式。先測拒絕，避免成功寫入改變前置條件。
async function withProviderCheck<T>(db: Database, path: string, operation: (client: Database) => Promise<T>) {
    const password = passwordClient.get(db);
    if (password) await denied(operation(password), '密碼登入 ' + path);
    return operation(db);
}
const put = (db: Database, path: string, value: unknown) =>
    withProviderCheck(db, path, c => set(at(c, path), value));
const read = (db: Database, path: string) =>
    withProviderCheck(db, path, async c => (await get(at(c, path))).val());
const erase = (db: Database, path: string) =>
    withProviderCheck(db, path, c => remove(at(c, path)));
const write = (db: Database, values: Patch) =>
    withProviderCheck(db, Object.keys(values).join(', '), c => update(ref(c, 'v2'), values));
const append = (db: Database, path: string, value: unknown) =>
    withProviderCheck(db, path, async c => push(at(c, path), value));
async function transact(db: Database, path: string, change: (value: Record<string, unknown>) => unknown) {
    const result = await withProviderCheck(db, path, c => runTransaction(at(c, path),
        raw => raw ? toFirebaseValue(change(raw)) : raw, { applyLocally: false }));
    assert.ok(result.committed && result.snapshot.exists(), path);
    return result.snapshot.val();
}

function register(id: string, uid = 'new'): Patch {
    return {
        ['accounts/' + uid]: id, ['names/' + id.toLowerCase()]: uid,
        ['users/' + id]: { ...profile(), lastOnline: now(), isOnline: false },
    };
}

for (const [name, db, provider] of [
    ['未登入', client()], ['匿名', client('u1', 'anonymous'), 'anonymous'], ['密碼', client('u1', 'password'), 'password'],
    ['自訂權杖', client('u1', 'custom'), 'custom'], ['Google 未取 ID', fresh],
] as const) {
    test('身分隔離 ' + name, async () => {
        await playing();
        for (const path of ['accounts/u1', 'names/甲', 'reserved/甲', 'users', 'users/甲', 'rooms', room,
            'members', 'members/r/甲', 'secrets/r', 'knocks/r/甲', 'chat/r', 'chat/r/m', game,
            'voice/r/g/peers', 'voice/r/g/talk', 'voice/r/g/inbox/甲', 'results/r/g']) {
            await denied(read(db, path), name + ' 讀 ' + path);
            await denied(put(db, path, 1), name + ' 寫 ' + path);
        }
        await denied(put(db, 'users/甲/sessionId', 'next'));
        await denied(put(db, game + '/ply', 2));
        await denied(erase(db, 'members/r/甲'));
        await denied(put(db, 'chat/r/m', { from: '甲', content: '測試', timestamp: now() }));
        if (db === fresh) {
            assert.equal(await read(db, 'accounts/new'), null);
            await denied(write(db, { ...register('新'), 'members/r/新': join('watch') }));
        } else {
            await denied(read(db, 'accounts/new'));
            await denied(write(db, register('新')));
            if (provider) await denied(write(client('new', provider), register('新')));
        }
    });
}

test('版本只開放讀取目前的代號，未登入可用 SDK 和 REST 核對', async () => {
    const guest = client();
    const current = 'version/' + rulesVersion;
    const other = 'version/' + (rulesVersion[0] === '0' ? '1' : '0') + rulesVersion.slice(1);
    assert.equal(await read(guest, current), null);
    for (const db of [guest, a, manager]) {
        await denied(read(db, other));
        await denied(read(db, 'version'));
        await denied(put(db, current, true));
        await denied(put(db, other, true));
        await denied(put(db, 'version', { [rulesVersion]: true }));
    }
    const probe = (path: string) => fetch(base + '/v2/' + path + '.json' + ns, {
        redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    const response = await probe(current);
    assert.equal(response.status, 200);
    assert.equal(await response.json(), null);
    assert.equal((await probe(other)).status, 401);
});

test('舊路徑、根與未列出路徑一律拒絕', async () => {
    for (const db of clients) {
        for (const path of ['', 'users', 'rooms', 'games', 'chat', 'v2', 'v2/other', 'v2/reserved/甲', 'v2/chat', 'v2/games', 'v2/voice']) {
            await denied(get(ref(db, path || undefined)), path);
            await denied(set(ref(db, path || undefined), true), path);
        }
    }
});

test('取名、完整初始資料與換裝置', async () => {
    const id = '小棋_A-9龥';
    await write(fresh, register(id));
    assert.equal(await read(client('new'), 'accounts/new'), id);
    assert.equal(await admin('v2/names/' + id.toLowerCase()), 'new');
    assert.equal((await read(fresh, 'users/' + id)).wins, 0);
    await denied(read(a, 'accounts/new'));
    await denied(read(fresh, 'names/' + id.toLowerCase()));
    await denied(put(fresh, 'accounts/new', '另一個'));
    await denied(write(fresh, register('再取一次')));
    await denied(erase(fresh, 'accounts/new'));
    await denied(erase(fresh, 'names/' + id.toLowerCase()));
    await denied(put(fresh, 'users/' + id + '/name', '甲'));
});

test('取名對照只能寫本人，既有帳號不能重新登記名稱', async () => {
    await denied(put(a, 'accounts/other', '甲'));
    await denied(erase(fresh, 'names/free'));
    await admin('v2/names/甲', null);
    await denied(put(a, 'names/甲', 'u1'));
    // 只缺帳號對照時，單獨測這條路徑，避免由 names 和 users 同時擋下密碼登入。
    await admin('v2/accounts/u2', null);
    await put(b, 'accounts/u2', '乙');
});

test('取名拒絕格式、重名、代辦與不完整登記', async () => {
    for (const bad of ['AbC', 'abc', 'aBc', 'x!', 'あ', '龦', 'bot_x', 'BoT_a', 'abcdefghijklmnop', '人馬王']) {
        await denied(write(fresh, register(bad)), bad);
    }
    await denied(write(fresh, register('他人', 'other')));
    const data = register('玩家');
    for (const path of Object.keys(data)) {
        const incomplete = { ...data };
        delete incomplete[path];
        await denied(write(fresh, incomplete), path);
    }
    await denied(write(fresh, { ...data, 'users/玩家': { ...profile(), wins: 1, lastOnline: now() } }));
    await denied(write(fresh, { ...data, 'users/玩家': { ...profile(), lastOnline: now(), rejections: null } }));
    await denied(write(fresh, { ...data, 'names/玩家': 'other' }));
    await denied(write(fresh, { ...data, 'names/另外': 'new' }));
    assert.equal(await admin('v2/accounts/new'), null);
});

test('保留名稱只開放指定 uid，大小寫不能繞過', async () => {
    for (const path of ['accounts/u6', 'names/mouse530', 'users/mouse530']) await admin('v2/' + path, null);
    await denied(write(fresh, register('Mouse530')));
    await denied(write(fresh, register('mouse530')));
    await admin('v2/reserved', { mouse530: 'new', 人馬王: 'cat' });
    await denied(write(fresh, register('人馬王')));
    await write(fresh, register('mouse530'));
    await write(client('cat'), register('人馬王', 'cat'));
    await denied(erase(fresh, 'reserved/人馬王'));
    await denied(read(fresh, 'reserved'));
});

test('兩個帳號同時登記同一名稱，僅有一個成功', async () => {
    const attempts = await Promise.allSettled([write(fresh, register('New')), write(client('other'), register('NEW', 'other'))]);
    assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1);
    const uid = await admin('v2/names/new');
    assert.equal((await admin('v2/accounts/' + uid)).toLowerCase(), 'new');
});

test('上線、工作階段交易、登出與斷線執行', async () => {
    const path = 'users/甲';
    const device = client('u1');
    const disconnected = (db: Database) => onDisconnect(at(db, path)).update({ isOnline: false, lastOnline: now() });
    await denied(disconnected(b));
    await admin('v2/' + path, null);
    await denied(disconnected(device));
    await put(device, path, { ...profile(), lastOnline: now() });
    await disconnected(device);
    await transact(device, path, p => ({ ...p, isOnline: true, sessionId: 'phone' }));
    assert.equal((await read(a, path)).sessionId, 'phone');
    goOffline(device);
    for (let i = 0; i < 60 && (await admin('v2/' + path)).isOnline; i++) await delay(30);
    const offline = await admin('v2/' + path);
    assert.equal(offline.isOnline, false);
    assert.ok(offline.lastOnline > 123);
    await disconnected(a);
    await transact(a, path, p => ({ ...p, sessionId: 'desktop', isOnline: true }));
    await transact(a, path, p => ({ ...p, isOnline: false, lastOnline: now() }));
    await onDisconnect(at(a, path)).cancel();
});

test('線上狀態和玩家欄位只准本人操作且保留戰績', async () => {
    for (const db of [b, manager]) {
        await denied(put(db, 'users/甲/isOnline', false));
        await denied(put(db, 'users/甲/sessionId', 'forged'));
        await denied(put(db, 'users/甲', profile()));
    }
    for (const [field, value] of Object.entries({
        id: '甲', name: '甲', inChatRoom: false, activeGameId: 'r/g', other: 1, wins: 1, losses: -1, rejections: null,
        surrenders: 1, runaways: 1, lastOnline: 1, isOnline: null, last: { room: 'r', game: 'g' } })) {
        await denied(put(a, 'users/甲/' + field, value), field);
    }
    await denied(erase(a, 'users/甲'));
    await denied(erase(manager, 'users'));
    await denied(write(a, { 'users/甲/isOnline': false, 'users/乙/isOnline': false }));
    assert.equal(await admin('v2/users/甲/isOnline'), true);
});

test('戰績逐欄與整份玩家資料都不能自行改分，只有管理員能逐欄歸零', async () => {
    const path = 'users/甲';
    const player = { ...profile(), wins: 2, losses: 2, surrenders: 2, runaways: 2, rejections: 2 };
    await admin('v2/' + path, player);
    for (const field of Object.keys(zero)) {
        const counter = path + '/' + field;
        for (const value of [0, 1, 3]) {
            await denied(put(a, counter, value), counter);
            await denied(put(a, path, { ...player, [field]: value }), counter);
        }
    }
    assert.deepEqual(await read(a, path), player);
    for (const field of Object.keys(zero)) {
        const counter = path + '/' + field;
        await put(manager, counter, 0);
        // 原值已是 0，排除計數變動限制，只測其他玩家能否取得歸零寫權。
        await denied(put(b, counter, 0), counter);
    }
});

function create(gameType: GameType = 'gomoku', password = ''): Patch {
    return {
        'rooms/new': { ...lobby(gameType, !!password), createdAt: now() },
        'members/new/甲': join(), ...(password ? { 'secrets/new': password } : {}),
    };
}
function sweep(id: string, ...members: string[]): Patch {
    const paths = collections.filter(k => k !== 'members').map(k => k + '/' + id);
    paths.push(...members.map(member => 'members/' + id + '/' + member));
    return Object.fromEntries(paths.map(path => [path, null]));
}
const knock = (guess: string) => ({ guess, at: now() });

test('大廳訂閱、建房、加入與超額轉觀戰', async () => {
    for (const path of ['users', 'rooms', 'members']) assert.ok(await read(outside, path));
    await write(a, create());
    await put(b, 'members/new/乙', join());
    await put(extra, 'members/new/候', join());
    await put(watch, 'members/new/觀', join('watch'));
    await delay(25); // 兩次身分寫入要有不同的伺服器毫秒值
    await put(extra, 'members/new/候', join('watch'));
    await erase(extra, 'members/new/候');
    await erase(watch, 'members/new/觀');
    await erase(b, 'members/new/乙');
    await write(a, sweep('new', '甲'));
    assert.equal(await read(b, 'rooms/new'), null);
});

test('切換玩家和觀戰身分時須一起更新加入時間，同身分不能重新排隊', async () => {
    for (const [db, id, role] of [[watch, '觀', 'player'], [b, '乙', 'watch']] as const) {
        const path = 'members/r/' + id;
        await denied(put(db, path + '/role', role));
        await denied(put(db, path, { role, at: 123 }));
        await denied(put(db, path, { role, at: 456 }));
        await denied(put(db, path + '/at', now()));
        await put(db, path, join(role));
        const member = await read(db, path);
        assert.equal(member.role, role);
        assert.ok(member.at > 123);
        await put(db, path, member);
        await denied(put(db, path, { role, at: 123 }));
    }
});

test('建房拒絕假房主、未入座、未列出欄位與孤兒資料', async () => {
    const data = create();
    const initial = data['rooms/new'] as Patch;
    await denied(write(b, data));
    await denied(put(a, 'rooms/new', initial));
    await denied(write(a, { ...data, 'members/new/甲': join('watch') }));
    for (const change of [{ hostId: '乙' }, { extra: 1 }, { match }, { createdAt: 1 },
        { gameType: 'Upper' }, { gameType: 'bad-type' }, { gameType: 'x'.repeat(33) }, { gameType: '' },
        { options: { 'bad-key': 'on' } }, { options: { ['x'.repeat(33)]: 'on' } },
        { options: { bonus: '' } }, { options: { bonus: 1 } }, { options: { bonus: 'x'.repeat(65) } },
        { rev: 8 }, { locked: true }, { maxPlayers: 1 }]) {
        await denied(write(a, { ...data, 'rooms/new': { ...initial, ...change } }), JSON.stringify(change));
    }
    await denied(write(a, { ...data, 'secrets/new': 'test' }));
    for (const k of collections.slice(1)) {
        const orphan = k + '/new';
        await admin('v2/' + orphan, k === 'secrets' ? 'old' : { old: 1 });
        await denied(write(a, data), k);
        if (k === 'secrets') {
            // 旗標與密碼存在狀態相符，也不能沿用前一房的密碼。
            await denied(write(a, { ...data, 'rooms/new': { ...initial, locked: true } }));
        }
        await erase(outside, orphan);
    }
    await write(a, data);
    const host = await read(b, 'members/new/甲');
    await denied(put(b, 'members/new/甲', { ...host, ready: '0:' }));
    await denied(put(b, 'members/new/乙', { ...join(), unknown: true }));
    await denied(put(b, 'members/new/乙', person()));
    await denied(put(b, 'members/missing/乙', join()));
});

test('密碼和猜測各接受 1 到 64 字', async () => {
    const longest = '密'.repeat(64);
    const path = 'knocks/new/乙';
    await denied(write(a, create('gomoku', longest + '碼')));
    await denied(write(a, { ...create('gomoku', 'x'), 'secrets/new': '' }));
    await write(a, create('gomoku', longest));
    await denied(put(b, path, knock(longest + '碼')));
    await denied(put(b, path, knock('')));
    await put(b, path, knock(longest));
    await put(b, 'members/new/乙', join());
    await erase(b, 'members/new/乙');
    await write(a, sweep('new', '甲'));
    await write(a, create('gomoku', 'x'));
    await put(b, path, knock('x'));
    await put(b, 'members/new/乙', join());
});

test('密碼與猜測保密，猜測分次、限速，離房再加入', async () => {
    await write(a, create('gomoku', 'demo'));
    const secret = 'secrets/new', path = 'knocks/new/乙', entry = 'members/new/乙';
    for (const db of [a, b, outside, manager]) await denied(read(db, secret));
    await denied(put(a, secret, 'other'));
    await denied(erase(a, secret));
    await denied(put(b, entry, join()));
    await denied(write(b, { [path]: knock('demo'), [entry]: join() }));
    await denied(put(a, path, knock('demo')));
    await denied(put(b, path, { guess: 'test', at: 1 }));
    await denied(put(b, path, { ...knock('test'), extra: true }));
    await put(b, path, knock('wrong'));
    for (const db of [a, b, outside, manager]) await denied(read(db, path));
    await denied(put(b, entry, join()));
    await denied(put(b, entry, join('watch')));
    await denied(put(b, path, knock('demo')));
    await denied(put(b, path + '/guess', 'demo'));
    await denied(erase(b, path));
    await denied(erase(b, 'knocks/new'));
    await admin('v2/' + path + '/at', Date.now() - 3000);
    await denied(put(b, path + '/guess', 'demo'));
    await put(b, path, knock('demo'));
    await put(b, entry, join());
    await erase(b, entry);
    await put(b, entry, join('watch'));
    await delay(25);
    await put(b, entry, join());
    await erase(b, entry);
    await write(a, sweep('new', '甲'));
});

test('準備、改設定、拒絕觀戰與請出', async () => {
    const ready = 'members/r/乙/ready';
    await put(b, ready, '0:');
    await erase(b, ready);
    await denied(put(a, ready, '0:'));
    await denied(put(watch, 'members/r/觀/ready', '0:'));
    await denied(put(b, 'members/r/乙/at', 1));
    await denied(put(b, 'members/r/乙/role', 'host'));
    const settings = { 'rooms/r/rev': increment(1), 'rooms/r/options': { size: '15', rule: 'free' },
        'rooms/r/allowSpectators': false, 'rooms/r/fillWithBots': true, 'rooms/r/maxPlayers': 2, 'rooms/r/minPlayers': 2 };
    await denied(write(b, settings));
    await denied(put(a, 'rooms/r/fillWithBots', true));
    await denied(put(a, 'rooms/r/rev', 2));
    await write(a, settings);
    for (const [key, value] of Object.entries({ createdAt: 2, locked: true, gameType: 'chess', unknown: true })) {
        await denied(put(a, room + '/' + key, value), key);
    }
    await denied(put(b, ready, '0:'));
    await put(b, ready, '1:');
    await denied(put(outside, 'members/r/AbC', join('watch')));
    await denied(put(extra, 'members/r/候', join('watch')));
    await erase(extra, 'members/r/候');
    const kick = { 'members/r/乙': null, 'rooms/r/kicked/乙': now() };
    await denied(write(outside, kick));
    await denied(put(a, 'rooms/r/kicked/乙', now()));
    await write(a, kick);
    assert.equal(await read(b, 'members/r/乙'), null);
    assert.ok(await read(b, 'rooms/r/kicked/乙') > 123);
});

test('等待室房主移除未逾時成員，必須同筆更新該人的請出時間', async () => {
    const entry = 'members/r/乙', kicked = 'rooms/r/kicked/乙';
    for (const id of ['乙', '觀', '候']) {
        await denied(erase(a, 'members/r/' + id));
        await denied(put(a, 'rooms/r/kicked/' + id, now()));
    }
    await denied(write(a, { [entry]: null, 'members/r/觀': null, 'rooms/r/kicked/觀': now() }));
    await denied(write(a, { [entry]: null, [kicked]: 123 }));
    await write(a, { [entry]: null, [kicked]: now() });
    await put(b, entry, join());
    await denied(erase(a, entry)); // 再入座後不能沿用舊紀錄，即使仍在同一毫秒。
    await admin('v2/users/乙', { ...profile(), isOnline: false, lastOnline: Date.now() - 30000 });
    await denied(erase(a, entry));
    assert.equal((await read(a, entry)).role, 'player');
});

test('非房主及已離席的房主都不能改設定、請人、交棒或刪房', async () => {
    const revision = { 'rooms/r/rev': increment(1) };
    const options = { minPlayers: 3, maxPlayers: 5, allowSpectators: false, fillWithBots: true, options: { mode: 'new' } };
    await admin('v2/rooms/r/maxPlayers', 4);
    const changes = [revision, ...Object.entries(options).map(([key, value]) =>
        ({ ...revision, [room + '/' + key]: value }))];
    const kick = { 'members/r/乙': null, 'rooms/r/kicked/乙': now() };
    await denied(write(a, { 'members/r/甲': null, 'rooms/r/kicked/甲': now() }));
    for (const db of [extra, a]) {
        if (db === a) await erase(a, 'members/r/甲');
        for (const change of changes) await denied(write(db, change), Object.keys(change).join(', '));
        await denied(erase(db, 'members/r/乙'));
        // 乙離線已逾時，任何已取 ID 的人都能清名單，但只有在房的房主能寫 kicked。
        await admin('v2/users/乙/isOnline', false);
        await denied(write(db, kick));
        await admin('v2/users/乙/isOnline', true);
        await denied(put(db, 'rooms/r/hostId', '乙'));
        await denied(erase(db, room));
        await denied(write(db, { [room]: null, 'members/r': null }));
    }
    await put(a, 'members/r/甲', join());
    for (const change of changes) await write(a, change);
    await write(a, kick);
    assert.equal(await read(a, 'rooms/r/rev'), changes.length);
});

test('交棒、主動離開及房主離線接手', async () => {
    const path = 'rooms/r/hostId';
    await denied(put(a, path, 'AbC'));
    await denied(put(a, path, '觀'));
    await denied(put(b, path, '乙'));
    await admin('v2/users/甲', { ...profile(), isOnline: false, lastOnline: Date.now() - 10000 });
    await denied(put(b, path, '乙'));
    await admin('v2/users/甲/lastOnline', Date.now() - 25000);
    await admin('v2/users/乙/isOnline', false);
    await denied(put(b, path, '乙'));
    await admin('v2/users/乙/isOnline', true);
    await denied(put(b, path, '候'));
    await denied(put(watch, path, '觀'));
    await denied(put(outside, path, 'AbC'));
    await put(b, path, '乙');
    await write(b, { [path]: '候', 'members/r/乙': null });
    await erase(extra, 'members/r/候');
    await admin('v2/users/甲/isOnline', true);
    await put(a, path, '甲');
    assert.equal(await read(outside, path), '甲');
});

test('最後一房仍有成員時，房主、管理員和旁人都不能直接刪房或整份刪名單', async () => {
    for (const db of [a, manager, outside]) {
        await denied(erase(db, room));
        await denied(erase(db, 'members/r'));
        await denied(write(db, { [room]: null, 'members/r': null }));
        await denied(write(db, sweep('r', '甲', '觀')));
    }
    assert.deepEqual(await read(a, 'members/r'), fixture().members.r);
    assert.equal(await read(a, room + '/hostId'), '甲');
});

for (const state of ['等待中', '對局中', '已結束']) {
    test(state + '關房須逐人移除房主與觀戰者，保留房間時仍按原身分授權', async () => {
        await admin('v2/members/r', { 甲: person(), 乙: person('watch'), 觀: person('watch') });
        const close = sweep('r', '甲', '乙', '觀');
        // 房主準備關房後，乙先入座。刪除名單會剛好清空，仍須逐人核對座位。
        await put(b, 'members/r/乙', join());
        if (state !== '等待中') {
            await admin('v2/' + round, state === '已結束' ? { ...match, ended: 'g' } : match);
            await admin('v2/' + game, state === '已結束' ? ended() : start());
            await denied(erase(a, 'members/r/觀'));
            await denied(erase(a, 'members/r/乙'));
        }
        const before = await read(a, 'members/r');
        await denied(write(a, close));
        assert.deepEqual(await read(a, 'members/r'), before);
        assert.equal(await read(a, room + '/hostId'), '甲');
        await erase(b, 'members/r/乙');
        await put(b, 'members/r/乙', join('watch'));
        await write(a, close);
        for (const key of collections) assert.equal(await admin('v2/' + key + '/r'), null, key);
    });
}

test('對局中未取得座位的玩家只能由房主在關房時一併移除', async () => {
    await playing();
    await erase(b, 'members/r/乙');
    await denied(erase(a, 'members/r/候'));
    await write(a, sweep('r', '甲', '觀', '候'));
    assert.equal(await read(a, room), null);
    assert.equal(await read(a, 'members/r'), null);
});

test('刪房與名單不可互相授權，離線整理逐人判斷', async () => {
    await denied(erase(b, room));
    await denied(erase(outside, 'members/r'));
    await denied(write(outside, { ...sweep('r'), 'members/r': null }));
    await denied(write(b, { [room]: null, 'members/r': null }));
    await denied(erase(a, 'members/r'));
    await denied(erase(b, 'members/r/甲'));
    const stale = async (id: string, age: number) => admin('v2/users/' + id,
        { ...profile(), isOnline: false, lastOnline: Date.now() - age });
    await stale('乙', 45000);
    await denied(erase(outside, 'members/r/乙'));
    await stale('乙', 70000);
    await erase(outside, 'members/r/乙');
    await stale('甲', 75000);
    await admin('v2/users/候', null);
    const removeAll = sweep('r', '甲', '候', '觀');
    await denied(write(outside, removeAll));
    await stale('觀', 75000);
    await write(outside, removeAll);
    assert.equal(await read(outside, room), null);
});

test('刪房與清理過期名單、舊局及各集合殘留都必須先取 ID', async () => {
    const guest = client();
    async function clean(path: string) {
        assert.ok(await admin('v2/' + path), path);
        for (const db of [guest, fresh]) await denied(erase(db, path), path);
        await erase(outside, path);
        assert.equal(await admin('v2/' + path), null, path);
    }
    await admin('v2/rooms/empty', lobby());
    await clean('rooms/empty');
    await admin('v2/users/乙/isOnline', false);
    await clean('members/r/乙');
    await admin('v2/games/r/old', start());
    await admin('v2/voice/r/old', { peers: { 甲: peer('a') } });
    await clean('games/r/old');
    await clean('voice/r/old');
    for (const collection of collections.slice(1)) {
        const path = collection + '/orphan';
        await admin('v2/' + path, collection === 'secrets' ? 'demo' : { old: 1 });
        await clean(path);
    }
});

test('對局中的玩家需離線十分鐘，觀戰者一分鐘', async () => {
    await playing();
    const old = { isOnline: false, lastOnline: Date.now() - 70000 };
    await admin('v2/users/乙', { ...profile(), ...old });
    await admin('v2/users/觀', { ...profile(), ...old });
    await denied(erase(a, 'members/r/乙'));
    await denied(erase(outside, 'members/r/乙'));
    await erase(outside, 'members/r/觀');
    await admin('v2/users/乙/lastOnline', Date.now() - 660000);
    await erase(outside, 'members/r/乙');
    await denied(erase(outside, room));
});

test('房內聊天只新增本人內容，孤兒聊天不可讀', async () => {
    const path = 'chat/r', message = { from: '甲', content: '棋'.repeat(300), timestamp: now() };
    const added = await append(a, path, message);
    assert.equal((await read(watch, path))[added.key!].from, '甲');
    await denied(read(outside, path));
    await denied(put(outside, path + '/o', { ...message, from: 'AbC' }));
    await denied(put(b, path + '/b', message));
    for (const change of [{ content: '' }, { content: 'a'.repeat(301) }, { timestamp: 1 }, { extra: 1 }]) {
        await denied(put(a, path + '/bad', { ...message, ...change }));
    }
    await denied(set(added, message));
    await denied(remove(added));
    await denied(erase(a, path));
    await denied(erase(a, room));
    await admin('v2/' + room, null); // 預置孤兒資料，保留名單以單獨驗證房間存在的條件。
    await denied(read(b, path));
    await erase(outside, path);
    await erase(outside, 'members/r');
});

const wolf = () => ({
    kind: 'werewolf',
    state: { ...createWerewolfGame([...four, seat('bot_3'), seat('bot_4')], rulesFromRoom({}, 6)), turnStartedAt: now() },
});
const open = (state: unknown = start()): Patch => ({ [round]: match, [game]: toFirebaseValue(state) });
const close = { [round]: null, 'rooms/r/closed': 'g', [game]: null, 'voice/r/g': null };

function score(reason = 'resign', winner = '甲', loser = '乙', g = 'g', roomId = 'r'): Patch {
    const last = { room: roomId, game: g };
    const changes: Patch = {
        ['results/' + roomId + '/' + g]: { winner, loser, reason },
        ['users/' + winner + '/wins']: increment(1), ['users/' + loser + '/losses']: increment(1),
        ['users/' + winner + '/last']: last, ['users/' + loser + '/last']: last,
    };
    if (reason === 'resign') changes['users/' + loser + '/surrenders'] = increment(1);
    if (reason === 'abandon') changes['users/' + loser + '/runaways'] = increment(1);
    return changes;
}

for (const [type, kind] of Object.entries(scoredBoards)) {
    test('棋局開局、交易與原子計分 ' + type, async () => {
        const gameType = type as GameType;
        await admin('v2/rooms/r', lobby(gameType));
        const board = boardModuleOfKind(kind);
        assert.ok(board);
        const initial = board.create(pair, resolveOptions(gameType, undefined), 500);
        assert.equal(initial.kind, kind);
        await write(a, open(initial));
        if (type === 'gomoku') {
            const played = await transact(a, game, s => playGomoku(normalizeGomoku(s), 0, 112, 600));
            assert.equal(played.ply, 1);
        }
        const reason = type === 'chess' ? 'abandon' : type === 'gomoku' ? 'five' : 'resign';
        const winner = type === 'chess' ? 1 : 0;
        await transact(b, game, s => finish({ ...initial, ...s }, winner, reason, 1200));
        await put(b, round + '/ended', 'g');
        const win = pair[winner].id, lose = pair[1 - winner].id;
        await write(b, score(reason, win, lose));
        const users = await read(a, 'users');
        assert.equal(users[win].wins, 1);
        assert.equal(users[lose].losses, 1);
        assert.equal(users[lose].surrenders, Number(reason === 'resign'));
        assert.equal(users[lose].runaways, Number(reason === 'abandon'));
        assert.deepEqual(users[win].last, { room: 'r', game: 'g' });
        assert.deepEqual(users[win].last, users[lose].last);
        assert.deepEqual(await admin('v2/results/r/g'), { winner: win, loser: lose, reason });
        await transact(a, 'users/甲', p => ({ ...p, sessionId: 'next' }));
        await denied(write(a, score(reason, win, lose)));
        await denied(erase(a, 'users/甲/last'));
        await denied(erase(a, 'results/r/g'));
        await denied(read(a, 'results/r/g'));
    });
}

function playTable(type: string, raw: unknown) {
    if (type === 'sevens') {
        const s = normalizeSevensState(raw);
        return stepSevens(s, s.currentTurn);
    }
    if (type === 'mahjong') {
        const s = normalizeMahjongState(raw);
        return stepMahjong(s, getPendingActorId(s));
    }
    if (type === 'show_hand') {
        const s = normalizeShowHandState(raw);
        return stepShowHand(s, turnInfo(s).actors[0]);
    }
    const s = normalizeBigTwoState(raw);
    return stepBigTwo(s, s.currentTurn);
}

const tables = {
    big_two: () => createBigTwoGame(four), mahjong: () => createMahjongGame(four),
    sevens: () => createSevensGame(four), show_hand: () => createShowHandGame(four), pool: () => createPool(pair),
};
for (const [type, init] of Object.entries(tables)) {
    test('牌桌與撞球整局交易 ' + type, async () => {
        await admin('v2/rooms/r', lobby(type as GameType));
        const initial = { ...init(), turnStartedAt: now() };
        await write(a, open(initial));
        if (type === 'pool') {
            const aim = { actor: '甲', angle: 0, point: { x: 1, y: 1 }, placing: false, shot: 0, power: 0.5 };
            await transact(a, game, s => ({ ...s, aim }));
            await transact(a, game, raw => {
                const s = normalizePool(raw);
                const next = shootPool(s, '甲', s.shot, aim.angle, aim.power, s.balls[0], 123);
                assert.ok(next?.last);
                return { ...next, last: { ...next.last, at: now() } };
            });
        } else {
            await transact(b, game, raw => {
                const next = playTable(type, raw);
                assert.ok(next);
                return { ...next, turnStartedAt: now() };
            });
        }
        await denied(write(a, score()));
        await write(b, close);
    });
}

test('棋局、棋手、牌桌和設定可以新增欄位', async () => {
    const option = 'Bonus_' + '1'.repeat(26);
    await write(a, { ['rooms/r/options/' + option]: 'x'.repeat(64), 'rooms/r/rev': increment(1) });
    assert.equal(await read(b, 'rooms/r/options/' + option), 'x'.repeat(64));
    const seats = pair.map(p => ({ ...p, badge: 'new' }));
    await write(a, open({ ...start(), seats, newFeature: 1 }));
    await transact(b, game, s => ({ ...s, newFeature: 2 }));
    assert.equal(await read(a, game + '/newFeature'), 2);
    assert.equal(await read(b, game + '/seats/0/badge'), 'new');
    await playing(createBigTwoGame(four), 'big_two');
    await transact(b, game, s => ({ ...s, extraRound: true, seats: { north: 3 }, state: 7 }));
    assert.equal(await read(a, game + '/extraRound'), true);
});

test('未列出的遊戲可建房、開局和交易，不能計分或使用局內聊天和語音', async () => {
    const gameType = 'new_game_' + '0'.repeat(23);
    await write(a, {
        'rooms/new': { ...lobby(), gameType, createdAt: now(), options: { bonusMode: 'on' } },
        'members/new/甲': join(),
    });
    await put(b, 'members/new/乙', join());
    const path = 'games/new/g';
    const createMatch = (state: unknown) => write(a, { 'rooms/new/match': match, [path]: state });
    await denied(createMatch(1));
    await denied(createMatch({ chat: { m: { from: '甲' } } }));
    await createMatch({ seats: { red: 1 }, state: 'first' });
    await denied(put(a, path, 'plain'));
    await denied(put(b, path + '/chat/m', { from: '乙', channel: 'public', text: '測試', after: 0, at: now(), day: 1 }));
    await denied(put(b, 'voice/new/g/peers/乙', peer('b')));
    await transact(b, path, s => ({ ...s, state: 'second', custom: 2 }));
    assert.equal(await read(a, path + '/state'), 'second');
    // 即使牌局外觀與計分棋局相同，仍要依房種拒絕。
    await transact(b, path, () => ended());
    await denied(write(a, score('resign', '甲', '乙', 'g', 'new')));
});

test('非房主、沒有對局、錯誤座位與假遊戲不可開局', async () => {
    await denied(write(b, open()));
    await denied(put(a, round, match));
    await denied(put(a, game, start()));
    await denied(write(a, open(createPool(pair))));
    await denied(write(a, { ...open(), [round]: { ...match, prev: 'old' } }));
    await denied(write(a, { ...open(), [round]: { ...match, unknown: true } }));
    for (const seats of [{ 甲: true }, { ...match.seats, 觀: true }, { ...match.seats, 候: true }, { 甲: true, AbC: true }]) {
        await denied(write(a, { ...open(), [round]: { ...match, seats } }));
    }
    await denied(write(a, open({ ...start(), kind: 'chess' })));
    await denied(write(a, open({ ...start(), seats: [seat('甲'), { id: '乙' }] })));
    await denied(write(a, open({ ...start(), seats: [...pair, seat('bot_1')] })));
    await denied(write(a, open(ended())));
    const bots = createGomoku([pair[0], seat('bot_1')], {}, 200);
    await write(a, { ...open(bots), [round]: { ...match, seats: { 甲: true } } });
    await transact(a, game, () => finish(bots, 0, 'five', 1000));
    await denied(write(a, score('five')));
});

test('非房主不能開局，房主也必須在新一局的座位中', async () => {
    await admin('v2/rooms/r', lobby('werewolf'));
    await denied(write(b, open(wolf())));
    await denied(write(a, { ...open(wolf()), [round]: { ...match, seats: { 乙: true } } }));
    await write(a, open(wolf()));
    await write(b, close);
    // 回到等待室後，當局座位已清空，不能把已關閉的局號刪掉。
    await denied(erase(a, room + '/closed'));
});

test('對局讀寫只剩 match 待清理時，仍須是當局在座玩家', async () => {
    // 由管理權限預置已寫 closed、已清牌局的資料，單獨驗證 match 的刪除權限。
    await admin('v2/rooms/r', { ...lobby(), match, closed: 'g' });
    await erase(b, 'members/r/乙');
    for (const db of [outside, extra, b, watch]) await denied(erase(db, round));
    await erase(a, round);
});

test('對局讀寫區分外人、觀戰、未入座及已離開者', async () => {
    await playing();
    assert.equal((await read(watch, game)).kind, 'gomoku');
    await denied(read(a, 'games/r'));
    await denied(read(extra, game));
    await denied(read(outside, game));
    await denied(put(outside, 'members/r/AbC', join()));
    await denied(put(watch, 'members/r/觀', join()));
    for (const db of [extra, outside, watch]) {
        await denied(put(db, game + '/ply', 1));
        await denied(put(db, round + '/ended', 'g'));
        await denied(write(db, close));
    }
    await denied(erase(b, game));
    await denied(put(b, game + '/seats/0/id', '乙'));
    await denied(put(b, game + '/seats/0', seat('bot_1')));
    await denied(put(b, game + '/seats/1', seat('bot_2')));
    await denied(put(a, game + '/seats/0/name', '乙'));
    await denied(put(a, game + '/status', 'unknown'));
    await denied(put(a, round + '/seats/候', true));
    await denied(erase(a, round + '/seats/乙'));
    await denied(put(a, game + '/kind', 'chess'));
    await denied(erase(b, game + '/seats/1/name'));
    await denied(put(a, 'rooms/r/rev', 1));
    await denied(put(a, 'rooms/r/closed', 'g'));
    await denied(erase(a, round));
    await denied(write(a, { [round]: null, [game]: null }));
    await denied(write(a, { ...close, 'rooms/r/closed': 'old' }));
    await erase(b, 'members/r/乙');
    await denied(read(b, game));
    await denied(put(b, game + '/turn', 1));
    await denied(put(b, round + '/ended', 'g'));
    await denied(put(b, 'members/r/乙', join()));
    await put(b, 'members/r/乙', join('watch'));
    await denied(put(b, game + '/turn', 1));
});

test('再來一局、延遲寫入、回等待室與新準備標記', async () => {
    await playing(ended());
    await put(b, round + '/ended', 'g');
    await erase(b, round + '/ended');
    await put(a, round + '/ended', 'g');
    await transact(b, game, s => ({ ...s, rematch: { 乙: true } }));
    const next = { ...match, gameId: 'g2', prev: 'g' };
    const restart = { [game]: null, 'games/r/g2': start(), [round]: next };
    await denied(write(b, restart));
    await denied(write(a, { ...restart, [round]: { ...next, prev: 'stale' } }));
    await write(a, restart);
    await denied(read(b, game));
    await denied(put(b, game, start()));
    await denied(put(b, round + '/ended', 'g'));
    await denied(write(b, close));
    await denied(write(a, score()));
    await put(b, round + '/ended', 'g2');
    assert.equal(await read(a, round + '/gameId'), 'g2');
    await write(b, { [round]: null, 'rooms/r/closed': 'g2', 'games/r/g2': null, 'voice/r/g2': null });
    await denied(put(b, 'members/r/乙/ready', '0:'));
    await put(b, 'members/r/乙/ready', '0:g2');
    await denied(put(b, round + '/ended', 'g2'));
    await write(a, open());
});

test('狼人殺只要求 state 含 players，能擴充狀態', async () => {
    await admin('v2/rooms/r', lobby('werewolf'));
    await denied(write(a, open({ kind: 'werewolf' })));
    await denied(write(a, open({ state: { phase: 'new' } })));
    await write(a, open({ state: { players: pair, custom: 'first' } }));
    await transact(b, game + '/state', s => ({ ...s, custom: 'second' }));
    assert.equal(await read(a, game + '/state/custom'), 'second');
    await denied(erase(b, game + '/state/players'));
});

test('狼人殺分開交易狀態與新增聊天，不得整局覆寫聊天', async () => {
    await admin('v2/rooms/r', lobby('werewolf'));
    const initial = wolf();
    const msg = { from: '乙', channel: 'wolf', text: '話'.repeat(200), after: 0, at: now(), day: 1 };
    await denied(write(a, open({ ...initial, chat: { m: { ...msg, from: '甲' } } })));
    await write(a, open(initial));
    const state = game + '/state', chat = game + '/chat';
    await transact(b, state, raw => {
        const s = normalizeWerewolfState(raw);
        const next = advance(s);
        assert.ok(next);
        return { ...next, rev: s.rev + 1, turnStartedAt: now() };
    });
    await denied(put(watch, state, initial.state));
    await put(a, state + '/other', 1);
    const sent = await append(b, chat, msg);
    assert.equal((await read(watch, chat))[sent.key!].from, '乙');
    await denied(put(a, chat + '/m', msg));
    await denied(put(b, chat + '/m', { ...msg, text: 'a'.repeat(201) }));
    await denied(put(b, chat + '/m', { ...msg, extra: true }));
    await denied(set(sent, msg));
    await denied(remove(sent));
    await denied(put(a, game, initial));
    await denied(erase(b, chat));
    await denied(write(b, score()));
    await write(a, close);
});

const voice = 'voice/r/g/';
const peer = (session: string, speaker = true) => ({ session, speaker, at: now() });
const offer = { from: '甲', fs: 'a', ts: 'b', kind: 'offer', sdp: 'test' };

test('狼人殺逐一核對房外、無座、已離開和觀戰者的對局、聊天與語音權限', async () => {
    await playing(wolf(), 'werewolf');
    const peers = voice + 'peers', talk = voice + 'talk', inbox = voice + 'inbox/';
    const state = game + '/state', chat = game + '/chat/m';
    const message = (from: string) => ({ from, channel: 'public', text: '測試', after: 0, at: now(), day: 1 });
    await put(a, peers + '/甲', peer('a'));
    await put(a, talk + '/甲', 'a');
    await erase(b, 'members/r/乙'); // 保留 match/seats/乙
    for (const [db, id] of [[outside, 'AbC'], [extra, '候'], [b, '乙']] as const) {
        const mine = inbox + id;
        await admin('v2/' + mine, { m: offer, other: offer });
        for (const path of [peers, talk, mine, game]) await denied(read(db, path), path + ' ' + id);
        await denied(put(db, peers + '/' + id, peer('p', false)));
        await denied(put(db, inbox + '甲/m', { ...offer, from: id }));
        await denied(erase(db, mine + '/m'));
        await denied(put(db, chat, message(id)));
        await denied(put(db, state + '/rev', 2));
        await denied(put(db, round + '/ended', 'g'));
        await denied(write(db, close));
    }

    // 乙以觀戰身分回來，舊的座位仍在。觀和乙分別覆蓋沒有座位及座位殘留兩種情況。
    await put(b, 'members/r/乙', join('watch'));
    for (const [db, id] of [[watch, '觀'], [b, '乙']] as const) {
        await put(db, peers + '/' + id, peer(id, false));
        assert.equal((await read(db, peers))[id].speaker, false);
        assert.equal((await read(db, talk)).甲, 'a');
        await denied(put(db, talk + '/' + id, id));
        await denied(put(db, peers + '/' + id, peer(id)));
        await denied(put(db, state + '/rev', 2));
        await denied(put(db, round + '/ended', 'g'));
        await denied(write(db, close));
        await append(db, game + '/chat', message(id));
        await append(db, inbox + '甲', { ...offer, from: id });
    }
    await put(a, state + '/rev', 2);
    await put(a, round + '/ended', 'g');
    await write(a, close);
});

test('狼人殺語音名單、本人發話、收件人信箱與清理', async () => {
    await playing(wolf(), 'werewolf');
    const peers = voice + 'peers', talk = voice + 'talk', inbox = voice + 'inbox/乙';
    const tracked = [peers + '/甲', talk + '/甲', voice + 'inbox/甲'];
    for (const p of tracked) await onDisconnect(at(a, p)).remove();
    await put(a, peers + '/甲', peer('a'));
    await put(b, peers + '/乙', peer('b'));
    await put(watch, peers + '/觀', peer('w', false));
    await put(a, talk + '/甲', 'a');
    assert.equal((await read(watch, talk)).甲, 'a');
    assert.equal((await read(watch, peers)).觀.session, 'w');
    await denied(read(outside, peers));
    await denied(read(extra, talk));
    await denied(put(b, peers + '/甲', peer('x')));
    await denied(put(b, talk + '/甲', 'a'));
    await denied(put(watch, talk + '/觀', 'w'));
    await denied(put(watch, peers + '/觀', peer('w')));
    await denied(put(a, talk + '/甲', 'old'));
    await denied(erase(b, peers + '/甲'));
    const sent = await append(a, inbox, offer);
    assert.deepEqual((await read(b, inbox))[sent.key!], offer);
    for (const db of [a, outside, watch, manager]) await denied(read(db, inbox));
    await denied(read(b, voice + 'inbox'));
    await denied(remove(sent));
    await denied(set(sent, offer));
    await denied(put(watch, inbox + '/m', offer));
    await denied(put(outside, inbox + '/m', { ...offer, from: 'AbC' }));
    await denied(put(a, inbox + '/m', { ...offer, forged: 1 }));
    await denied(put(a, voice + 'inbox/AbC/m', offer));
    await erase(b, inbox + '/' + sent.key);
    await append(b, voice + 'inbox/甲', { from: '乙', fs: 'b', ts: 'a', kind: 'answer', sdp: 'test' });
    await append(watch, voice + 'inbox/甲', { from: '觀', fs: 'w', ts: 'b', kind: 'ice', cand: 'test' });
    for (const path of tracked) {
        await onDisconnect(at(a, path)).cancel();
        await erase(a, path);
    }
    await denied(erase(b, 'voice/r/g'));
    await write(b, close);
    assert.equal(await admin('v2/voice/r/g'), null);
    await denied(read(b, peers));
    await denied(put(a, peers + '/甲', peer('a')));
});

test('語音斷線登記在空節點可用，執行時真的清掉', async () => {
    await playing(wolf(), 'werewolf');
    const device = client('u1');
    for (const path of ['peers/甲', 'talk/甲', 'inbox/甲']) {
        await onDisconnect(at(device, voice + path)).remove();
        await denied(onDisconnect(at(b, voice + path)).remove());
    }
    await put(device, voice + 'peers/甲', peer('a'));
    await put(device, voice + 'talk/甲', 'a');
    await put(b, voice + 'inbox/甲/m', { ...offer, from: '乙', fs: 'b', ts: 'a' });
    goOffline(device);
    for (let i = 0; i < 60 && await admin('v2/voice/r/g'); i++) await delay(30);
    assert.equal(await admin('v2/voice/r/g'), null);
});

test('戰績雙向綁定，少任何一筆、夾帶額外分數或改贏家皆拒絕', async () => {
    await denied(write(a, score()));
    await playing();
    await denied(write(a, score()));
    await playing(ended());
    const valid = score();
    for (const path of Object.keys(valid)) {
        const partial = { ...valid };
        delete partial[path];
        await denied(write(b, partial), '少了 ' + path);
    }
    for (const [key, value] of Object.entries({
        'users/甲/wins': increment(2), 'users/乙/losses': increment(2), 'users/乙/surrenders': increment(2),
        'users/甲/losses': increment(1), 'users/乙/runaways': increment(1), 'users/候/wins': increment(1),
        'users/甲/rejections': increment(1), 'users/候/last': { room: 'r', game: 'g' },
        'users/乙/last': { room: 'r', game: 'g', unknown: true }, 'users/甲/last': { room: 'other', game: 'g' },
        'results/r/g': { winner: '甲', loser: '乙', reason: 'resign', unknown: true },
    })) await denied(write(a, { ...valid, [key]: value }), key);
    await denied(write(a, score('resign', '乙', '甲')));
    await denied(write(a, score('resign', '甲', 'AbC')));
    await denied(write(a, score('abandon')));
    await denied(write(outside, valid));
    await denied(write(watch, valid));
    await denied(put(b, game + '/end/winner', 1));
    await denied(put(b, game + '/end/reason', 'abandon'));
    await denied(put(a, game + '/status', 'playing'));
    await denied(write(a, { ...valid, ...close }));
    assert.equal(await admin('v2/results'), null);
    assert.equal(await admin('v2/users/甲/wins'), 0);
    await write(a, valid);
    await denied(put(a, 'users/甲/wins', increment(1)));
    await denied(put(a, 'users/甲/wins', 0));
    await denied(put(a, 'users/甲/last/game', 'other'));
    await denied(erase(a, 'users/甲'));
    await denied(write(b, valid));
    await denied(put(b, 'results/r/g/winner', '乙'));
    await denied(put(a, 'results/r/g', valid['results/r/g']));
    await denied(erase(manager, 'results'));
    assert.equal(await admin('v2/users/乙/losses'), 1);
});

test('兩房同時計分時不能讓同一人的一次加分抵兩局', async () => {
    for (const winner of [0, 1] as const) {
        await playing(finish(start(), winner, 'five', 1200));
        const second = createGomoku([seat('甲'), seat('候')], {}, 500);
        await admin('v2/rooms/s', { ...lobby(), match: { gameId: 'h', seats: { 甲: true, 候: true } } });
        await admin('v2/members/s', { 甲: person(), 候: person() });
        await admin('v2/games/s/h', finish(second, winner, 'five', 1200));
        const firstScore = winner === 0 ? score('five') : score('five', '乙', '甲');
        const nextScore = winner === 0 ? score('five', '甲', '候', 'h', 's') : score('five', '候', '甲', 'h', 's');
        // 合併後甲只加一次，last 也只能對應其中一局。
        await denied(write(a, { ...firstScore, ...nextScore }));
        await write(a, firstScore);
        await write(a, nextScore);
        assert.equal(await read(a, 'users/甲/' + (winner === 0 ? 'wins' : 'losses')), 2);
    }
});

test('戰績只按終局原因加記認輸或離線判負', async () => {
    for (const reason of ['five', 'resign', 'abandon'] as const) {
        await playing(finish(start(), 0, reason, 1200));
        const valid = score(reason);
        for (const field of ['surrenders', 'runaways']) {
            const path = 'users/乙/' + field;
            if (!(path in valid)) await denied(write(b, { ...valid, [path]: increment(1) }), reason + ' ' + field);
        }
        await write(b, valid);
    }
});

test('戰績在對手離線逾十分鐘被清出名單後，仍可判定離線獲勝並計分', async () => {
    await write(a, open());
    await write(b, { 'users/乙/isOnline': false, 'users/乙/lastOnline': now() });
    await denied(erase(outside, 'members/r/乙'));
    const lastOnline = Date.now() - 660000;
    await admin('v2/users/乙/lastOnline', lastOnline);
    await erase(outside, 'members/r/乙');
    assert.equal(await read(a, 'members/r/乙'), null);
    assert.equal(await read(a, round + '/seats/乙'), true);

    await transact(a, game, s => claimAbandon(normalizeGomoku(s), 0, Date.now()));
    await put(a, round + '/ended', 'g');
    await write(a, score('abandon'));
    const users = await read(a, 'users');
    const last = { room: 'r', game: 'g' };
    assert.deepEqual(users.甲, { ...profile(), wins: 1, last });
    assert.deepEqual(users.乙, { ...profile(), isOnline: false, lastOnline, losses: 1, runaways: 1, last });
    assert.deepEqual(await admin('v2/results/r/g'), { winner: '甲', loser: '乙', reason: 'abandon' });
});

test('戰績在輸家認輸後先離房時，只能由留下的贏家補記', async () => {
    await write(a, open());
    await transact(b, game, s => resign(normalizeGomoku(s), 1, Date.now()));
    await put(b, round + '/ended', 'g');
    await erase(b, 'members/r/乙');
    await denied(write(b, score()));
    assert.equal(await admin('v2/results/r/g'), null);
    await write(a, score());
    const users = await read(a, 'users');
    const last = { room: 'r', game: 'g' };
    assert.deepEqual(users.甲, { ...profile(), wins: 1, last });
    assert.deepEqual(users.乙, { ...profile(), losses: 1, surrenders: 1, last });
    await denied(write(a, score()));
});

test('戰績在贏家轉為觀戰後，只能由仍在座的輸家提交', async () => {
    await playing(ended());
    await put(a, 'members/r/甲', join('watch'));
    await denied(write(a, score()));
    await write(b, score());
    assert.equal(await read(b, 'users/甲/wins'), 1);
    assert.equal(await read(b, 'users/乙/losses'), 1);
});

test('戰績核對房種、棋局、終局、真人、雙方座位與提交人', async () => {
    await playing(ended());
    for (const [path, bad] of Object.entries({
        'rooms/r/gameType': 'pool', 'rooms/r/match/gameId': 'new', 'rooms/r/match/seats/乙': null,
        'rooms/r/match/seats/甲': null,
        'games/r/g/kind': 'pool', 'games/r/g/end/winner': 2, 'games/r/g/status': 'playing',
        'games/r/g/end/reason': 'abandon', 'games/r/g/seats/1/id': 'bot_1', 'games/r/g/end/winner/unknown': true,
    })) {
        await admin('v2/' + path, bad);
        for (const db of [a, b]) await denied(write(db, score()), path);
        await playing(ended());
    }
    // 即使有當局座位，第三人也不能代替勝負雙方提交。
    await admin('v2/rooms/r/match/seats/候', true);
    await denied(write(extra, score()));
    await playing(ended());
    await admin('v2/games/r/g/kind', 'chess');
    await denied(write(a, score()), '棋種不符');
    await playing(ended());
    await admin('v2/games/r/g/seats/1/id', 'AbC');
    await denied(write(a, score('resign', '甲', 'AbC')));
    await playing(finish(start(), 0, 'abandon', 2000));
    const incomplete = score('abandon');
    delete incomplete['users/乙/runaways'];
    await denied(write(a, incomplete));
});

test('管理員僅能歸零戰績，清除遊戲須連同房間', async () => {
    await playing(ended());
    await write(a, score());
    const reset = Object.fromEntries(Object.values(accounts).flatMap(id =>
        Object.keys(zero).map(field => ['users/' + id + '/' + field, 0])));
    await denied(write(a, reset));
    await denied(put(manager, 'users/甲/wins', 7));
    await denied(put(manager, 'users/甲/wins', 2));
    await denied(put(manager, 'users/甲/rejections', 1));
    await denied(put(manager, 'users/甲/isOnline', false));
    await denied(put(manager, 'accounts/u1', '新'));
    await write(manager, reset);
    assert.equal((await read(b, 'users/甲')).wins, 0);
    assert.equal((await read(b, 'users/乙')).surrenders, 0);
    await denied(write(a, score()));
    const clear = Object.fromEntries(collections.map(k => [k, null]));
    for (const path of collections) {
        await denied(erase(a, path), path);
        await denied(erase(manager, path), path);
    }
    await denied(write(a, clear));
    await denied(write(manager, clear));
    await denied(write(a, { ...clear, clearRev: increment(1) }));
    await denied(write(manager, { rooms: null, members: null, clearRev: increment(1) }));
    await denied(write(manager, { ...clear, clearRev: 2 }));
    await write(manager, { ...clear, clearRev: increment(1) });
    for (const k of collections) assert.equal(await admin('v2/' + k), null);
    assert.equal(await admin('v2/clearRev'), 1);
    assert.ok(await read(b, 'users/甲'));
});

test('管理員才能在房間已清空時逐一刪除整個集合', async () => {
    await admin('v2/rooms', null);
    for (const path of collections) {
        if (path !== 'rooms') await admin('v2/' + path, { orphan: { old: 1 } });
        for (const db of [a, fresh]) await denied(erase(db, path), path);
        await erase(manager, path);
        assert.equal(await admin('v2/' + path), null);
    }
});

test('換局後可再次計分，前一局結果保留到刪房', async () => {
    await playing(ended());
    await write(a, score());
    await write(a, {
        [round]: { ...match, prev: 'g', gameId: 'second' }, [game]: null, 'games/r/second': start(),
    });
    await transact(b, 'games/r/second', () => ended());
    await write(a, score('resign', '甲', '乙', 'second'));
    assert.equal(await read(a, 'users/甲/wins'), 2);
    assert.equal(await read(b, 'users/乙/surrenders'), 2);
    assert.deepEqual(await read(b, 'users/乙/last'), { room: 'r', game: 'second' });
    await denied(write(a, score()));
    assert.deepEqual(Object.keys(await admin('v2/results/r')).sort(), ['g', 'second']);
    await erase(b, 'members/r/乙');
    await write(a, sweep('r', '甲', '候', '觀'));
    assert.equal(await admin('v2/results/r'), null);
});

test('非當局的牌局可清理，房間消失後不再開放語音或手牌', async () => {
    await playing(wolf(), 'werewolf');
    await admin('v2/games/r/old', wolf());
    await denied(read(b, 'games/r/old'));
    await denied(put(a, 'games/r/old/state/rev', 2));
    await erase(outside, 'games/r/old');
    await put(b, voice + 'peers/乙', peer('b'));
    await denied(erase(a, room));
    await admin('v2/' + room, null); // 保留名單與當局，確認房間消失後兩者都失去讀權。
    await denied(read(watch, game));
    await denied(read(b, voice + 'peers'));
    await erase(outside, 'voice/r');
    await erase(outside, 'games/r');
});

test('結果原因即使和牌局相同，也必須是 1 至 64 字的文字', async () => {
    for (const reason of [null, 12, '', '字'.repeat(65)]) {
        await playing(ended());
        await admin('v2/games/r/g/end/reason', reason);
        const patch = score('five');
        patch['results/r/g'] = { winner: '甲', loser: '乙', ...(reason === null ? {} : { reason }) };
        await denied(write(a, patch));
        assert.equal(await admin('v2/results/r/g'), null);
        assert.equal(await admin('v2/users/甲/wins'), 0);
    }
});

test('兩房局號相同時，同一人的勝場或敗場不能只記一次', async () => {
    for (const winner of [0, 1] as const) {
        await playing(finish(start(), winner, 'five', 1200));
        const second = createGomoku([seat('甲'), seat('候')], {}, 500);
        await admin('v2/rooms/s', { ...lobby(), match: { gameId: 'g', seats: { 甲: true, 候: true } } });
        await admin('v2/members/s', { 甲: person(), 候: person() });
        await admin('v2/games/s/g', finish(second, winner, 'five', 1200));
        const firstScore = winner === 0 ? score('five') : score('five', '乙', '甲');
        const nextScore = winner === 0 ? score('five', '甲', '候', 'g', 's') : score('five', '候', '甲', 'g', 's');
        // 合併後甲只加一次，last 也只能對應其中一局。
        await denied(write(a, { ...firstScore, ...nextScore }));
        await write(a, firstScore);
        await write(a, nextScore);
        assert.equal(await read(a, 'users/甲/' + (winner === 0 ? 'wins' : 'losses')), 2);
    }
});

test('玩家 ID 不能使用 __proto__', async () => {
    await denied(write(fresh, register('__proto__')));
    assert.equal(await admin('v2/accounts/new'), null);
});
