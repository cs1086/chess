import { onIdTokenChanged, type Auth } from 'firebase/auth';
import { goOffline, type Database } from 'firebase/database';

/**
 * 必須在第一次使用資料庫之前訂閱。Auth 依訂閱順序通知，先關閉連線，
 * 伺服器才能在資料庫 SDK 撤掉身分之前，以原帳號執行 onDisconnect。
 */
export function watchAuthConnection(auth: Auth, db: Database) {
    let used: string | undefined;
    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        goOffline(db);
    };
    const stop = onIdTokenChanged(auth, user => {
        if (used && user?.uid !== used) close();
        used ??= user?.uid;
    });
    return { get closed() { return closed; }, close, stop };
}
