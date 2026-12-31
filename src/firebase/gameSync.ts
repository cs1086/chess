import { get, push, ref, runTransaction, type Database } from 'firebase/database';

export function transactGame(db: Database, game: string, change: Parameters<typeof runTransaction>[1],
    options?: Parameters<typeof runTransaction>[2]) {
    return runTransaction(ref(db, 'v2/games/' + game), change, options);
}

export async function readPresence(db: Database, id: string) {
    return (await get(ref(db, 'v2/users/' + id))).val();
}

export function postGameChat(db: Database, game: string, message: object) {
    return push(ref(db, 'v2/games/' + game + '/chat'), message);
}
