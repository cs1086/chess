import React, { useEffect, useRef, useState } from 'react';
import { Check, Flame, Minus, Plus, X } from 'lucide-react';
import { snapAmount, type QuickAmount, type ShowHandLegal, type ShowHandMove, type ShowHandPreAction } from '..';
import { playShSound } from './sound';
import type { SeatTimer } from './layout';
import { formatChips } from './timing';

export type StatusTone = 'ok' | 'bad' | 'info' | 'warn';

const TONE_COLOR: Record<StatusTone, string> = {
    ok: '#8ff0a4',
    bad: '#ff9e8f',
    info: '#e9dcc0',
    warn: '#ffd54a',
};

export interface PreOption {
    kind: ShowHandPreAction;
    label: string;
}

interface ActionBarProps {
    /** act：輪到我；wait：還沒輪到（可以預選）；none：只顯示說明 */
    mode: 'act' | 'wait' | 'none';
    legal: ShowHandLegal | null;
    quick: QuickAmount[];
    statusText: string;
    note?: string;
    tone: StatusTone;
    timer: SeatTimer | null;
    busy: boolean;
    onMove: (move: ShowHandMove) => void;
    pre: ShowHandPreAction | null;
    preOptions: PreOption[];
    onPre: (kind: ShowHandPreAction | null) => void;
}

function useClock(timer: SeatTimer | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!timer) return;
        const id = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(id);
    }, [timer]);
    if (!timer) return null;
    const base = Math.ceil((timer.startedAt + timer.limitMs - now) / 1000);
    if (base > 0) return { seconds: Math.min(Math.ceil(timer.limitMs / 1000), base), bank: false };
    const bank = Math.ceil((timer.startedAt + timer.limitMs + timer.bankMs - now) / 1000);
    return { seconds: Math.max(0, bank), bank: timer.bankMs > 0 };
}

function TimerBar({ timer }: { timer: SeatTimer }) {
    const [delay] = useState(() => timer.startedAt - Date.now());
    return (
        <div className="absolute left-4 right-4 bottom-1.5 h-[4px] rounded-full bg-black/40 overflow-hidden">
            {timer.bankMs > 0 && (
                <div className="absolute inset-0 bg-[#ff7a3d] origin-left" style={{ animation: `mj-bar ${timer.bankMs}ms linear ${delay + timer.limitMs}ms forwards` }} />
            )}
            <div className="absolute inset-0 bg-gradient-to-r from-[#ffd54a] to-[#ff8a3d] origin-left" style={{ animation: `mj-bar ${timer.limitMs}ms linear ${delay}ms forwards` }} />
        </div>
    );
}

/**
 * 我的下注列：棄牌、過牌／跟注、下注／加注（金額面板：快捷金額、滑桿）、梭哈（按兩次確認）。
 * 能免費過牌時，棄牌也要按兩次。還沒輪到時可以預選「過牌／棄牌」「跟注」「跟任何注」。
 * 快捷鍵：F 棄牌、C 或空白鍵 過牌／跟注、R 下注／加注（↑↓ 調金額、Enter 確定）、S 梭哈、Esc 取消。
 */
