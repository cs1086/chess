import { goOffline, onDisconnect, onValue, ref, runTransaction, serverTimestamp, type Database } from 'firebase/database';
import type { UserProfile } from '../types';

interface PresenceCallbacks {
    setConnected: (connected: boolean) => void;
    setLoginError: (error: string | null) => void;
    setServerOffset: (offset: number) => void;
    setUser: (profile: UserProfile) => void;
    onKicked: () => void;
}

export async function settle(work: Promise<unknown>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 1500); });
    try { return await Promise.race([work.then(() => true), timeout]); }
    catch { return await timeout; }
    finally { clearTimeout(timer); }
}

/**
 * 登入可以接手 ID，網路恢復時則只能續用自己的工作階段。
 * 先等伺服器接受斷線登記才上線，避免短暫連線後永遠顯示在線上。
 */
export function watchPlayer(db: Database, id: string, sessionId: string, isAdmin: boolean, callbacks: PresenceCallbacks) {
    const { setConnected, setLoginError, setServerOffset, setUser, onKicked } = callbacks;
    let signingOut = false;
    const userRef = ref(db, `v2/users/${id}`);
    let disposed = false;
    let generation = 0;
    let claimed = false;
    let connected = false;
    let online = false;
    let stopProfile: (() => void) | undefined;
    const active = () => !disposed && !signingOut;
    const timeout = setTimeout(() => {
        if (active() && !claimed) setConnected(false);
    }, 10000);
    const fail = (error: unknown) => {
        if (!active()) return;
        console.error('連線失敗', error);
        setLoginError('無法讀寫玩家資料，請確認連線和資料庫權限後重試');
        setConnected(false);
    };
    const kick = () => {
        if (!active()) return;
        signingOut = true;
        setConnected(false);
        void settle(onDisconnect(userRef).cancel()).then(() => { if (!disposed) onKicked(); });
    };

    const claim = async (version: number) => {
        // StrictMode 或網路在登入期間切換時，忽略過期的回呼。
        const valid = () => active() && generation === version;
        const result = await runTransaction(userRef, (profile: UserProfile | null) => {
            if (!valid()) return;
            // 本機快取可能尚未載入。用空值讓交易重新核對，絕不建立玩家。
            if (!profile) return null;
            if (claimed && !isAdmin && profile.sessionId && profile.sessionId !== sessionId) return;
            return { ...profile, lastOnline: serverTimestamp(), isOnline: true, sessionId };
        }, { applyLocally: false });
        if (!valid()) return;
        if (!result.committed) { kick(); return; }
        claimed = true;
        online = true;
        clearTimeout(timeout);
        setConnected(true);
        setLoginError(null);

        // 重新整理時，舊分頁的離線紀錄可能較晚才送到。只修復自己的狀態。
        stopProfile ??= onValue(userRef, snapshot => {
            if (!active() || !online) return;
            const profile = snapshot.val() as UserProfile | null;
            if (!isAdmin && profile?.sessionId && profile.sessionId !== sessionId) { kick(); return; }
            if (!profile?.isOnline) {
                if (!isAdmin || !profile?.sessionId || profile.sessionId === sessionId) {
                    void claim(generation).catch(fail);
                }
                return;
            }
            setUser({ ...profile, id, name: id });
        }, fail);
        // 重連時伺服器已送出最新資料，原訂閱不一定會再觸發一次。
        const latest = result.snapshot.val() as UserProfile;
        if (active()) setUser({ ...latest, id, name: id });
    };

    const stopConnection = onValue(ref(db, '.info/connected'), snapshot => {
        if (!active()) return;
        const version = ++generation;
        connected = snapshot.val() === true;
        online = false;
        if (!connected) {
            if (claimed) setConnected(false);
            return;
        }
        void onDisconnect(userRef).update({ isOnline: false, lastOnline: serverTimestamp() })
            .then(() => {
                if (active() && version === generation) return claim(version);
            })
            .catch(error => { if (version === generation) fail(error); });
    }, fail);
    const stopOffset = onValue(ref(db, '.info/serverTimeOffset'), snapshot => {
        setServerOffset(Number(snapshot.val()) || 0);
    });
    return {
        close() {
            disposed = true;
            clearTimeout(timeout);
            stopProfile?.();
            stopConnection();
            stopOffset();
        },
        async logout() {
            signingOut = true;
            if (!connected) return;
            // 上線交易可能還在等確認。同一路徑的離線交易會排在它之後，只更新自己的工作階段。
            const confirmed = await settle(runTransaction(userRef, profile => {
                // 上線交易結束後，新的監聽可能還沒拿到資料。先讓伺服器核對空值。
                if (!profile) return null;
                if (profile.sessionId !== sessionId) return;
                return { ...profile, isOnline: false, lastOnline: serverTimestamp() };
            }, { applyLocally: false }));
            // 只有寫入成功或已確認是別的工作階段，才取消登記。
            // 交易失敗或逾時時，趁身分還有效先斷線，讓伺服器執行登記。
            if (confirmed) await settle(onDisconnect(userRef).cancel());
            else goOffline(db);
        },
    };
}
