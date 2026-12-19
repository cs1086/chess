import { Flag, Handshake, Undo2, UserX } from 'lucide-react';
import type { Offer } from '../types';
import { ABANDON_MS } from '../envelope';
import { formatAway } from './format';

interface GameActionsProps {
    mySide: number;
    offer: Offer | null;
    allowUndo: boolean;
    canUndo: boolean;
    undoWait: number;
    canDraw: boolean;
    /** 這個遊戲有求和（圍棋沒有） */
    allowDraw?: boolean;
    /** 求和不能按時的原因（滑鼠移上去看得到） */
    drawHint?: string;
    /** 自己的提議可以收回（象棋的提和不能收回） */
    canCancel?: boolean;
    busy: boolean;
    /** 對手是真人而且離線中：離線多久 */
    opponentAwayMs: number;
    onUndo: () => void;
    onDraw: () => void;
    onResign: () => void;
    onCancelOffer: () => void;
    onAccept: () => void;
    onDecline: () => void;
    onClaim: () => void;
    /** 各遊戲額外的按鈕（例如圍棋的「虛手」） */
    extra?: React.ReactNode;
}

const OFFER_TEXT = { draw: '和棋', undo: '悔棋' };

/** 右下角：悔棋、求和、認輸；對方的提議；對手斷線太久時判他離線負 */
export function GameActions(props: GameActionsProps) {
    const { mySide, offer, allowUndo, canUndo, canDraw, busy, opponentAwayMs, extra } = props;
    const mine = !!offer && offer.by === mySide;
    const theirs = !!offer && offer.by !== mySide;
    return (
        <div data-zone="actions" className="flex flex-col gap-2">
            {opponentAwayMs > 0 && (
                <div className="mj-panel rounded-xl px-3 py-2.5 mj-fade-in">
                    <div className="text-[14px] font-bold text-[#ffb3a6] flex items-center gap-1.5">
                        <UserX size={16} />對手離線 {formatAway(opponentAwayMs)}
                    </div>
                    {opponentAwayMs >= ABANDON_MS ? (
                        <button className="mj-btn mj-btn-hu h-9 w-full mt-2 text-[14px]" disabled={busy} onClick={props.onClaim}>判對手離線負</button>
                    ) : (
                        <div className="text-[12.5px] text-[#d8c49a] mt-1">離線滿 {Math.round(ABANDON_MS / 1000)} 秒後，可以判對手離線負</div>
                    )}
                </div>
            )}
            {theirs && offer && (
                <div className="mj-panel bg-offer rounded-xl px-3 py-2.5 mj-pop">
                    <div className="text-[15px] font-black text-[#ffe7a8]">對方{offer.type === 'draw' ? '提議和棋' : '請求悔棋'}</div>
                    <div className="flex gap-2 mt-2">
                        <button className="mj-btn mj-btn-chi h-9 flex-1 text-[14px]" disabled={busy} onClick={props.onAccept}>{offer.type === 'draw' ? '接受' : '同意'}</button>
                        <button className="mj-btn mj-btn-pass h-9 flex-1 text-[14px]" disabled={busy} onClick={props.onDecline}>拒絕</button>
                    </div>
                </div>
            )}
            {mine && offer && (
                <div className="mj-panel rounded-xl px-3 py-2.5 flex items-center gap-2 mj-fade-in">
                    <span className="flex-1 text-[14px] font-bold text-[#ffe08a]">已提出{OFFER_TEXT[offer.type]}，等對方回應<span className="bg-dots" /></span>
                    {props.canCancel !== false && (
                        <button className="mj-icon-btn h-8 px-3 text-[13px]" disabled={busy} onClick={props.onCancelOffer}>收回</button>
                    )}
                </div>
            )}
            <div className="bg-action-row">
                {extra}
                {allowUndo && (
                    <button className="bg-action-btn" disabled={busy || !canUndo || !!offer} onClick={props.onUndo} title={props.undoWait ? `對方剛拒絕悔棋，再走 ${props.undoWait} 手才能再提` : '請對方同意退回上一步'}>
                        <Undo2 size={18} />悔棋
                    </button>
                )}
                {props.allowDraw !== false && (
                    <button className="bg-action-btn" disabled={busy || !canDraw || !!offer} onClick={props.onDraw} title={!canDraw && props.drawHint ? props.drawHint : '提議和棋'}>
                        <Handshake size={18} />求和
                    </button>
                )}
                <button className="bg-action-btn is-danger" disabled={busy} onClick={props.onResign} title="認輸">
                    <Flag size={18} />認輸
                </button>
            </div>
        </div>
    );
}
