import { Suspense, lazy } from 'react';
import type { Room } from '../types';
import type { AnyBoardState } from './common/types';
import type { XqState } from './xiangqi/game';
import type { DcState } from './darkchess/game';
import type { GmState } from './gomoku/game';
import type { ChessState } from './chess/game';
import type { ArmyState } from './army/game';
import type { GoState } from './go/game';

// 各棋類的畫面分開打包，進到那個遊戲才下載
const XiangqiGame = lazy(() => import('./xiangqi/ui/XiangqiGame').then(m => ({ default: m.XiangqiGame })));
const DarkChessGame = lazy(() => import('./darkchess/ui/DarkChessGame').then(m => ({ default: m.DarkChessGame })));
const GomokuGame = lazy(() => import('./gomoku/ui/GomokuGame').then(m => ({ default: m.GomokuGame })));
const ChessGame = lazy(() => import('./chess/ui/ChessGame').then(m => ({ default: m.ChessGame })));
const ArmyGame = lazy(() => import('./army/ui/ArmyGame').then(m => ({ default: m.ArmyGame })));
const GoGame = lazy(() => import('./go/ui/GoGame').then(m => ({ default: m.GoGame })));

export interface BoardGameViewProps {
    state: AnyBoardState;
    gameId: string;
    room: Room;
    userId: string;
    connected: boolean;
    awayMs: Record<string, number>;
    serverOffset: number;
    onLeave: () => void;
    onRestart: () => void;
    onBackToRoom: () => void;
}

function Loading() {
    return (
        <div role="status" className="fixed inset-0 grid place-items-center bg-[#071815] text-[#e9dcc0] text-[16px] font-bold tracking-wider">
            <div className="flex items-center gap-3">
                <span className="size-5 rounded-full border-2 border-[#68c7af]/30 border-t-[#68c7af] motion-safe:animate-spin" />
                載入棋盤中…
            </div>
        </div>
    );
}

/** 依棋局種類顯示對應的遊戲畫面 */
export function BoardGameView(props: BoardGameViewProps) {
    let view: React.ReactNode = null;
    switch (props.state.kind) {
        case 'xiangqi':
            view = <XiangqiGame {...props} state={props.state as unknown as XqState} />;
            break;
        case 'darkchess':
            view = <DarkChessGame {...props} state={props.state as unknown as DcState} />;
            break;
        case 'gomoku':
            view = <GomokuGame {...props} state={props.state as unknown as GmState} />;
            break;
        case 'chess':
            view = <ChessGame {...props} state={props.state as unknown as ChessState} />;
            break;
        case 'army':
            view = <ArmyGame {...props} state={props.state as unknown as ArmyState} />;
            break;
        case 'go':
            view = <GoGame {...props} state={props.state as unknown as GoState} />;
            break;
    }
    return <Suspense fallback={<Loading />}>{view}</Suspense>;
}
