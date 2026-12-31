import { initializeApp } from 'firebase/app';
import {
    browserLocalPersistence, browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth,
    onAuthStateChanged, signInWithPopup, signOut,
} from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase } from 'firebase/database';

// 開發時明確指定本機模擬器，使用獨立的 demo 專案，不沿用正式環境設定。
const port = import.meta.env.DEV && import.meta.env.VITE_DB_EMULATOR_PORT;
const projectId = 'demo-chess-ui';
const app = initializeApp(port ? { projectId, databaseURL: `https://${projectId}.firebaseio.com` } : {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
});

const auth = port ? null : initializeAuth(app, {
    persistence: browserLocalPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
});
export const db = getDatabase(app);

// 模擬器的權杖在建立連線時固定，切換帳號時重新初始化 SDK。
const testKey = import.meta.env.DEV && port ? 'chess_emulator_uid' : '';
if (import.meta.env.DEV && port) {
    const uid = localStorage.getItem(testKey);
    connectDatabaseEmulator(db, '127.0.0.1', Number(port), uid ? {
        mockUserToken: { sub: uid, firebase: { sign_in_provider: 'google.com', identities: {} } },
    } : undefined);
}

export function observeLogin(changed: (uid: string | null) => void) {
    if (import.meta.env.DEV && port) {
        changed(localStorage.getItem(testKey));
        const sync = (event: StorageEvent) => {
            if (event.key === testKey) location.reload();
        };
        window.addEventListener('storage', sync);
        return () => window.removeEventListener('storage', sync);
    }
    return onAuthStateChanged(auth!, user => changed(user?.uid ?? null));
}

export function login() {
    if (import.meta.env.DEV && port) {
        localStorage.setItem(testKey, crypto.randomUUID());
        location.reload();
        return Promise.resolve();
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return signInWithPopup(auth!, provider);
}

export function logout() {
    if (import.meta.env.DEV && port) {
        localStorage.removeItem(testKey);
        location.reload();
        return Promise.resolve();
    }
    return signOut(auth!);
}

// 同源其他網站也共用瀏覽器儲存空間，只有同一個專案、同一個帳號的分頁收得到。
const channelName = (uid: string) => 'chess.logout.' + app.options.projectId + '.' + uid;

export function handleLogoutRequests(uid: string, leaveAndSignOut: () => Promise<void>) {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(channelName(uid));
    let active = true;
    channel.onmessage = async ({ data }) => {
        if (typeof data?.request !== 'string') return;
        const id = data.request;
        channel.postMessage({ started: id });
        try {
            await leaveAndSignOut();
            if (active) channel.postMessage({ finished: id });
        } catch {
            // 由發起的分頁在逾時後完成登出。
        }
    };
    return () => { active = false; channel.close(); };
}

/** 被接手或還在讀帳號的分頁無法代替使用中的分頁取消斷線登記。 */
export async function requestLogout(uid: string) {
    const original = auth?.currentUser;
    if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(channelName(uid));
        const request = crypto.randomUUID();
        try {
            const finished = await new Promise<boolean>(resolve => {
                let timer = setTimeout(() => resolve(false), 1000);
                channel.onmessage = ({ data }) => {
                    if (data?.started === request) {
                        clearTimeout(timer);
                        // 離房、寫離線、取消斷線登記各有 1.5 秒上限。
                        timer = setTimeout(() => resolve(false), 6000);
                    } else if (data?.finished === request) {
                        clearTimeout(timer);
                        resolve(true);
                    }
                };
                channel.postMessage({ request });
            });
            if (finished) return;
        } finally { channel.close(); }
    }
    // 等候期間可能已經從另一分頁換帳號。
    if (import.meta.env.DEV && port ? localStorage.getItem(testKey) === uid
        : original?.uid === uid && auth?.currentUser === original) await logout();
}
