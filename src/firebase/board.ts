import { get, ref, type Database } from 'firebase/database';
import type { AnyBoardState } from '../games/common/types';
import { alreadyScored, scorePatch } from '../games/common/stats';
import type { Room } from '../types';
import { boardModuleFor, boardModuleOfKind } from '../games/registry';
import { toFirebaseValue } from '../utils/firebaseValue';
import { transactGame } from './gameSync';
import { denied } from './accounts';
import { updateStats } from './presenceSession.ts';
import { setMatchStatus } from './setMatchStatus';

// 畫面先收到終局快照時，離開和換盤要等同一份計分請求完成。
const pending = new WeakMap<Database, Map<string, Promise<void>>>();

async function recorded(db: Database, me: string, gameId: string) {
    const last = await get(ref(db, 'v2/users/' + me + '/last'));
    return alreadyScored(last.val(), gameId);
}

export async function recordBoardResult(db: Database, gameId: string, me: string, state: AnyBoardState) {
    const patch = scorePatch(gameId, state);
    if (!patch || !boardModuleOfKind(state.kind)?.recordsStats || !state.seats.some(p => p.id === me)) return;
    const writes = pending.get(db) ?? new Map<string, Promise<void>>();
    pending.set(db, writes);
    const existing = writes.get(gameId);
    if (existing) return existing;
    const save = async () => {
        if (await recorded(db, me, gameId)) return;
        try { await updateStats(db, 'v2', patch); }
        catch (error) {
            // 對方已補寫時，自己的 last 也會一起變更。
            if (!denied(error) || !await recorded(db, me, gameId)) throw error;
        }
    };
    const job = save().finally(() => writes.delete(gameId));
    writes.set(gameId, job);
    return job;
}

// 收到終局時雙方都能回房，不能假設送出最後一步的人已經完成計分。
export async function confirmBoardResult(db: Database, room: Room, me: string, missed: () => void) {
    const id = room.activeGameId;
    const board = boardModuleFor(room.gameType);
    if (!id || !board?.recordsStats || !room.players.some(p => p.id === me)) return;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            // 同一頁正在寫入的 last 可能只是 SDK 的本機快照。
            await pending.get(db)?.get(id);
            if (await recorded(db, me, id)) return;
            const snap = await get(ref(db, 'v2/games/' + id));
            if (!snap.exists()) return;
            await recordBoardResult(db, id, me, board.normalize(snap.val()));
            return;
        } catch {
            // 第一次未能核對時，重讀當局和自己的 last，再試一次。
        }
    }
    // 同桌的人先換局或回房時，舊局的讀取也會被拒絕。
    const current = await get(ref(db, 'v2/rooms/' + room.id + '/match/gameId')).catch(() => null);
    if (current && current.val() !== id.split('/')[1]) return;
    missed();
}

export async function commitBoardAction<S extends AnyBoardState>(
    db: Database, me: string, gameId: string, roomId: string | undefined,
    normalize: (raw: unknown) => S, action: (s: S) => S | null,
): Promise<S | null> {
    let previous: S['status'] | undefined;
    try {
        const result = await transactGame(db, gameId, current => {
            if (!current) return current;
            const before = normalize(current);
            previous = before.status;
            const next = action(before);
            if (next) return toFirebaseValue(next);
        }, { applyLocally: false });
        if (!result.committed || !result.snapshot.exists()) return null;
        const after = normalize(result.snapshot.val());
        if (previous !== after.status) {
            if (after.status === 'ended') {
                // 交易已提交。未記成時由在座玩家補記，離房與換盤前也會再次確認。
                await recordBoardResult(db, gameId, me, after).catch(() => {});
            }
            if (roomId) await setMatchStatus(db, roomId, gameId, after.status);
        }
        return after;
    } catch (error) {
        if (!denied(error)) console.error('棋局動作寫入失敗', error);
        return null;
    }
}
