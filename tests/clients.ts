import assert from 'node:assert/strict';
import { initializeApp, deleteApp, setLogLevel } from 'firebase/app';
import { connectDatabaseEmulator, getDatabase, goOffline, type Database } from 'firebase/database';
import { setTimeout as delay } from 'node:timers/promises';
import { emulator, port } from './emulator.mjs';

export function clients(projectId: string) {
    const { databaseURL, admin, reset } = emulator(projectId);
    const devices: Database[] = [];
    setLogLevel('error');
    function client(uid: string) {
        const app = initializeApp({ projectId, databaseURL }, projectId + '-' + devices.length);
        const db = getDatabase(app);
        connectDatabaseEmulator(db, '127.0.0.1', port, {
            mockUserToken: { sub: uid, firebase: { sign_in_provider: 'google.com', identities: {} } },
        });
        devices.push(db);
        return db;
    }
    async function close() {
        await Promise.all(devices.map(db => deleteApp(db.app)));
    }
    return { client, close, admin, reset };
}

export async function waitFor(read: () => boolean | Promise<boolean>, message: string) {
    const end = Date.now() + 8000;
    while (!await read()) {
        if (Date.now() > end) throw new Error(message);
        await delay(30);
    }
}

// 等 SDK 登記交易並標為已送出才攔下網路請求，斷線時才能由 SDK 自行取消交易。
export async function holdTransaction(db: Database, path: string) {
    type Request = { p?: string; h?: string };
    type Send = (action: string, request: Request, respond?: (message: { s: string }) => void) => void;
    type Put = { request: Request; queued: boolean; onComplete: (status: string) => void };
    type Server = { sendRequest: Send; outstandingPuts_: Put[] };
    const server = (db as unknown as { _repoInternal: { server_: Server } })._repoInternal.server_;
    const sendRequest = server.sendRequest;
    let pending: Parameters<Send> | undefined;
    server.sendRequest = (...args) => {
        const [action, body] = args;
        if (!pending && action === 'p' && body.p === '/' + path && body.h !== undefined) pending = args;
        else sendRequest.apply(server, args);
    };
    try {
        await waitFor(() => !!pending, '未收到交易 ' + path);
    } finally {
        server.sendRequest = sendRequest;
    }
    const [action, request, respond] = pending!;
    const put = server.outstandingPuts_.find(entry => entry?.request === request);
    assert.ok(put?.queued && respond, '交易尚未標為已送出');
    let used = false;
    const take = () => {
        assert.ok(!used && server.outstandingPuts_.includes(put), '交易已處理或已由 SDK 取消');
        used = true;
    };
    return {
        send() {
            take();
            return new Promise<string>(resolve => sendRequest.call(server, action, request, message => {
                respond(message);
                resolve(message.s);
            }));
        },
        reject() {
            take();
            respond({ s: 'permission_denied' });
        },
        disconnect() {
            take();
            // 斷線走待送交易的 onComplete，不會收到網路回應，不能再呼叫 respond。
            const complete = put.onComplete;
            const statuses: string[] = [];
            put.onComplete = status => {
                statuses.push(status);
                complete(status);
            };
            goOffline(db);
            assert.ok(!server.outstandingPuts_.includes(put), '斷線後仍有待送交易');
            return statuses;
        },
    };
}
