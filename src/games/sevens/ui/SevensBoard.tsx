import React from 'react';
import { SUIT_NAME, SUIT_SYMBOL, rankLabel, type SevensRowView } from '..';
import { SevensCard } from './SevensCard';
import { BOARD, PLAY_FROM, SV_CARD_SIZES, type SeatPos } from './layout';

interface SevensBoardProps {
    rows: SevensRowView[];
    /** 最後打出的那張（發光） */
    lastId: string | null;
    /** 剛打出、要播飛進來動畫的那張，和它從哪個方向來 */
    flyId: string | null;
    flyFrom: SeatPos | null;
    /** 輪到我時，我手上可以接的牌 id（對應的空格會發亮、可以直接點） */
    targets: Set<string>;
    /** 手上選起來的那張：對應的空格特別標出來 */
    focusId: string | null;
    onPick: (cardId: string) => void;
    /** 斬龍模式 */
    chop: boolean;
}

const [CW, CH] = SV_CARD_SIZES.board;

/** 牌桌：由上而下 ♠、♥、♦、♣，每列 A～K 13 格；桌上的牌翻開，接得上的空格標出來 */
export const SevensBoard = React.memo(function SevensBoard({ rows, lastId, flyId, flyFrom, targets, focusId, onPick, chop }: SevensBoardProps) {
    const [fx, fy] = flyFrom ? PLAY_FROM[flyFrom] : [0, 0];
    return (
        <div data-zone="board" className="sv-board absolute" style={{ left: BOARD.left, top: BOARD.top }}>
            {rows.map(row => {
                const red = row.suit === 'hearts' || row.suit === 'diamonds';
                return (
                    <div key={row.suit} className={`sv-row ${row.opened ? 'is-open' : ''} ${row.closed ? 'is-closed' : ''}`} data-suit={row.suit} style={{ marginBottom: BOARD.rowGap }}>
                        <div className={`sv-row-label ${red ? 'is-red' : ''}`} style={{ width: BOARD.labelW, marginRight: BOARD.labelGap }} title={SUIT_NAME[row.suit]}>
                            {SUIT_SYMBOL[row.suit]}
                        </div>
                        {row.cells.map(cell => {
                            const id = cell.card.id;
                            if (cell.state === 'table') {
                                const fly = id === flyId;
                                return (
                                    <div key={id} className="sv-cell" style={{ width: CW, height: CH, marginRight: BOARD.cellGap }} data-cell={id} data-state="table">
                                        <SevensCard
                                            card={cell.card}
                                            size="board"
                                            className={`${id === lastId ? 'sv-last' : ''} ${fly ? 'bt-play-in' : ''}`}
                                            style={fly ? ({ '--from-x': `${fx}px`, '--from-y': `${fy}px` } as React.CSSProperties) : undefined}
                                        />
                                    </div>
                                );
                            }
                            const target = targets.has(id);
                            const focus = id === focusId;
                            const classes = ['sv-slot', cell.open ? 'is-open' : '', target ? 'is-target' : '', focus ? 'is-focus' : '', red ? 'is-red' : ''].filter(Boolean).join(' ');
                            return (
                                <div key={id} className="sv-cell" style={{ width: CW, height: CH, marginRight: BOARD.cellGap }} data-cell={id} data-state={cell.open ? 'open' : 'empty'}>
                                    {target ? (
                                        <button type="button" className={classes} onClick={() => onPick(id)} title={`出 ${SUIT_SYMBOL[row.suit]}${rankLabel(cell.rank)}`}>
                                            <span>{rankLabel(cell.rank)}</span>
                                        </button>
                                    ) : (
                                        <div className={classes}><span>{rankLabel(cell.rank)}</span></div>
                                    )}
                                </div>
                            );
                        })}
                        {chop && row.closed && <div className="sv-chop-stamp">斬</div>}
                    </div>
                );
            })}
        </div>
    );
});
