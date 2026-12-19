/*
 * 新的雙人棋類遊戲：大廳的遊戲代號 ↔ 牌局種類 ↔ 規則模組。
 * 純資料與純函式（不含畫面），useFirebase 和 Node 測試都從這裡拿。
 */
import type { GameType } from '../types';
import type { BoardModule } from './common/module';
import type { AnyBoardState, BoardKind } from './common/types';
import { xiangqiModule } from './xiangqi/module';
import { darkChessModule } from './darkchess/module';
import { gomokuModule } from './gomoku/module';
import { chessModule } from './chess/module';
import { armyModule } from './army/module';
import { goModule } from './go/module';

const MODULES: Partial<Record<BoardKind, BoardModule<AnyBoardState>>> = {
    xiangqi: xiangqiModule as unknown as BoardModule<AnyBoardState>,
    darkchess: darkChessModule as unknown as BoardModule<AnyBoardState>,
    gomoku: gomokuModule as unknown as BoardModule<AnyBoardState>,
    chess: chessModule as unknown as BoardModule<AnyBoardState>,
    army: armyModule as unknown as BoardModule<AnyBoardState>,
    go: goModule as unknown as BoardModule<AnyBoardState>,
};

/** 大廳的遊戲代號 → 牌局種類（中國軍棋的代號是 chinese_checkers_2，實際是象棋） */
export const BOARD_KIND_OF: Partial<Record<GameType, BoardKind>> = {
    chinese_checkers_2: 'xiangqi',
    chinese_dark_chess: 'darkchess',
    gomoku: 'gomoku',
    chess: 'chess',
    army_chess: 'army',
    go: 'go',
};

export function boardModuleFor(gameType: GameType): BoardModule<AnyBoardState> | null {
    const kind = BOARD_KIND_OF[gameType];
    return kind ? MODULES[kind] ?? null : null;
}

export function boardModuleOfKind(kind: unknown): BoardModule<AnyBoardState> | null {
    return typeof kind === 'string' ? MODULES[kind as BoardKind] ?? null : null;
}

export const isBoardGame = (gameType: GameType) => boardModuleFor(gameType) !== null;
