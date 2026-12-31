import { get, ref, serverTimestamp, update, type Database } from 'firebase/database';

export const zeroStats = { wins: 0, losses: 0, surrenders: 0, runaways: 0, rejections: 0 };

export function denied(error: unknown) {
    return error instanceof Error && /permission[_ ]denied/i.test(error.message);
}

export async function accountId(db: Database, uid: string): Promise<string | null> {
    return (await get(ref(db, 'v2/accounts/' + uid))).val();
}

export function registerPlayer(db: Database, uid: string, id: string) {
    return update(ref(db, 'v2'), {
        ['accounts/' + uid]: id,
        ['names/' + id.toLowerCase()]: uid,
        ['users/' + id]: { ...zeroStats, isOnline: false, lastOnline: serverTimestamp() },
    });
}

export function resetStats(db: Database, ids: string[]) {
    const patch = Object.fromEntries(ids.flatMap(id => Object.keys(zeroStats).map(key => [id + '/' + key, 0])));
    return update(ref(db, 'v2/users'), patch);
}
