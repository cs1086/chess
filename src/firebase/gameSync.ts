import { get, push, ref, runTransaction, serverTimestamp, type Database } from 'firebase/database';
import { normalizePool } from '../games/pool/game';
import { canClaimWin, play, type Action } from '../games/pool/match';
import { toFirebaseValue } from '../utils/firebaseValue';
import { setMatchStatus } from './setMatchStatus';

export function transactGame(db: Database, game: string, change: Parameters<typeof runTransaction>[1],
    options?: Parameters<typeof runTransaction>[2]) {
    return runTransaction(ref(db, 'v2/games/' + game), change, options);
}

export function postGameChat(db: Database, game: string, message: object) {
    return push(ref(db, 'v2/games/' + game + '/chat'), message);
}

type PoolRequest = Exclude<Action, { type: 'claim' }> | {
    type: 'claim';
    opponentId: string;
    shot: number;
    since: number;
    away: number;
    isCurrent: () => boolean;
};

export async function commitPoolAction(db: Database, game: string, actor: string, action: PoolRequest, serverOffset: number) {
    const [room] = game.split('/');
    if (action.type === 'claim') {
        const { opponentId, away, since } = action;
        if (!canClaimWin(opponentId, away)) return false;
        if (away === Infinity) {
            const member = await get(ref(db, 'v2/members/' + room + '/' + opponentId));
            if (member.child('role').val() === 'player') return false;
        } else {
            const latest = (await get(ref(db, 'v2/users/' + opponentId))).val();
            if (!since || latest?.isOnline !== false || latest.lastOnline !== since) return false;
        }
        if (!action.isCurrent()) return false;
    }
    const result = await transactGame(db, game, raw => {
        if (!raw) return raw;
        if (raw.kind !== 'pool') return;
        const current = normalizePool(raw);
        if (action.type === 'claim') {
            // 交易重試時，仍須是同一桿、同一位對手和同一次離線或離房。
            const seat = current.players.findIndex(p => p.id === actor);
            if (!action.isCurrent() || current.shot !== action.shot
                || current.players[1 - seat]?.id !== action.opponentId) return;
        }
        const next = play(current, actor, action, Date.now() + serverOffset, action.type === 'claim' ? action.away : 0);
        if (!next) return;
        // 最後一桿一律使用資料庫時間，重連也不會重新開始播放。
        if (action.type === 'shoot' && next.last) {
            return toFirebaseValue({ ...next, last: { ...next.last, at: serverTimestamp() } });
        }
        return toFirebaseValue(next);
    }, { applyLocally: false });
    if (!result.committed || !result.snapshot.exists()) return false;
    if (result.snapshot.val().status === 'ended') {
        await setMatchStatus(db, room, game, 'ended').catch(error => console.error('更新房間失敗', error));
    }
    return true;
}
