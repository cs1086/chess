import type { BoardModule } from '../common/module';
import { botAcceptsDraw } from './brain';
import { thinkArmy } from './aiClient';
import { viewFor } from './view';
import { armyDeadline, armyTimeout, createArmy, gameOf, normalizeArmy, playArmy, type ArmyState } from './game';

export const armyModule: BoardModule<ArmyState> = {
    kind: 'army',
    create: (seats, options, now, series) => createArmy(seats, options, now, series),
    normalize: normalizeArmy,
    // 暗棋模式碰過的子已經知道結果，退回去就能重來：陸軍棋不能悔棋
    undo: () => null,
    allowUndo: false,
    recordsStats: true,
    deadline: armyDeadline,
    onTimeout: armyTimeout,
    async botMove(s, side) {
        // 佈陣中電腦早就佈好了，等對方
        if (s.status !== 'playing' || s.pos.phase !== 'play') return null;
        const move = await thinkArmy({ view: viewFor(gameOf(s), side), level: s.botLevel, seed: s.startedAt });
        if (!move) return null;
        return (st, now) => playArmy(st, side, move.from, move.to, now);
    },
    botAcceptsDraw(s, side) {
        if (s.pos.phase !== 'play') return false;
        return botAcceptsDraw(viewFor(gameOf(s), side), s.startedAt);
    },
};
