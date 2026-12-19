import { initializeApp } from 'firebase/app';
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

export const db = getDatabase(app);
if (port) connectDatabaseEmulator(db, '127.0.0.1', Number(port));
