import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
    browserLocalPersistence, browserPopupRedirectResolver, GoogleAuthProvider, initializeAuth,
    inMemoryPersistence, onAuthStateChanged, setPersistence, signInWithPopup, signOut, updateCurrentUser,
} from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, goOffline } from 'firebase/database';
import { watchAuthConnection } from './authConnection';

// 開發時明確指定本機模擬器，使用獨立的 demo 專案，不沿用正式環境設定。
const port = import.meta.env.DEV && import.meta.env.VITE_DB_EMULATOR_PORT;
const projectId = 'demo-chess-ui';
const options = port ? { projectId, databaseURL: `https://${projectId}.firebaseio.com` } : {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Firebase 用 app 名稱區分登入資料。舊分頁即使在登出後才核對完帳號，
// 也只會寫回舊版本。第一次登出前沿用預設 app，保留既有登入。
const versionKey = 'chess.loginVersion.' + options.projectId;
let version = '[DEFAULT]';
function readVersion() {
    try { return localStorage.getItem(versionKey) || '[DEFAULT]'; }
    catch { return version; }
}
function writeVersion() {
    try {
        localStorage.setItem(versionKey, crypto.randomUUID());
        return true;
    } catch { return false; }
}
if (!port) version = readVersion();

function createAuth(app: FirebaseApp) {
    return initializeAuth(app, {
        persistence: browserLocalPersistence,
        popupRedirectResolver: browserPopupRedirectResolver,
    });
}

const app = initializeApp(options, version);
let auth = port ? null : createAuth(app);
export const db = getDatabase(app);
const connection = auth && watchAuthConnection(auth, db);
let notify: ((uid: string | null) => void) | undefined;
let stopAuth: (() => void) | undefined;

function watchLogin() {
    const current = auth!;
    stopAuth = onAuthStateChanged(current, user => {
        followVersion();
        if (current === auth) notify?.(user?.uid ?? null);
    });
}

function followVersion() {
    const next = readVersion();
    if (next === version) return false;
    const old = auth!;
    connection!.close();
    connection!.stop();
    stopAuth?.();
    notify?.(null);

    // 手機和 Safari 要在點擊前載好彈窗元件，因此回到登入頁就建立新 Auth。
    // 資料庫仍綁在原 app，等下次登入再整頁重建。
    version = next;
    auth = createAuth(initializeApp(options, version));
    // 清空網站資料後可能重用已改存記憶體的預設 Auth，重新登入前要恢復共用儲存。
    void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
    if (notify) watchLogin();

    // 兩步都排在舊 Auth 初始化之後。先移到記憶體，避免晚到的同步操作再寫入共用儲存。
    void setPersistence(old, inMemoryPersistence).then(() => signOut(old)).catch(() => {
        // 儲存空間可能已被停用。舊版本已斷線，也不再用於登入。
    });
    return true;
}

if (auth) {
    window.addEventListener('storage', followVersion);
    document.addEventListener('visibilitychange', followVersion);
}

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
    notify = uid => {
        if (uid && connection?.closed) location.reload();
        else changed(uid);
    };
    watchLogin();
    return () => { stopAuth?.(); notify = undefined; };
}

export function login() {
    if (import.meta.env.DEV && port) {
        localStorage.setItem(testKey, crypto.randomUUID());
        testLoginChanged?.();
        return Promise.resolve();
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const source = auth!;
    return signInWithPopup(source, provider).then(async result => {
        // 選帳號期間，另一頁可能已經登出。把選好的帳號交給目前版本。
        followVersion();
        if (source !== auth) await updateCurrentUser(auth!, result.user);
    });
}

export async function logout() {
    if (import.meta.env.DEV && port) {
        localStorage.removeItem(testKey);
        disconnectTestUser();
        return;
    }
    // 舊頁面的按鈕可能比其他分頁的登出通知早到，只跟隨已經換好的版本。
    if (followVersion()) return;
    if (!writeVersion()) {
        // 刪掉登入資料後可能騰出空間。仍要換版本，隔開其他分頁正在核對的舊帳號。
        const current = auth!;
        await signOut(current);
        if (followVersion() || current !== auth) return;
        if (!writeVersion()) {
            window.alert('這一頁已登出，但瀏覽器的儲存空間無法寫入。棋聚若還開在其他分頁，請一併關閉。');
            // 先重建連線，避免下次登入後重新載入時丟失只存在記憶體的帳號。
            location.reload();
            return;
        }
    }
    followVersion();
}
