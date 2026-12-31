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

const SESSION_KICKED_KEY = 'chess_session_kicked';

export function getKickedPlayer() {
    try { return sessionStorage.getItem(SESSION_KICKED_KEY); }
    catch { return null; }
}

export function setKickedPlayer(id: string | null) {
    try {
        if (id === null) sessionStorage.removeItem(SESSION_KICKED_KEY);
        else sessionStorage.setItem(SESSION_KICKED_KEY, id);
    } catch {
        // 分頁儲存不可用時略過標記，讓登入和重新載入照常進行。
    }
}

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
