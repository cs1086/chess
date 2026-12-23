import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { BookOpen, DoorOpen, Eye, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import { unlockAudio } from '../../../utils/gameAudio';
import { CatBadge } from '../../../components/Common/CatBadge';
import type { CatPeek } from '../../../components/Common/catPeek';
import type { BoardKind } from '../types';

interface BoardTableProps {
    title: string;
    kind: BoardKind;
    round: number;
    watching: boolean;
    spectators: number;
    top: ReactNode;
    bottom: ReactNode;
    status: ReactNode;
    side: ReactNode;
    actions: ReactNode;
    board: ReactNode;
    overlays?: ReactNode;
    modalOpen: boolean;
    extraControls?: ReactNode;
    muted: boolean;
    voice: boolean;
    onToggleMute: () => void;
    onToggleVoice: () => void;
    onExit: () => void;
    onRules: () => void;
    /** 貓哥作弊：暗棋、陸軍棋是透視，其他棋是電腦提示 */
    peek?: CatPeek;
    catMode?: 'peek' | 'hint';
}

/** 保留棋盤原本的 600 × 720 座標系。只縮放棋盤，操作區和對話框保留可閱讀的字級。 */
function Playfield({ children, square }: { children: ReactNode; square: boolean }) {
    const frame = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = frame.current;
        if (!el) return;
        const resize = () => {
            const scale = Math.min(el.clientWidth / 600, el.clientHeight / (square ? 600 : 720));
            el.style.setProperty('--board-scale', String(scale));
        };
        resize();
        const observer = new ResizeObserver(resize);
        observer.observe(el);
        return () => observer.disconnect();
    }, [square]);

    return (
        <div ref={frame} className="bg-playfield">
            <div data-zone="board-area" className="bg-canvas">{children}</div>
        </div>
    );
}

export function BoardTable(props: BoardTableProps) {
    const square = props.kind === 'chess' || props.kind === 'gomoku' || props.kind === 'go';
    return (
        <div className="mj-root bg-root" data-board={props.kind} onPointerDown={unlockAudio}>
            <div className="bg-stage" inert={props.modalOpen}>
                <header className="bg-toolbar">
                    <div data-zone="controls-left" className="bg-tools">
                        <button className="mj-icon-btn" onClick={props.onExit} title="離開" aria-label="離開">
                            <DoorOpen size={18} /><span>離開</span>
                        </button>
                        <button className="mj-icon-btn" onClick={props.onRules} title="規則與操作" aria-label="規則">
                            <BookOpen size={18} /><span>規則</span>
                        </button>
                    </div>
                    <div className="bg-table-name">
                        <CatBadge peek={props.peek} mode={props.catMode} />
                        <h1>{props.title}</h1>
                        <span>第 {props.round} 盤</span>
                        {(props.watching || props.spectators > 0) && (
                            <span className="bg-audience"><Eye size={15} />{props.watching ? '觀戰中' : props.spectators + ' 人觀戰'}</span>
                        )}
                    </div>
                    <div data-zone="controls-right" className="bg-tools">
                        <button className="mj-icon-btn" aria-pressed={!props.muted} onClick={props.onToggleMute} title={props.muted ? '開啟音效' : '關閉音效'} aria-label="音效">
                            {props.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}<span>音效</span>
                        </button>
                        <button className="mj-icon-btn" aria-pressed={props.voice && !props.muted} onClick={props.onToggleVoice} title={props.voice && !props.muted ? '關閉語音報棋' : '開啟語音報棋'} aria-label="語音">
                            {props.voice && !props.muted ? <Mic size={18} /> : <MicOff size={18} />}<span>語音</span>
                        </button>
                    </div>
                </header>

                <main className={`bg-match ${square ? 'is-square' : ''}`}>
                    <div className="bg-players">
                        {props.top}
                        <div data-zone="status">{props.status}</div>
                        {props.bottom}
                    </div>
                    <Playfield square={square}>{props.board}</Playfield>
                    <div className="bg-details">
                        {props.extraControls && <div className="bg-board-tools">{props.extraControls}</div>}
                        <div className="bg-history">{props.side}</div>
                        {props.actions}
                    </div>
                </main>
            </div>
            {props.overlays}
        </div>
    );
}
