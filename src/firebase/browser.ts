export function embeddedBrowser(ua: string) {
    if (/\bLine\//i.test(ua)) return 'line';
    if (/FBAN|FBAV|FB_IAB|FB4A|FBIOS|Messenger|Instagram|MicroMessenger|WeChat/i.test(ua)
        || /Android.*(?:;\s*wv\b|Version\/4\.0.*Chrome\/)/i.test(ua)) return 'embedded';
    return null;
}

export function externalLink(href: string) {
    const url = new URL(href);
    url.searchParams.set('openExternalBrowser', '1');
    return url.href;
}

type StorageName = 'localStorage' | 'sessionStorage';

// 瀏覽器可能在取得儲存物件時就丟錯，因此連物件本身也要在 try 內讀取。
export function readStorage(name: StorageName, key: string) {
    try { return globalThis[name].getItem(key); }
    catch { return null; }
}

export function writeStorage(name: StorageName, key: string, value: string | null) {
    try {
        if (value === null) globalThis[name].removeItem(key);
        else globalThis[name].setItem(key, value);
    } catch {
        // 無法保存時，仍使用這一頁的狀態。
    }
}

const SESSION_KICKED_KEY = 'chess_session_kicked';
export const getKickedPlayer = () => readStorage('sessionStorage', SESSION_KICKED_KEY);
export const setKickedPlayer = (id: string | null) => writeStorage('sessionStorage', SESSION_KICKED_KEY, id);

export function loginProblem(error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return '';
    if (code === 'auth/popup-blocked') return '瀏覽器擋住了登入視窗，請允許彈出式視窗後再試。';
    if (code === 'auth/network-request-failed') return '網路連線失敗，請檢查網路後再試。';
    if (code === 'auth/web-storage-unsupported' || error instanceof DOMException) {
        return '瀏覽器無法儲存登入資料，空間可能已滿或被封鎖。請調整設定後再試，或改用其他瀏覽器。';
    }
    return 'Google 登入失敗，請稍後再試。';
}
