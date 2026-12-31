import { onDisconnect, push, ref, remove, serverTimestamp, set, type Database } from 'firebase/database';
import { watchRestricted } from './subscriptions';

export interface Signal {
    from: string; fs: string; ts: string; kind: 'offer' | 'answer' | 'ice'; sdp?: string; cand?: string;
}

export function connectVoice(db: Database, gameId: string, me: string, session: string, speaker: boolean,
    callbacks: {
        receive: (signal: Signal | null) => void;
        peers: (value: unknown) => void;
        talk: (value: Record<string, unknown>) => void;
        failed: () => void;
    }) {
    const path = (key: string) => ref(db, 'v2/voice/' + gameId + '/' + key);
    const peer = path('peers/' + me);
    const inbox = path('inbox/' + me);
    const talking = path('talk/' + me);
    const mine = [peer, inbox, talking];
    for (const target of mine) void onDisconnect(target).remove().catch(callbacks.failed);
    void set(peer, { session, speaker, at: serverTimestamp() }).catch(callbacks.failed);
    const stops = [
        watchRestricted(db, inbox, me, gameId, snap => {
            void remove(snap.ref).catch(() => {});
            callbacks.receive(snap.val());
        }, callbacks.failed, true),
        watchRestricted(db, path('peers'), me, gameId, snap => callbacks.peers(snap.val()), callbacks.failed),
        watchRestricted(db, path('talk'), me, gameId, snap => callbacks.talk(snap.val() ?? {}), callbacks.failed),
    ];
    return {
        send(to: string, signal: Signal) {
            void push(path('inbox/' + to), signal).catch(() => {});
        },
        talk(on: boolean) {
            void set(talking, on ? session : null).catch(() => {});
        },
        close() {
            stops.forEach(stop => stop());
            for (const target of mine) {
                void onDisconnect(target).cancel().catch(() => {});
                void remove(target).catch(() => {});
            }
        },
    };
}
