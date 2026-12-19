import React, { useEffect, useState } from 'react';
import type { MahjongClaimKind, MahjongTile as Tile } from '../../types';
import type { SelfKongOption } from '../../utils/mahjongEngine';
import { sortHand, tileName } from '../../utils/mahjongLogic';
import { MahjongTile } from './MahjongTile';
import type { SeatTimer } from './tableLayout';

/*
 * 手牌右上方的「動作區」：吃碰槓胡的按鈕、自己摸牌後的暗槓／加槓。
 * 位置固定在右家手牌下面、我的手牌上面，不會蓋到任何一家的牌。
 */

interface ActionBarProps {
    kind: MahjongClaimKind;
    tile: Tile;
    fromName: string;
    canHu: boolean;
    canKong: boolean;
    canPong: boolean;
    chiOptions: Tile[][];
    timer: SeatTimer | null;
    onHu: () => Promise<unknown>;
    onKong: () => Promise<unknown>;
    onPong: () => Promise<unknown>;
    onChi: (optionIndex: number) => Promise<unknown>;
    onSkip: () => Promise<unknown>;
}

/** 倒數條（CSS 動畫）；每個回合重新掛載一次 */
function TimerBar({ timer }: { timer: SeatTimer }) {
    const [delay] = useState(() => timer.startedAt - Date.now());
    return (
        <div className="absolute left-3 right-3 bottom-1.5 h-[4px] rounded-full bg-black/40 overflow-hidden">
            <div
                className="h-full bg-gradient-to-r from-[#ffd54a] to-[#ff8a3d] origin-left"
                style={{ animation: `mj-bar ${timer.limitMs}ms linear ${delay}ms forwards` }}
            />
        </div>
    );
}

const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;

/** 輪到我決定要不要吃、碰、槓、胡（或自摸、搶槓）。每次換一張牌，上層會重新掛載它 */
export const ActionBar = React.memo(function ActionBar({ kind, tile, fromName, canHu, canKong, canPong, chiOptions, timer, onHu, onKong, onPong, onChi, onSkip }: ActionBarProps) {
    const [choosingChi, setChoosingChi] = useState(false);
    const [busy, setBusy] = useState(false);
    const canChi = chiOptions.length > 0;

    const run = (fn: () => Promise<unknown>) => () => {
        if (busy) return;
        setBusy(true);
        fn().finally(() => setBusy(false));
    };
    const chi = () => {
        if (chiOptions.length === 1) run(() => onChi(0))();
        else setChoosingChi(true);
    };

    // 快捷鍵：H 胡、G 槓、P 碰、C 吃、空白鍵過；選吃法時 1～3 選、Esc 回上一步
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
            if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return;
            const k = e.key.toLowerCase();
            if (choosingChi) {
                if (/^[1-3]$/.test(k) && chiOptions[Number(k) - 1]) run(() => onChi(Number(k) - 1))();
                else if (k === 'escape') setChoosingChi(false);
                else if (k === ' ') { e.preventDefault(); run(onSkip)(); }
                return;
            }
            if (k === 'h' && canHu) run(onHu)();
            else if (k === 'g' && canKong) run(onKong)();
            else if (k === 'p' && canPong) run(onPong)();
            else if (k === 'c' && canChi) chi();
            else if (k === ' ' || k === 'escape') { e.preventDefault(); run(onSkip)(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    const huLabel = kind === 'self' ? '自摸' : kind === 'robKong' ? '搶槓' : '胡';
    const source = kind === 'self' ? '摸到' : kind === 'robKong' ? `${fromName} 加槓` : `${fromName} 打出`;

    return (
        <div className="mj-panel mj-slide-up rounded-2xl pl-3 pr-4 pt-2.5 pb-4 relative flex items-center gap-3">
            {choosingChi ? (
                <>
                    <div className="text-[13px] font-bold text-[#ffe7a8] leading-tight whitespace-nowrap">吃哪<br />一組？</div>
                    <div className="flex items-center gap-2">
                        {chiOptions.map((opt, i) => {
                            const tiles = sortHand([...opt, tile]);
                            return (
                                <button
                                    key={i}
                                    className="mj-chi-option flex gap-[1px] p-1.5 rounded-xl"
                                    onClick={run(() => onChi(i))}
                                    title={`吃這一組（${i + 1}）`}
                                >
                                    {tiles.map(t => <MahjongTile key={t.id} tile={t} size="sm" highlight={t.id === tile.id ? 'gold' : null} />)}
                                </button>
                            );
                        })}
                    </div>
                    <button className="mj-btn mj-btn-pass w-[56px] h-[56px] text-[16px]" onClick={() => setChoosingChi(false)} title="回上一步（Esc）">返回</button>
                </>
            ) : (
                <>
                    <div className="flex items-center gap-2.5">
                        <MahjongTile tile={tile} size="md" highlight="gold" />
                        <div className="leading-tight">
                            <div className="text-[12px] text-[#cfc3a3] max-w-[90px] truncate" title={source}>{source}</div>
                            <div className="text-[19px] font-black text-[#fff1c8] whitespace-nowrap">{tileName(tile)}</div>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {canHu && <button className="mj-btn mj-btn-hu is-big w-[76px] h-[76px] text-[28px]" onClick={run(onHu)} title={`${huLabel}（H）`}>{huLabel}</button>}
                        {canKong && <button className="mj-btn mj-btn-kong w-[60px] h-[60px] text-[23px]" onClick={run(onKong)} title="槓（G）">槓</button>}
                        {canPong && <button className="mj-btn mj-btn-pong w-[60px] h-[60px] text-[23px]" onClick={run(onPong)} title="碰（P）">碰</button>}
                        {canChi && <button className="mj-btn mj-btn-chi w-[60px] h-[60px] text-[23px]" onClick={chi} title="吃（C）">吃</button>}
                        <button className="mj-btn mj-btn-pass w-[60px] h-[60px] text-[21px]" onClick={run(onSkip)} title="過（空白鍵）">過</button>
                    </div>
                </>
            )}
            {timer && <TimerBar key={timer.startedAt} timer={timer} />}
        </div>
    );
});

/** 自己摸牌後可以暗槓或加槓（也可以不槓，直接打牌） */
export const SelfKongBar = React.memo(function SelfKongBar({ options, onKong }: { options: SelfKongOption[]; onKong: (tileId: string) => Promise<unknown> }) {
    const [busy, setBusy] = useState(false);
    const kong = (id: string) => {
        if (busy) return;
        setBusy(true);
        onKong(id).finally(() => setBusy(false));
    };
    // 只有一種槓法時，G 直接槓
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!isTyping(e) && !e.repeat && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'g' && options.length === 1) kong(options[0].tile.id);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });
    return (
        <div className="mj-panel mj-slide-up rounded-2xl px-3 py-2.5 flex items-center gap-3">
            <div className="text-[13px] font-bold text-[#ffe7a8] leading-tight whitespace-nowrap">
                可以槓
                <div className="text-[11px] font-normal text-[#cfc3a3]">不槓就直接打牌</div>
            </div>
            {options.map(o => (
                <button
                    key={o.tile.id}
                    className="mj-btn mj-btn-kong h-[54px] pl-2.5 pr-4 gap-2 text-[18px]"
                    onClick={() => kong(o.tile.id)}
                    title={options.length === 1 ? '槓（G）' : undefined}
                >
                    <MahjongTile tile={o.tile} size="sm" />
                    {o.type === 'concealed' ? '暗槓' : '加槓'}
                </button>
            ))}
        </div>
    );
});
