import { initializeApp } from 'firebase/app';
import {
    browserLocalPersistence, browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth,
    onAuthStateChanged, signInWithPopup, signOut,
} from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase } from 'firebase/database';
import { coordinateLogout } from './logout';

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

// 同源的其他網站也共用瀏覽器儲存空間，只通知同一個專案與帳號的分頁。
export function accountLogout(uid: string) {
    const original = auth?.currentUser;
    return coordinateLogout('chess.logout.' + app.options.projectId + '.' + uid, async () => {
        // 等各分頁收尾期間，玩家可能已換帳號。
        if (import.meta.env.DEV && port) {
            if (localStorage.getItem(testKey) !== uid) return;
            localStorage.removeItem(testKey);
            location.reload();
        } else if (original?.uid === uid && auth?.currentUser === original) {
            await signOut(auth);
        }
    });
}
