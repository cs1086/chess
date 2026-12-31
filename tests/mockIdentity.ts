// Auth SDK 載入時就會記住 fetch，這個模組必須在 Firebase 之前匯入。
import { emulator, port } from './emulator.mjs';

export const presence = emulator('demo-chess-presence');
const localFetch = globalThis.fetch;
const identities = new Map<string, string>();
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function signIn(uid: string) {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
        sub: uid, user_id: uid, aud: presence.project, iss: 'https://securetoken.google.com/' + presence.project,
        iat: now, auth_time: now, exp: now + 3600, firebase: { sign_in_provider: 'google.com', identities: {} },
    };
    const idToken = encode({ alg: 'none', typ: 'JWT' }) + '.' + encode(claims) + '.';
    identities.set(idToken, uid);
    return Response.json({ idToken, refreshToken: 'demo', expiresIn: '3600' });
}

// 只有本機測試資料庫會收到網路請求。兩個登入端點直接回傳測試資料。
globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === 'http://127.0.0.1:' + port && url.searchParams.get('ns') === presence.project) {
        return localFetch(input, { ...init, redirect: 'error' });
    }
    if (url.origin === 'https://identitytoolkit.googleapis.com' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (url.pathname === '/v1/accounts:signInWithCustomToken' && typeof body.token === 'string') {
            return signIn(body.token);
        }
        if (url.pathname === '/v1/accounts:lookup') {
            const localId = identities.get(body.idToken);
            if (localId) return Response.json({ users: [{ localId, providerUserInfo: [] }] });
        }
    }
    throw new Error('未設定的測試端點 ' + url.origin + url.pathname);
};
