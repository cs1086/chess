import { increment } from 'firebase/database';
import { isBotId, type AnyBoardState } from './types';
import type { UserProfile } from '../../types';

export function alreadyScored(last: UserProfile['last'], gameId: string) {
    return !!last && last.room + '/' + last.game === gameId;
}

export function scorePatch(gameId: string, s: AnyBoardState) {
    const end = s.end;
    if (s.status !== 'ended' || !end || end.winner === null || s.seats.length !== 2 || s.seats.some(p => isBotId(p.id))) return;
    const winner = s.seats[end.winner]?.id;
    const loser = s.seats[1 - end.winner]?.id;
    if (!winner || !loser) return;
    const [room, game] = gameId.split('/');
    const last = { room, game };
    const patch: Record<string, unknown> = {
        ['results/' + gameId]: { winner, loser, reason: end.reason },
        ['users/' + winner + '/wins']: increment(1),
        ['users/' + loser + '/losses']: increment(1),
        ['users/' + winner + '/last']: last,
        ['users/' + loser + '/last']: last,
    };
    if (end.reason === 'resign') patch['users/' + loser + '/surrenders'] = increment(1);
    if (end.reason === 'abandon') patch['users/' + loser + '/runaways'] = increment(1);
    return patch;
}
