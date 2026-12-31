import { initializeApp, deleteApp, setLogLevel } from 'firebase/app';
import { connectDatabaseEmulator, getDatabase, type Database } from 'firebase/database';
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