export const ShActionBar = React.memo(function ShActionBar(props: ActionBarProps) {
    const { mode, legal: L, quick, statusText, note, tone, timer, busy, onMove, pre, preOptions, onPre } = props;
    const range = L ? L.bet ?? L.raise : null;
    const kind: 'bet' | 'raise' = L?.bet ? 'bet' : 'raise';
    const [panel, setPanel] = useState(false);
    const [amount, setAmount] = useState<number | null>(null);
    const [armed, setArmed] = useState<'fold' | 'showhand' | null>(null);
    const clock = useClock(mode === 'act' ? timer : null);

    // 最後 5 秒滴答提醒
    const prevSec = useRef<number | null>(null);
    useEffect(() => {
        const s = clock?.seconds ?? null;
        if (mode === 'act' && s !== null && s !== prevSec.current && s > 0 && s <= 5) playShSound('tick');
        prevSec.current = s;
    }, [clock, mode]);

    const to = L && range ? snapAmount(L, amount ?? (quick.find(q => q.label === '底注 ×2')?.to ?? range.min)) ?? range.min : 0;
    const isShowHandAmount = !!L?.showHand && to === L.showHand.to && range?.max === to;
    const send = (move: ShowHandMove) => {
        if (busy) return;
        setPanel(false);
        setArmed(null);
        onMove(move);
    };
    const doFold = () => {
        if (!L?.fold) return;
        if (L.check && armed !== 'fold') {
            setArmed('fold');
            playShSound('select');
            return;
        }
        send({ type: 'fold' });
    };
    const doPassive = () => {
        if (!L) return;
        if (L.check) send({ type: 'check' });
        else if (L.call) send({ type: 'call' });
    };
    const doShowHand = () => {
        if (!L?.showHand) return;
        if (armed !== 'showhand') {
            setArmed('showhand');
            setPanel(false);
            playShSound('select');
            return;
        }
        send({ type: 'showhand' });
    };
    const confirmAmount = () => {
        if (!L || !range) return;
        if (isShowHandAmount) doShowHand();
        else send({ type: kind, to });
    };
    const nudge = (dir: 1 | -1) => {
        if (!L || !range) return;
        setAmount(snapAmount(L, to + dir * L.unit));
    };
    const togglePanel = () => {
        if (!range) return;
        setArmed(null);
        setPanel(p => !p);
        playShSound('select');
    };

    // 快捷鍵（只在輪到我時）
    const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
    useEffect(() => {
        keyRef.current = (e: KeyboardEvent) => {
            if (busy || mode !== 'act' || !L || e.defaultPrevented) return;
            if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return;
            const t = e.target;
            if (t instanceof HTMLInputElement && t.type !== 'range') return;
            if (t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)) return;
            if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
            const k = e.key.toLowerCase();
            if (k === 'escape') {
                setPanel(false);
                setArmed(null);
            } else if (k === 'f') doFold();
            else if (k === 'c' || k === ' ') {
                e.preventDefault();
                doPassive();
            } else if (k === 'r' || k === 'b') togglePanel();
            else if (k === 's') doShowHand();
            else if (k === 'enter') {
                e.preventDefault();
                if (armed === 'showhand') doShowHand();
                else if (armed === 'fold') doFold();
                else if (panel) confirmAmount();
            } else if (panel && (k === 'arrowup' || k === 'arrowright')) {
                e.preventDefault();
                nudge(1);
            } else if (panel && (k === 'arrowdown' || k === 'arrowleft')) {
                e.preventDefault();
                nudge(-1);
            }
        };
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => keyRef.current(e);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const callLabel = L?.call ? (L.locked ? `跟梭 ${formatChips(L.call.cost)}` : `跟注 ${formatChips(L.call.cost)}${L.call.allIn ? '（全下）' : ''}`) : '';
    const act = mode === 'act' && !!L;
    return (
        <div className={`bt-actions sh-actions mj-panel mj-pop relative rounded-2xl pl-4 pr-3 py-2.5 ${act ? 'is-turn' : ''}`} style={{ width: 780 }}>
            {act && panel && range && L && (
                <div data-zone="raise-panel" className="sh-raise mj-panel mj-pop absolute left-1/2 rounded-2xl px-4 py-3" style={{ bottom: 'calc(100% + 10px)', width: 560, transform: 'translateX(-50%)' }}>
                    <div className="flex items-center gap-2 mb-2.5">
                        {quick.filter(q => !(L.showHand && q.to === L.showHand.to && q.label === '最大')).map(q => (
                            <button key={q.label} className={`sh-quick ${to === q.to ? 'is-on' : ''}`} onClick={() => setAmount(q.to)} data-quick={q.to}>
                                <span className="text-[12px] font-bold opacity-80">{q.label}</span>
                                <span className="text-[14px] font-black tabular-nums">{formatChips(q.to - L.myBet)}</span>
                            </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-2">
                        <button className="sh-nudge" onClick={() => nudge(-1)} disabled={to <= range.min} title="少一個底注（↓）"><Minus size={16} /></button>
                        <input
                            type="range"
                            className="sh-slider flex-1"
                            min={range.min}
                            max={range.max}
                            step={1}
                            value={to}
                            onChange={e => setAmount(snapAmount(L, Number(e.target.value)))}
                            aria-label="金額"
                        />
                        <button className="sh-nudge" onClick={() => nudge(1)} disabled={to >= range.max} title="多一個底注（↑）"><Plus size={16} /></button>
                    </div>
                    <div className="flex items-center justify-between mt-2 text-[13px] font-bold text-[#d9ccad]">
                        <span>這次放進 <b className="text-[#ffe7a8] tabular-nums">{formatChips(to - L.myBet)}</b>（本手累計 {formatChips(to)}）</span>
                        <span className="tabular-nums">本輪最多到 {formatChips(range.max)}</span>
                    </div>
                </div>
            )}
            <div className="flex items-center gap-3">
                {act && clock && (
                    <div
                        className={`w-11 h-11 shrink-0 rounded-full grid place-items-center font-black tabular-nums border-2 leading-none ${clock.bank ? 'border-[#ff7a3d] text-[#ffb08a]' : clock.seconds <= 5 ? 'border-[#ff6b5a] text-[#ff8b80]' : 'border-[#e9c46a] text-[#ffe7a8]'}`}
                        title={clock.bank ? '正在用延時額度' : '剩下的秒數'}
                    >
                        <div className="text-center">
                            {clock.bank && <div className="text-[9px] font-bold -mb-0.5">延時</div>}
                            <div className="text-[17px]">{clock.seconds}</div>
                        </div>
                    </div>
                )}
                <div className="flex-1 min-w-0 leading-snug">
                    <div className="sh-status text-[15px] font-bold" style={{ color: TONE_COLOR[tone] }}>{statusText}</div>
                    {note && <div className="sh-note mt-0.5 text-[12.5px] font-bold text-[#ffcf8a]">{note}</div>}
                </div>
                {act && L && (
                    <>
                        <button
                            className={`mj-btn ${armed === 'fold' ? 'sh-btn-danger is-big' : 'mj-btn-pass'} h-11 px-4 text-[16px] whitespace-nowrap`}
                            disabled={busy || !L.fold}
                            onClick={doFold}
                            title={L.check ? '棄牌（F；可以免費過牌，要按兩次）' : '棄牌（F）'}
                            data-act="fold"
                        >
                            {armed === 'fold' ? '確定棄牌' : '棄牌'}
                        </button>
                        {L.check && (
                            <button className="mj-btn mj-btn-chi h-11 px-5 text-[16px] whitespace-nowrap" disabled={busy} onClick={doPassive} title="過牌（C、空白鍵）" data-act="check">
                                <Check size={17} />過牌
                            </button>
                        )}
                        {!L.check && L.call && (
                            <button className="mj-btn mj-btn-chi h-11 px-4 text-[16px] whitespace-nowrap" disabled={busy} onClick={doPassive} title="跟注（C、空白鍵）" data-act="call">
                                {callLabel}
                            </button>
                        )}
                        {range && (
                            panel ? (
                                <button className="mj-btn mj-btn-hu is-big h-11 px-4 text-[16px] whitespace-nowrap" disabled={busy} onClick={confirmAmount} title="確定（Enter）" data-act="confirm-raise">
                                    {isShowHandAmount ? `梭哈 ${formatChips(to)}` : `${kind === 'bet' ? '下注' : '加注'}到 ${formatChips(to)}`}
                                </button>
                            ) : (
                                <button className="mj-btn mj-btn-pong h-11 px-5 text-[16px] whitespace-nowrap" disabled={busy} onClick={togglePanel} title={`${kind === 'bet' ? '下注' : '加注'}（R）`} data-act="raise">
                                    {kind === 'bet' ? '下注' : '加注'}
                                </button>
                            )
                        )}
                        {panel && (
                            <button className="sh-nudge" onClick={() => setPanel(false)} title="取消（Esc）"><X size={16} /></button>
                        )}
                        {L.showHand && (
                            <button
                                className={`mj-btn sh-btn-allin ${armed === 'showhand' ? 'is-armed' : ''} h-11 px-4 text-[16px] whitespace-nowrap`}
                                disabled={busy}
                                onClick={doShowHand}
                                title="梭哈（S；要按兩次確認）"
                                data-act="showhand"
                            >
                                <Flame size={17} />{armed === 'showhand' ? `確定梭哈 ${formatChips(L.showHand.cost)}` : '梭哈'}
                            </button>
                        )}
                    </>
                )}
                {mode === 'wait' && preOptions.length > 0 && (
                    <div className="flex items-center gap-1.5" data-zone="pre-actions">
                        {preOptions.map(o => (
                            <button
                                key={o.kind}
                                className={`sh-pre ${pre === o.kind ? 'is-on' : ''}`}
                                onClick={() => onPre(pre === o.kind ? null : o.kind)}
                                data-pre={o.kind}
                                aria-pressed={pre === o.kind}
                                title={o.kind === 'call' ? '輪到你時自動送出，有人加注就取消' : '本輪有效，有人加注仍會自動執行'}
                            >
                                <span className="sh-pre-box">{pre === o.kind && <Check size={12} strokeWidth={3} />}</span>
                                {o.label}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            {act && timer && <TimerBar key={`${timer.startedAt}-${timer.bankMs}`} timer={timer} />}
        </div>
    );
});
