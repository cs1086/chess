import { useEffect, useRef, useState } from 'react';
import { watchPlayer } from '../firebase/presenceSession';
import { db } from '../firebase/config';
import type { UserProfile } from '../types';

export const SESSION_KICKED_KEY = 'chess_session_kicked';
export const USER_ID_KEY = 'chess_userId';

export function usePlayerPresence(id: string | null, isAdmin: boolean) {
    const [sessionId] = useState(() => Math.random().toString(36).slice(2));
    const [user, setUser] = useState<UserProfile | null>(null);
    const [connected, setConnected] = useState<boolean | null>(null);
    const [loginError, setLoginError] = useState<string | null>(null);
    const [serverOffset, setServerOffset] = useState(0);
    const session = useRef<ReturnType<typeof watchPlayer> | null>(null);

    useEffect(() => {
        if (!id) return;
        const listener = watchPlayer(db, id, sessionId, isAdmin, {
            setUser, setConnected, setLoginError, setServerOffset,
            onKicked() {
                sessionStorage.setItem(SESSION_KICKED_KEY, id);
                window.location.reload();
            },
        });
        session.current = listener;
        return () => {
            listener.close();
            session.current = null;
        };
    }, [id, sessionId, isAdmin]);

    const logout = async () => {
        await session.current?.logout();
        localStorage.removeItem(USER_ID_KEY);
        sessionStorage.removeItem(SESSION_KICKED_KEY);
        window.location.reload();
    };

    return { user, connected, loginError, logout, serverOffset };
}
