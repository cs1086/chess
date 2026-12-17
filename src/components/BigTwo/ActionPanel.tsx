import React, { useEffect, useRef, useState } from 'react';
import { Lightbulb, RotateCcw } from 'lucide-react';
import { playCardSound } from '../../utils/bigTwoSound';
import type { SeatTimer } from './tableLayout';

export type StatusTone = 'ok' | 'bad' | 'info' | 'warn';

interface ActionPanelProps {
    myTurn: boolean;
    statusText: string;
    /** 額外提醒（例如下家只剩一張），顯示在說明下面一行 */
    note?: string;
    tone: StatusTone;
    canPlay: boolean;
    canPass: boolean;
    canHint: boolean;
    hasSelection: boolean;
    timer: SeatTimer | null;
    onPlay: () => void;
    onPass: () => void;
    onHint: () => void;
    onClear: () => void;
}

const TONE_COLOR: Record<StatusTone, string> = {
    ok: '#8ff0a4',
    bad: '#ff9e8f',
    info: '#e9dcc0',
    warn: '#ffd54a',
};

function TimerBar({ timer }: { timer: SeatTimer }) {
    const [delay] = useState(() => timer.startedAt - Date.now());
    return (
        <div className="absolute left-4 right-4 bottom-1.5 h-[4px] rounded-full bg-black/40 overflow-hidden">
            <div className="h-full bg-gradient-to-r from-[#ffd54a] to-[#ff8a3d] origin-left" style={{ animation: `mj-bar ${timer.limitMs}ms linear ${delay}ms forwards` }} />
        </div>
    );
}

function useSecondsLeft(timer: SeatTimer | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!timer) return;
        const id = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(id);
    }, [timer]);
    if (!timer) return null;
    return Math.max(0, Math.min(Math.ceil(timer.limitMs / 1000), Math.ceil((timer.startedAt + timer.limitMs - now) / 1000)));
}

/** 我的出牌區：選牌的說明、提示、重選、過、出牌，加上倒數 */
export const ActionPanel = React.memo(function ActionPanel({ myTurn, statusText, note, tone, canPlay, canPass, canHint, hasSelection, timer, onPlay, onPass, onHint, onClear }: ActionPanelProps) {
    const seconds = useSecondsLeft(timer);
    // 最後 5 秒滴答提醒
    const prev = useRef(seconds);
    useEffect(() => {
        if (myTurn && seconds !== null && seconds !== prev.current && seconds > 0 && seconds <= 5) playCardSound('tick');
        prev.current = seconds;
    }, [seconds, myTurn]);
    return (
        <div className={`bt-actions mj-panel mj-pop relative rounded-2xl pl-5 pr-3 py-2.5 flex items-center gap-3 ${myTurn ? 'is-turn' : ''}`} style={{ width: 720 }}>
            {myTurn && seconds !== null && (
                <div className={`w-10 h-10 shrink-0 rounded-full grid place-items-center font-black text-[18px] tabular-nums border-2 ${seconds <= 5 ? 'border-[#ff6b5a] text-[#ff8b80]' : 'border-[#e9c46a] text-[#ffe7a8]'}`}>
                    {seconds}
                </div>
            )}
            <div className="flex-1 min-w-0 leading-snug">
                <div className="bt-status text-[15px] font-bold" style={{ color: TONE_COLOR[tone] }}>{statusText}</div>
                {note && <div className="bt-note mt-0.5 text-[12.5px] font-bold text-[#ff9e8f]">{note}</div>}
            </div>
            <button className="mj-btn mj-btn-chi h-10 px-4 text-[15px] gap-1" disabled={!canHint} onClick={onHint} title="提示（H）">
                <Lightbulb size={16} />提示
            </button>
            <button className="mj-icon-btn h-10" disabled={!hasSelection} onClick={onClear} title="重選（Esc）">
                <RotateCcw size={16} />重選
            </button>
            {myTurn && (
                <>
                    <button className="mj-btn mj-btn-pass h-11 px-6 text-[17px]" disabled={!canPass} onClick={onPass} title="過（空白鍵）">過</button>
                    <button className={`mj-btn mj-btn-hu h-12 px-8 text-[19px] ${canPlay ? 'is-big' : ''}`} disabled={!canPlay} onClick={onPlay} title="出牌（Enter）">出牌</button>
                </>
            )}
            {myTurn && timer && <TimerBar key={timer.startedAt} timer={timer} />}
        </div>
    );
});
