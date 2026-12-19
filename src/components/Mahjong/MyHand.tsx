import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { MahjongPlayer } from '../../types';
import { kindIndex, tileName } from '../../utils/mahjongLogic';
import type { WaitInfo } from '../../utils/mahjongEngine';
import { playSound } from '../../utils/mahjongSound';
import { MahjongTile } from './MahjongTile';
import { dealStyle, tileBox } from './tableLayout';
import { Melds } from './TableParts';

const TILE = tileBox('lg');
const STEP = TILE.w + 3;
const DRAWN_GAP = 18;

/** 聽哪些牌、各剩幾張 */
function WaitList({ waits, label, note }: { waits: WaitInfo[]; label: string; note?: string }) {
    const total = waits.reduce((s, w) => s + w.remaining, 0);
    return (
        <div className="mj-panel mj-pop rounded-xl px-3 pt-1.5 pb-2">
            <div className="text-[13px] font-bold text-[#ffe7a8] whitespace-nowrap mb-1">
                {label}
                <span className={`ml-2 text-[11px] font-normal ${total === 0 ? 'text-[#ff8b80]' : 'text-[#cfc3a3]'}`}>{total === 0 ? '都被打光了' : `共剩 ${total} 張`}</span>
                {note && (
                    <span className="ml-2 px-1.5 py-[1px] rounded bg-[#5a3a12] text-[11px] font-bold text-[#ffb35c]" title="過水：放棄胡牌之後，要等自己再摸一張牌，才能胡別人打出的牌（自摸不受影響）">{note}</span>
                )}
            </div>
            {/* 一排最多 7 張，聽很多種時換行，不會壓到牌河 */}
            <div className="grid gap-x-2 gap-y-1 justify-start" style={{ gridTemplateColumns: `repeat(${Math.min(waits.length, 7)}, auto)` }}>
                {waits.map(w => (
                    <div key={w.kind} className="flex flex-col items-center gap-0.5">
                        <MahjongTile tile={{ id: `wait-${w.kind}`, suit: w.suit, value: w.value, index: 0 }} size="sm" dim={w.remaining === 0} />
                        <span className={`text-[11px] font-bold ${w.remaining === 0 ? 'text-[#ff8b80]' : 'text-[#bfe8cf]'}`}>剩{w.remaining}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

interface MyHandProps {
    portrait?: boolean;
    player: MahjongPlayer;
    /** 剛摸進來的牌（放在最右邊、隔開一點） */
    drawnId: string | null;
    canDiscard: boolean;
    /** 打掉每一種牌之後會聽什麼 */
    hints: Map<number, WaitInfo[]>;
    /** 沒輪到我時，現在聽的牌 */
    waits: WaitInfo[];
    winningTileId?: string | null;
    /** 目前回合；換回合時選起來的牌自動放下 */
    turnKey: string;
    /** 滑鼠指著哪一種牌（桌上同一種的牌會亮起來） */
    focusKind: number | null;
    onFocusKind: (kind: number | null) => void;
    onDiscard: (tileId: string) => Promise<unknown>;
    /** 剛發牌：牌一張張落下 */
    dealing?: boolean;
    /** 過水：放棄胡牌後，自己摸牌前不能胡別人的牌 */
    passedHu?: boolean;
}

export const MyHand = React.memo(function MyHand({ portrait, player, drawnId, canDiscard, hints, waits, winningTileId, turnKey, focusKind, onFocusKind, onDiscard, dealing, passedHu }: MyHandProps) {
    // 選牌和「正在打出去」都綁在回合上：換了回合就自動失效
    const [picked, setPicked] = useState<{ id: string; key: string } | null>(null);
    const [leaving, setLeaving] = useState<{ id: string; key: string } | null>(null);
    const inHand = (id: string) => (player.hand || []).some(t => t.id === id);
    const leavingId = leaving && leaving.key === turnKey && inHand(leaving.id) ? leaving.id : null;
    const selectedId = canDiscard && !leavingId && picked && picked.key === turnKey && inHand(picked.id) ? picked.id : null;
    const setSelectedId = useCallback((id: string | null) => setPicked(id ? { id, key: turnKey } : null), [turnKey]);

    const order = useMemo(() => {
        const hand = player.hand || [];
        const drawn = drawnId ? hand.find(t => t.id === drawnId) : undefined;
        const rest = drawn ? hand.filter(t => t !== drawn) : hand;
        return { tiles: drawn ? [...rest, drawn] : rest, hasDrawn: !!drawn };
    }, [player.hand, drawnId]);

    const discard = useCallback((id: string) => {
        if (!canDiscard || leavingId) return;
        const key = turnKey;
        setLeaving({ id, key });
        setPicked(null);
        onDiscard(id).then(result => {
            // 沒寫進去（例如時間到了被代打），牌回到手上
            if (!result) setLeaving(l => (l && l.id === id && l.key === key ? null : l));
        });
    }, [canDiscard, leavingId, onDiscard, turnKey]);

    const clickTile = useCallback((id: string) => {
        if (!canDiscard || leavingId) return;
        if (selectedId === id) {
            discard(id);
        } else {
            setSelectedId(id);
            playSound('select');
        }
    }, [canDiscard, leavingId, selectedId, discard, setSelectedId]);

    // 鍵盤：←→ 選牌，Enter／↑／空白鍵 打出
    useEffect(() => {
        if (!canDiscard) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return;
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
            const ids = order.tiles.map(t => t.id);
            if (ids.length === 0) return;
            const idx = selectedId ? ids.indexOf(selectedId) : -1;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                const next = idx < 0 ? (e.key === 'ArrowLeft' ? ids.length - 1 : 0) : (idx + (e.key === 'ArrowLeft' ? -1 : 1) + ids.length) % ids.length;
                setSelectedId(ids[next]);
                playSound('select');
            } else if ((e.key === 'Enter' || e.key === 'ArrowUp' || e.key === ' ') && selectedId) {
                e.preventDefault();
                discard(selectedId);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [canDiscard, order.tiles, selectedId, discard, setSelectedId]);

    const selectedTile = selectedId ? order.tiles.find(t => t.id === selectedId) : undefined;
    const selectedHints = selectedTile ? hints.get(kindIndex(selectedTile)) : undefined;
    const width = portrait ? 624 : order.tiles.length * STEP + (order.hasDrawn ? DRAWN_GAP : 0);

    return (
        <div className="relative flex items-end gap-6">
            <div className="relative" style={{ width, height: TILE.h + TILE.d + (portrait ? 104 : 0) }}>
                {/* 提示：選了牌之後打出去會聽什麼；或是現在聽什麼（避開左家的牌） */}
                <div data-zone="hint" className="absolute left-[40px] bottom-full mb-7 flex gap-3 items-end" style={{ width: 'max-content' }}>
                    {canDiscard && !leavingId && (!selectedTile || hints.size === 0) && (
                        <div role="status" className="mj-panel rounded-xl px-4 py-2 text-[15px] font-bold text-[#cdf0dd]">
                            {selectedTile ? `再點一次，打出${tileName(selectedTile)}` : '輪到你了，請選一張牌'}
                        </div>
                    )}
                    {canDiscard && selectedTile && selectedHints && (
                        <WaitList waits={selectedHints} label={`打${tileName(selectedTile)}聽`} />
                    )}
                    {canDiscard && selectedTile && !selectedHints && hints.size > 0 && (
                        <div className="mj-panel mj-pop rounded-xl px-3 py-2 text-[13px] text-[#e9dcc0]">打出標著「聽」的牌就能聽牌</div>
                    )}
                    {!canDiscard && waits.length > 0 && <WaitList waits={waits} label="聽牌中" note={passedHu ? '過水・摸牌前不能胡' : undefined} />}
                </div>
                {order.tiles.map((t, i) => {
                    const x = (portrait ? (i % 10) * 61 : i * STEP) + (order.hasDrawn && i === order.tiles.length - 1 ? DRAWN_GAP : 0);
                    const marker = canDiscard && hints.has(kindIndex(t)) ? '聽' : null;
                    const deal = dealing ? dealStyle(i) : null;
                    return (
                        <div key={t.id} className="absolute left-0 bottom-0" style={{ transform: `translate(${x}px, ${portrait && i < 10 ? -104 : 0}px)`, transition: 'transform .2s cubic-bezier(.2,.8,.2,1)' }}>
                            <div className={deal?.className} style={deal?.style}>
                                <MahjongTile
                                    tile={t}
                                    size="lg"
                                    interactive={canDiscard && !leavingId}
                                    selected={selectedId === t.id}
                                    leaving={leavingId === t.id}
                                    drawn={order.hasDrawn && t.id === drawnId}
                                    marker={marker}
                                    highlight={winningTileId === t.id ? 'gold' : null}
                                    onClick={() => clickTile(t.id)}
                                    onDoubleClick={() => discard(t.id)}
                                    onMouseEnter={() => onFocusKind(kindIndex(t))}
                                    onMouseLeave={() => onFocusKind(null)}
                                />
                            </div>
                        </div>
                    );
                })}
            </div>
            <div className={portrait ? "absolute right-0 bottom-[10px]" : "pb-[2px]"}>
                <Melds melds={player.melds || []} pos="bottom" size={portrait ? "sm" : "md"} isOwner focusKind={focusKind} />
            </div>
        </div>
    );
});
