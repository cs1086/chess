import type { BoardModule } from '../common/module';
import { resign } from '../common/envelope';
import { PASS } from './rules';
import { scoringRound } from './position';
import { deadKey } from './scoring';
import { botScoringChoice } from './estimate';
import { estimateDeadAsync, thinkGoAsync } from './aiClient';
import {
    agreeGo, arrangeGoSeats, canUndoGo, colorOfSeat, createGo, goClockPaused, goDeadline, goTimeout, nextGoSeats, normalizeGo, passGo,
    playGo, positionOf, resumeGo, scoreAsIs, undoGo, vsBot, type GoState,
} from './game';

/** 數子階段電腦先等一下再表態：玩家可能還在一顆一顆點死子 */
const BOT_SCORE_WAIT_MS = 2200;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export const goModule: BoardModule<GoState> = {
    kind: 'go',
    create: createGo,
    normalize: normalizeGo,
    undo: undoGo,
    allowUndo: true,
    undoEnabled: s => vsBot(s) || s.options.undo === 'on',
    canUndo: canUndoGo,
    noDraw: true,
    recordsStats: true,
    clockPaused: goClockPaused,
    deadline: goDeadline,
    onTimeout: goTimeout,
    arrangeSeats: (pair, options, hostId) => arrangeGoSeats(pair, options, hostId),
    nextSeats: nextGoSeats,
    async botMove(s, side) {
        if (s.status !== 'playing') return null;
        if (s.pos.phase === 'scoring') {
            // 數子階段（輪到電腦表態）：系統建議寫入以後，照自己的判斷同意、繼續對局或依現況計分
            if (!s.pos.estimated) return null;
            const key = deadKey(s.pos.dead);
            if (s.pos.agree[side] === key) return null;
            await sleep(BOT_SCORE_WAIT_MS);
            const pos = positionOf(s);
            if (!pos) return null;
            const estimate = await estimateDeadAsync(pos.board, s.pos.size);
            if (!estimate) return null;
            const choice = botScoringChoice({
                board: pos.board,
                size: s.pos.size,
                dead: s.pos.dead,
                k: scoringRound(pos),
                komi: s.pos.komi,
                color: colorOfSeat(s.pos, side),
                estimate,
            });
            const same = (st: GoState) => st.status === 'playing' && st.pos.phase === 'scoring' && deadKey(st.pos.dead) === key;
            if (choice === 'agree') return (st, now) => (same(st) ? agreeGo(st, side, now) : null);
            if (choice === 'resume') return (st, now) => (same(st) ? resumeGo(st, side, now) : null);
            return (st, now) => (same(st) ? scoreAsIs(st, side, now) : null);
        }
        if (s.turn !== side) return null;
        const streak = s.pos.lowStreak[side] ?? 0;
        const r = await thinkGoAsync({
            size: s.pos.size,
            handicap: s.pos.handicap,
            moves: s.history.map(m => m.p),
            resumes: s.pos.resumes,
            komi: s.pos.komi,
            level: s.botLevel,
            lowStreak: streak,
        });
        if (!r) return null;
        const ply = s.ply;
        if (r.resign) return (st, now) => (st.ply === ply ? resign(st, side, now) : null);
        const next = r.winrate < 0.03 ? streak + 1 : 0;
        return (st, now) => (r.move === PASS ? passGo(st, side, now, next) : playGo(st, side, r.move, now, next));
    },
    // 圍棋貼半目，一定分出勝負：沒有求和
    botAcceptsDraw: () => false,
};
