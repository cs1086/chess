import { get, goOnline, ref, serverTimestamp, update, type Database } from 'firebase/database';

export const zeroStats = { wins: 0, losses: 0, surrenders: 0, runaways: 0, rejections: 0 };

export function denied(error: unknown) {
    return error instanceof Error && /permission[_ ]denied/i.test(error.message);
}

export async function accountId(db: Database, uid: string): Promise<string | null> {
    // 前次登出可能為了執行斷線登記而主動關閉連線。
    goOnline(db);
    return (await get(ref(db, 'v2/accounts/' + uid))).val();
}

export async function registerPlayer(db: Database, uid: string, id: string) {
    try {
        await update(ref(db, 'v2'), {
            ['accounts/' + uid]: id,
            ['names/' + id.toLowerCase()]: uid,
            ['users/' + id]: { ...zeroStats, isOnline: false, lastOnline: serverTimestamp() },
        });
        return id;
    } catch (error) {
        if (!denied(error)) throw error;
        // 另一台裝置可能已登記，或上一次寫入成功但沒收到回應。
        const registered = await accountId(db, uid).catch(cause => {
            throw new Error('無法確認玩家 ID', { cause });
        });
        if (registered) return registered;
        throw error;
    }
}

export function resetStats(db: Database, ids: string[]) {
    const patch = Object.fromEntries(ids.flatMap(id => Object.keys(zeroStats).map(key => [id + '/' + key, 0])));
    return update(ref(db, 'v2/users'), patch);
}
