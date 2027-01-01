import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export const port = Number(process.env.CHESS_EMULATOR_PORT ?? process.env.VITE_DB_EMULATOR_PORT ?? 19037);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
const endpoint = '127.0.0.1:' + port;
if (process.env.FIREBASE_DATABASE_EMULATOR_HOST !== undefined) {
    assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, endpoint);
}

export function emulator(project) {
    assert.ok(['demo-chess-presence', 'demo-chess-rooms', 'demo-chess-ui'].includes(project));
    const base = 'http://' + endpoint;
    const ns = '?ns=' + project;
    async function admin(path, data) {
        const response = await fetch(base + '/' + path + '.json' + ns, {
            method: data === undefined ? 'GET' : 'PUT',
            redirect: 'error', signal: AbortSignal.timeout(10000),
            headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(data),
        });
        const body = await response.text();
        assert.ok(response.ok, body);
        return JSON.parse(body);
    }
    async function reset() {
        await admin('.settings/rules', JSON.parse(await readFile('database.rules.json', 'utf8')));
        await admin('', null);
    }
    return { project, databaseURL: base + ns, admin, reset };
}
