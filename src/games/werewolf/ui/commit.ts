import { serverTimestamp } from 'firebase/database';
import { transactGame, postGameChat } from '../../../firebase/gameSync';
import { db } from '../../../firebase/config';
import { setMatchStatus } from '../../../firebase/setMatchStatus';
import { toFirebaseValue } from '../../../utils/firebaseValue';
import { nextTurnStamp } from '../../../utils/tableClock';
import { isMatchOver, turnInfo } from '../engine';
import { normalizeWerewolfState } from '../normalize';
import type { WwChannel, WwState } from '../types';

/*
 * 寫入狼人殺牌局。大廳（useFirebase）開局、離開也會用到，所以只依賴 engine 和 normalize，
 * 電腦玩家（bot.ts）和畫面文字（view.ts）留在牌桌的程式包裡，進入狼人殺時才下載。
 */

export const CHAT_MAX = 200;

/**
 * 用 transaction 套用一個動作：一律套在資料庫裡最新的牌局上（games/{id}/state），
 * 已經不合法（連點兩下、別人先動了）就放棄。回傳寫入後的牌局；沒有寫入時回傳 null。
 */
export async function commitWerewolfAction(
    gameId: string,
    roomId: string | undefined,
    action: (state: WwState) => WwState | null,
): Promise<WwState | null> {
    const run: { before?: WwState; after?: WwState } = {};
    try {
        const result = await transactGame(db, gameId + '/state', (current: unknown) => {
            run.before = undefined;
            run.after = undefined;
            if (!current) return current; // 本機還沒有資料：SDK 會拿伺服器上的值重試
            run.before = normalizeWerewolfState(current);
            run.after = action(run.before) ?? undefined;
            if (!run.after) return;
            const turnStartedAt = nextTurnStamp(run.before.turnStartedAt, turnInfo(run.before).key, turnInfo(run.after).key, serverTimestamp);
            return toFirebaseValue({ ...run.after, rev: run.before.rev + 1, turnStartedAt });
        });
        const { before, after } = run;
        if (!result.committed || !before || !after) return null;
        if (roomId && isMatchOver(before) !== isMatchOver(after)) {
            await setMatchStatus(db, roomId, gameId, isMatchOver(after) ? 'ended' : 'playing');
        }
        return after;
    } catch (err) {
        console.error('狼人殺動作寫入失敗', err);
        return null;
    }
}

/** 送出一則聊天（存在 games/{id}/chat，不改寫牌局） */
export async function sendWerewolfChat(gameId: string, state: WwState, from: string, channel: WwChannel, text: string) {
    const content = text.trim().slice(0, CHAT_MAX);
    if (!content) return;
    await postGameChat(db, gameId, {
        from, channel, text: content, after: state.logSeq, at: serverTimestamp(), day: state.day,
    });
}
