import {
    get, onChildAdded, onValue, ref, type Database, type DatabaseReference, type DataSnapshot, type Unsubscribe,
} from 'firebase/database';
import type { Room } from '../types';
import { composeRooms, findRoom, overflow, removalNotice, type Members, type RoomData, type Users } from './roomLifecycle';
import { resolveOverflow } from './roomActions';

export interface LobbyData { rooms: Room[]; users: Users; current: Room | null }

/** 三份訂閱都抵達才發布。update 的本機事件可能被伺服器撤回，等確認再切換房間。 */
export function watchLobby(db: Database, me: string, publish: (data: LobbyData) => void,
    notify: (message: string) => void, failure: (error: Error) => void) {
    let data: Record<string, RoomData> | undefined;
    let members: Members | undefined;
    let users: Users | undefined;
    let before: Room | null = null;
    let pending = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let left: string | undefined;
    let checking: string | undefined;

    async function confirm<T>(action: () => Promise<T>, leaving?: string) {
        clearTimeout(timer);
        checking = undefined;
        pending++;
        try {
            const result = await action();
            if (leaving) left = leaving;
            return result;
        } finally {
            pending--;
            refresh();
        }
    }

    function refresh(stable = false) {
        if (stopped || pending || !data || !members || !users) return;
        const rooms = composeRooms(data, members, users);
        const current = findRoom(rooms, me);
        const excess = rooms.find(r => overflow(r, me));
        if (excess || (before && before.id !== current?.id && left !== before.id)) {
            // 請出時名單與 kicked 可能分開抵達。保留原畫面，等到兩者都穩定再判斷。
            const affected = excess ?? rooms.find(room => room.id === before?.id);
            const reason = [affected?.id, affected?.kicked?.[me], affected?.members[me]?.at,
                affected?.activeGameId, excess?.allowSpectators, current?.id].join('/');
            if (!stable || checking !== reason) {
                if (checking !== reason) {
                    clearTimeout(timer);
                    checking = reason;
                    timer = setTimeout(() => refresh(true), 600);
                }
                return;
            }
            checking = undefined;
            if (excess) {
                const leaving = excess.allowSpectators ? undefined : excess.id;
                void confirm(() => resolveOverflow(db, excess, me), leaving)
                    .then(message => { if (!stopped) notify(message); })
                    .catch(() => { /* 同時有人離開或身分改變，依新名單重算。 */ });
                return;
            }
            if (before) notify(removalNotice(before, affected, me));
        }
        clearTimeout(timer);
        timer = undefined;
        checking = undefined;
        left = undefined;
        before = current;
        publish({ rooms, users, current });
    }

    const stops = [
        onValue(ref(db, 'v2/rooms'), snap => { data = snap.val() ?? {}; refresh(); }, failure),
        onValue(ref(db, 'v2/members'), snap => { members = snap.val() ?? {}; refresh(); }, failure),
        onValue(ref(db, 'v2/users'), snap => { users = snap.val() ?? {}; refresh(); }, failure),
    ];
    return {
        confirm,
        isPending: () => pending > 0,
        close() {
            stopped = true;
            clearTimeout(timer);
            stops.forEach(stop => stop());
        },
    };
}

async function canRead(db: Database, me: string, room: string, game?: string) {
    const [member, data] = await Promise.all([
        get(ref(db, 'v2/members/' + room + '/' + me)), get(ref(db, 'v2/rooms/' + room)),
    ]);
    if (!member.exists() || !data.exists()) return false;
    if (!game) return true;
    const match = data.child('match').val();
    return match?.gameId === game && (member.child('role').val() === 'watch' || match.seats?.[me] === true);
}

/** SDK 收回讀權後會取消監聽。只在仍屬於同一房、同一盤時重訂。 */
export function watchRestricted(db: Database, target: DatabaseReference, me: string, id: string,
    receive: (snapshot: DataSnapshot) => void, failed: () => void, children = false) {
    const [room, game] = id.split('/');
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stop: Unsubscribe;
    const retry = () => {
        if (stopped) return;
        timer = setTimeout(async () => {
            let allowed: boolean;
            try { allowed = await canRead(db, me, room, game); }
            catch {
                if (stopped) return;
                if (++attempts < 3) retry();
                else failed();
                return;
            }
            if (!allowed || stopped) return;
            if (++attempts >= 3) failed();
            else listen();
        }, 700);
    };
    const listen = () => {
        const next = (snap: DataSnapshot) => {
            if (stopped) return;
            attempts = 0;
            receive(snap);
        };
        stop = children ? onChildAdded(target, next, retry) : onValue(target, next, retry);
    };
    listen();
    return () => { stopped = true; clearTimeout(timer); stop(); };
}

export function watchGame(db: Database, me: string, id: string, suffix: '' | '/state' | '/chat',
    receive: (snapshot: DataSnapshot) => void, failed: () => void) {
    const [room, game] = id.split('/');
    let timer: ReturnType<typeof setTimeout>;
    let version = 0;
    const stop = watchRestricted(db, ref(db, 'v2/games/' + id + suffix), me, id, snap => {
        clearTimeout(timer);
        const current = ++version;
        if (snap.exists() || suffix === '/chat') return receive(snap);
        // 先收到舊局刪除、後收到換局或回房通知時，不顯示「找不到對局」。
        timer = setTimeout(async () => {
            const active = await canRead(db, me, room, game).catch(() => false);
            if (version === current && active) receive(snap);
        }, 600);
    }, failed);
    return () => { version++; clearTimeout(timer); stop(); };
}

export function watchChat(db: Database, me: string, room: string,
    receive: (snapshot: DataSnapshot) => void, failed: () => void) {
    return watchRestricted(db, ref(db, 'v2/chat/' + room), me, room, receive, failed);
}
