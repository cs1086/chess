import { Eye, RotateCcw, DoorOpen } from 'lucide-react';
import { useModalKeys } from '../../../components/Mahjong/useModalKeys';

export type ResultTone = 'win' | 'lose' | 'draw' | 'neutral';

interface ResultDialogProps {
    title: string;
    tone: ResultTone;
    detail: string;
    /** 連續對局的比分，例如「比分 2 : 1」 */
    seriesText?: string;
    /** 下面多放一點資訊（例如圍棋的數子結果） */
    extra?: React.ReactNode;
    seated: boolean;
    /** 對手還在（電腦一律在）：才能再來一盤 */
    opponentHere: boolean;
    iWantRematch: boolean;
    opponentWantsRematch: boolean;
    busy: boolean;
    onRematch: () => void;
    onBackToRoom: () => void;
    onHide: () => void;
}

const TONE_COLOR: Record<ResultTone, string> = { win: '#ffd54a', lose: '#c9d4df', draw: '#bfe3ff', neutral: '#ffe7a8' };

/** 一盤結束：勝負、原因、比分；再來一盤（雙方都按才開）、回到房間、先看棋盤 */
export function ResultDialog(props: ResultDialogProps) {
    const { title, tone, detail, seriesText, extra, seated, opponentHere, iWantRematch, opponentWantsRematch, busy } = props;
    const dialogRef = useModalKeys(props.onHide);
    return (
        <div data-zone="result" className="bg-dialog-layer mj-fade-in" onClick={props.onHide}>
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} className={`mj-panel mj-pop bg-result rounded-3xl px-8 pt-7 pb-6 w-[520px] text-center tone-${tone}`} onClick={e => e.stopPropagation()}>
                <div className="bg-result-title" style={{ color: TONE_COLOR[tone] }}>{title}</div>
                <div className="text-[17px] font-bold text-[#f1e4c4] mt-2">{detail}</div>
                {seriesText && <div className="text-[14px] font-bold text-[#cdbb95] mt-2">{seriesText}</div>}
                {extra && <div className="mt-3">{extra}</div>}
                {seated && opponentWantsRematch && !iWantRematch && <div className="text-[14px] font-bold text-[#8ee6a2] mt-3">對手想再來一盤</div>}
                {seated && !opponentHere && <div className="text-[14px] font-bold text-[#ffb3a6] mt-3">對手已離開</div>}
                <div className="bg-dialog-actions flex gap-2.5 justify-center mt-5">
                    {seated && (
                        <button
                            className="mj-btn mj-btn-hu h-12 px-6 text-[17px] gap-1.5 whitespace-nowrap shrink-0"
                            disabled={busy || iWantRematch || !opponentHere}
                            onClick={props.onRematch}
                        >
                            <RotateCcw size={18} />
                            {iWantRematch ? '等對手…' : '再來一盤'}
                        </button>
                    )}
                    <button className="mj-btn mj-btn-pass h-12 px-5 text-[16px] gap-1.5 whitespace-nowrap shrink-0" onClick={props.onBackToRoom}>
                        <DoorOpen size={18} />{seated ? '回到房間' : '離開'}
                    </button>
                    <button className="mj-btn mj-btn-pong h-12 px-5 text-[16px] gap-1.5 whitespace-nowrap shrink-0" onClick={props.onHide} autoFocus>
                        <Eye size={18} />看棋盤
                    </button>
                </div>
            </div>
        </div>
    );
}
