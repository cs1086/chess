import { useEffect, useState } from 'react';
import { watchPlayer } from '../firebase/presenceSession';
import { db } from '../firebase/config';
import type { UserProfile } from '../types';

export const SESSION_KICKED_KEY = 'chess_session_kicked';

export function usePlayerPresence(id: string | null, isAdmin: boolean) {
    const [sessionId] = useState(() => Math.random().toString(36).slice(2));
    const [user, setUser] = useState<UserProfile | null>(null);
    const [connected, setConnected] = useState<boolean | null>(null);
    const [loginError, setLoginError] = useState<string | null>(null);
    const [serverOffset, setServerOffset] = useState(0);

    useEffect(() => {
        if (!id) return;
        return watchPlayer(db, id, sessionId, isAdmin, {
            setUser, setConnected, setLoginError, setServerOffset,
            onKicked() {
                sessionStorage.setItem(SESSION_KICKED_KEY, id);
                window.location.reload();
            },
        }).close;
    }, [id, sessionId, isAdmin]);

    return { user, connected, loginError, serverOffset };
}
