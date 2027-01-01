import { ref, runTransaction, set, type Database } from 'firebase/database';
import { denied } from './accounts';

/** 設定時由規則比對當局，取消時用交易比對原本的結算標記。 */
export async function setMatchStatus(db: Database, roomId: string, gameId: string, status: 'playing' | 'ended') {
    const [r, g] = gameId.split('/');
    if (r !== roomId || !g) return;
    const ended = ref(db, 'v2/rooms/' + r + '/match/ended');
    try {
        if (status === 'ended') await set(ended, g);
        else await runTransaction(ended, old => old === null || old === g ? null : undefined, { applyLocally: false });
    } catch (error) {
        if (!denied(error)) throw error;
    }
}
