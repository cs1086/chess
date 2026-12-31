import { initializeApp } from 'firebase/app';
import {
    browserLocalPersistence, browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth,
    onAuthStateChanged, signInWithPopup, signOut,
} from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, goOffline } from 'firebase/database';
import { watchAuthConnection } from './authConnection';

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
const connection = auth && watchAuthConnection(auth, db);

// 模擬器的權杖在建立連線時固定。登出就斷線，下一次登入再重新初始化 SDK。
const testKey = import.meta.env.DEV && port ? 'chess_emulator_uid' : '';
let testUid: string | null = null;
let testLoginChanged: (() => void) | undefined;
function disconnectTestUser() {
    testUid = null;
    goOffline(db);
    testLoginChanged?.();
}
if (import.meta.env.DEV && port) {
    testUid = localStorage.getItem(testKey);
    connectDatabaseEmulator(db, '127.0.0.1', Number(port), testUid ? {
        mockUserToken: { sub: testUid, firebase: { sign_in_provider: 'google.com', identities: {} } },
    } : undefined);
    window.addEventListener('storage', event => {
        if (event.storageArea === localStorage && event.key === testKey) disconnectTestUser();
    });
}

export function observeLogin(changed: (uid: string | null) => void) {
    // 只在使用線上功能時重新載入，避免打斷單機撞球。新帳號不沿用舊連線的待送寫入。
    if (import.meta.env.DEV && port) {
        testLoginChanged = () => {
            const uid = localStorage.getItem(testKey);
            if (uid && uid !== testUid) location.reload();
            else changed(uid);
        };
        testLoginChanged();
        return () => { testLoginChanged = undefined; };
    }
    return onAuthStateChanged(auth!, user => {
        if (user && connection?.closed) location.reload();
        else changed(user?.uid ?? null);
    });
}

export function login() {
    if (import.meta.env.DEV && port) {
        localStorage.setItem(testKey, crypto.randomUUID());
        testLoginChanged?.();
        return Promise.resolve();
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return signInWithPopup(auth!, provider);
}

export function logout() {
    if (import.meta.env.DEV && port) {
        localStorage.removeItem(testKey);
        disconnectTestUser();
        return Promise.resolve();
    }
    return signOut(auth!);
}
