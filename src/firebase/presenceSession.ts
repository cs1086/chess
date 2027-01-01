import { onDisconnect, onValue, ref, runTransaction, serverTimestamp, update, type Database, type TransactionResult } from 'firebase/database';
import type { UserProfile } from '../types';

const claimsByDb = new WeakMap<Database, Set<Promise<TransactionResult>>>();

// 上線交易送出中，同一條連線一次改同一位玩家的多個欄位，SDK 可能讓交易永遠沒有結果。
export async function updateStats(db: Database, path: string, patch: Record<string, unknown>) {
    const claims = claimsByDb.get(db);
    // 補登結束時可能立刻開始下一筆。最後一次確認和送出之間不能再 await。
    while (claims?.size) await Promise.allSettled(claims);
    return update(ref(db, path), patch);
}

interface PresenceCallbacks {
    setConnected: (connected: boolean) => void;
    setLoginError: (error: string | null) => void;
    setServerOffset: (offset: number) => void;
    setUser: (profile: UserProfile) => void;
    onKicked: () => void;
}

/**
 * 一般玩家登入可以接手 ID，重連時只能續用自己的工作階段。管理員可同時上線。
 * 先等伺服器接受斷線登記才上線，避免短暫連線後永遠顯示在線上。
 */
export function watchPlayer(db: Database, id: string, sessionId: string, isAdmin: boolean, callbacks: PresenceCallbacks) {
    const { setConnected, setLoginError, setServerOffset, setUser, onKicked } = callbacks;
    let kicked = false;
    const userRef = ref(db, `v2/users/${id}`);
    const claims = claimsByDb.get(db) ?? new Set<Promise<TransactionResult>>();
    claimsByDb.set(db, claims);
    let disposed = false;
    let generation = 0;
    let claimed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let stopProfile: (() => void) | undefined;
    const active = () => !disposed && !kicked;
    const timeout = setTimeout(() => {
        if (active() && !claimed) setConnected(false);
    }, 10000);
    const fail = (error: unknown) => {
        if (!active()) return;
        console.error('連線失敗', error);
        setLoginError('無法讀寫玩家資料，請確認連線和資料庫權限後重試');
        setConnected(false);
    };
    const kick = async () => {
        if (!active()) return;
        kicked = true;
        setConnected(false);
        // 通知畫面已被接手前，先取消這個分頁的斷線登記。
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, 1500); });
        await Promise.race([onDisconnect(userRef).cancel().catch(() => limit), limit]);
        clearTimeout(timer);
        if (!disposed) onKicked();
    };

    const connect = (version: number) => {
        // StrictMode 或網路在登入期間切換時，忽略過期的回呼。
        const valid = () => active() && generation === version;
        let failures = 0;
        let connected = false;
        const retry = (work: () => void, error: unknown) => {
            if (!valid()) return;
            // 交易失敗時連線可能仍在，不一定會再收到 connected 或新的玩家資料。
            if (++failures === 2) {
                connected = false;
                fail(error);
            }
            clearTimeout(retryTimer);
            retryTimer = setTimeout(() => { if (valid()) work(); }, Math.min(500 * 2 ** (failures - 1), 5000));
        };
        const publish = (profile: UserProfile) => {
            clearTimeout(timeout);
            clearTimeout(retryTimer);
            failures = 0;
            setUser({ ...profile, id, name: id });
            if (!connected) {
                connected = true;
                setConnected(true);
                setLoginError(null);
            }
        };
        const taken = (p: UserProfile) => !isAdmin && p.sessionId && p.sessionId !== sessionId;
        const claim = async (offline?: UserProfile) => {
            const transaction = runTransaction(userRef, (profile: UserProfile | null) => {
                if (!valid()) return;
                // 本機快取可能尚未載入。用空值讓交易重新核對，絕不建立玩家。
                if (!profile) return null;
                if (claimed && taken(profile)) return;
                // 多台管理員裝置會看見同一筆離線。只有第一個補登者能改寫這筆紀錄。
                if (offline && (profile.isOnline || profile.sessionId !== offline.sessionId ||
                    profile.lastOnline !== offline.lastOnline)) return;
                return { ...profile, lastOnline: serverTimestamp(), isOnline: true, sessionId };
            }, { applyLocally: false });
            claims.add(transaction);
            try { return await transaction; }
            finally { claims.delete(transaction); }
        };

        let latest: UserProfile | null = null;
        let repairing = false;
        const repair = async () => {
            if (!valid() || repairing || !latest || latest.isOnline) return;
            const offline = latest;
            repairing = true;
            try {
                // 其他分頁先補登時交易會中止。接手與否一律由訂閱的最新資料判斷。
                await claim(offline);
            } catch (error) {
                if (latest === offline) retry(repair, error);
            } finally {
                repairing = false;
                // 補登尚未確認，下一台裝置也可能已斷線。
                if (latest !== offline) void repair();
            }
        };
        const watch = () => {
            stopProfile = onValue(userRef, snapshot => {
                if (!valid()) return;
                latest = snapshot.val();
                if (!latest) {
                    connected = false;
                    fail(new Error('找不到玩家資料'));
                    return;
                }
                if (taken(latest)) { void kick(); return; }
                if (latest.isOnline) publish(latest);
                else void repair();
            }, error => {
                latest = null;
                retry(watch, error);
            });
        };
        const start = async () => {
            try {
                await onDisconnect(userRef).update({ isOnline: false, lastOnline: serverTimestamp() });
                if (!valid()) return;
                const result = await claim();
                if (!valid()) return;
                if (!result.committed) { void kick(); return; }
                claimed = true;
                publish(result.snapshot.val());
                // 每次重連都重新取第一份資料，補上交易確認前已送達的離線或接手。
                if (valid()) watch();
            } catch (error) {
                retry(start, error);
            }
        };
        void start();
    };

    const stopConnection = onValue(ref(db, '.info/connected'), snapshot => {
        if (!active()) return;
        const version = ++generation;
        clearTimeout(retryTimer);
        stopProfile?.();
        stopProfile = undefined;
        if (snapshot.val() !== true) {
            if (claimed) setConnected(false);
            return;
        }
        connect(version);
    }, fail);
    const stopOffset = onValue(ref(db, '.info/serverTimeOffset'), snapshot => {
        setServerOffset(Number(snapshot.val()) || 0);
    });
    return {
        close() {
            disposed = true;
            clearTimeout(timeout);
            clearTimeout(retryTimer);
            stopProfile?.();
            stopConnection();
            stopOffset();
        },
    };
}
