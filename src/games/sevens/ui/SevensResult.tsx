import { useModalKeys } from '../../../components/Mahjong/useModalKeys';
import React, { useEffect, useState } from 'react';
import { ArrowRight, Crown, DoorOpen, Eye, RotateCcw } from 'lucide-react';
import { SEVENS_TIMING, isMatchOver, isSevensBot, matchStandings, resultTags, type SevensGameState } from '..';
import { SevensCard } from './SevensCard';
import { formatScore } from './layout';
import type { SevensTurn } from './useSevensController';

interface ResultProps {
    state: SevensGameState;
    userId: string;
    /** 還坐在這一局（可以按下一局） */
    seated: boolean;
    isHost: boolean;
    turn: SevensTurn | null;
    onNextGame: () => Promise<unknown>;
    onRestart: () => void;
    onBackToRoom: () => void;
    onLeave: () => void;
    onHide: () => void;
}

function useSecondsLeft(turn: SevensTurn | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(id);
    }, []);
    if (!turn || turn.phase !== 'result') return null;
    return Math.max(0, Math.ceil((turn.startedAt + SEVENS_TIMING.resultMs - now) / 1000));
}

const MEDALS = ['#f5c443', '#c9d1d9', '#d08a4e', '#6b7a88'];
const TAG_TONE: Record<string, string> = {
    贏家: 'bg-[#f5c443]/25 text-[#ffe08a]',
    和局: 'bg-[#9aa3ad]/25 text-[#e3e8ee]',
    脫手: 'bg-[#2fae5a]/25 text-[#a8f5b8]',
    尾張七: 'bg-[#f0a419]/30 text-[#ffe066]',
    全蓋: 'bg-[#ff78aa]/25 text-[#ffc4dc]',
    十三蓋: 'bg-[#ff78aa]/25 text-[#ffc4dc]',
    '超過 40 點': 'bg-[#e5393a]/25 text-[#ffb3a8]',
};

/** 一局的結算：攤開每家的蓋牌、點數、倍數與得失分；整場結束時是最終排名 */
export const SevensResult: React.FC<ResultProps> = ({ state, userId, seated, isHost, turn, onNextGame, onRestart, onBackToRoom, onLeave, onHide }) => {
    const dialogRef = useModalKeys(onHide);
    const [busy, setBusy] = useState(false);
    const secondsLeft = useSecondsLeft(turn);
    const matchOver = isMatchOver(state);
    const s = state.settlement;
    const players = state.players;
    const winner = players.find(p => p.id === s?.winner);
    const iWon = !!winner && winner.id === userId && !s?.draw;
    const gain = s?.results.reduce((sum, r) => sum + Math.max(0, r.delta), 0) ?? 0;
    const ready = state.readyNext || [];
    const voters = players.filter(p => !isSevensBot(p.id) && !p.auto);
    const iAmReady = ready.includes(userId);
    const base = state.options.base;
    const winnerTakesAll = s?.mode !== 'diff';

    const goNext = () => {
        if (busy) return;
        setBusy(true);
        onNextGame().finally(() => setBusy(false));
    };

    const title = matchOver ? '整場結束' : s?.draw ? '和局' : iWon ? '你贏了！' : `${winner?.name ?? ''} 贏了`;
    const subtitle = s?.draw
        ? '沒有任何人蓋牌，這一局大家都是 0 分'
        : winner
            ? `${winner.name} ${winnerTakesAll ? `贏得 ${gain.toLocaleString()} 分` : '蓋牌點數最少'}${s && s.winMultiplier > 1 ? `（${s.winMultiplier === 4 ? '尾張七 ×4' : '脫手 ×2'}）` : ''}`
            : '';
    const rule = winnerTakesAll
        ? `蓋牌點數最少的人贏；輸家付「自己的蓋牌點數 × 底分 ${base}${s && s.winMultiplier > 1 ? ` × ${s.winMultiplier}` : ''}」`
        : `互找差額：任兩家之間，點數多的付差額給點數少的（底分 ${base}）`;

    const standings = matchStandings(state);
    const rows = matchOver
        ? standings.map(st => ({ seat: players.findIndex(p => p.id === st.playerId), rank: st.place }))
        : [...(s?.results ?? [])].map((r, seat) => ({ seat, rank: r.place })).sort((a, b) => a.rank - b.rank);

    return (
        <div data-zone="result" className="absolute inset-0 z-50 bg-black/55 grid place-items-center mj-fade-in">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="牌七結算" className="mj-panel mj-slide-up rounded-[22px] w-[1000px] max-h-[680px] flex flex-col overflow-hidden">
                <div className="px-7 pt-5 pb-3 flex items-end gap-4 border-b border-[#e9c46a]/20">
                    <div className="sv-result-title text-[44px] leading-none font-black whitespace-nowrap" style={{ color: iWon ? '#ffd54a' : '#f3e9d2' }}>
                        {title}
                    </div>
                    <div className="pb-1 min-w-0">
                        <div className="text-[17px] font-bold text-[#fff1c8] truncate">{matchOver ? `${standings[0]?.name ?? ''} 總分最高` : subtitle}</div>
                        <div className="text-[13px] text-[#bfae86]">第 {state.round} / {state.totalRounds} 局 · {rule}</div>
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto mj-scroll px-7 py-4">
                    <div className="text-[13px] font-bold text-[#bfae86] mb-1.5 tracking-widest">{matchOver ? '最終排名' : '本局結算（攤開蓋牌）'}</div>
                    <div className="flex flex-col gap-2">
                        {rows.map(({ seat, rank }) => {
                            const p = players[seat];
                            const r = s?.results[seat];
                            const mine = p.id === userId;
                            const won = !!r && r.place === 1 && !s?.draw;
                            const tags = matchOver ? [] : resultTags(state, p.id);
                            const d = r?.delta ?? 0;
                            return (
                                <div key={p.id} data-row={p.id} className={`rounded-xl px-3 py-2 flex items-center gap-3 border ${mine ? 'bg-[#e9c46a]/15 border-[#e9c46a]/60' : 'bg-black/30 border-white/5'}`}>
                                    <div className="w-8 h-8 shrink-0 rounded-full grid place-items-center font-black text-[#1b1b1b]" style={{ background: matchOver ? MEDALS[rank - 1] ?? MEDALS[3] : won ? '#f5c443' : '#22313f', color: matchOver || won ? '#1b1b1b' : '#9fb3c8' }}>
                                        {(matchOver ? rank === 1 : won) ? <Crown size={17} /> : <span className="text-[14px]">{rank}</span>}
                                    </div>
                                    <div className="w-[150px] shrink-0 min-w-0">
                                        <div className="truncate font-bold text-[15px] text-[#fff6df]">
                                            {p.name}{mine ? '（我）' : ''}{isSevensBot(p.id) ? <span className="text-[12px] text-[#9fbfae]"> 電腦</span> : null}
                                        </div>
                                        {!matchOver && r && <div className="text-[12px] text-[#cfc3a3] tabular-nums">蓋 {r.count} 張・{r.coverPoints} 點</div>}
                                        {matchOver && <div className="text-[12px] text-[#cfc3a3] tabular-nums">全場蓋牌 {p.coverTotal} 點</div>}
                                        {!matchOver && ready.includes(p.id) && <div className="text-[12px] text-[#7dff9b] font-bold">已準備</div>}
                                    </div>
                                    <div className="flex-1 min-w-0 flex items-center gap-3">
                                        {!matchOver && r && r.covered.length > 0 && (
                                            <div className="flex shrink-0">
                                                {r.covered.map((c, k) => <SevensCard key={c.id} card={c} size="xs" style={{ marginLeft: k === 0 ? 0 : r.covered.length > 9 ? -19 : -12 }} />)}
                                            </div>
                                        )}
                                        {!matchOver && r && r.covered.length === 0 && <span className="text-[13px] text-[#8fe0a0] font-bold">沒有蓋牌</span>}
                                        <div className="flex flex-wrap items-center gap-1.5 text-[12px] min-w-0">
                                            {tags.map(t => (
                                                <span key={t} className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${TAG_TONE[t] ?? (t.startsWith('斬龍') ? 'bg-[#a764ff]/25 text-[#dcb8ff]' : 'bg-white/10 text-[#e9dcc0]')}`}>{t}</span>
                                            ))}
                                            {!matchOver && r && !won && winnerTakesAll && r.points > 0 && r.multiplier > 0 && (
                                                <span className="text-[#bfae86] tabular-nums whitespace-nowrap">
                                                    {r.points} × {base}{r.multiplier > 1 ? ` × ${r.multiplier}` : ''} = {r.points * base * r.multiplier}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div className={`w-[92px] shrink-0 text-right text-[17px] font-black tabular-nums ${d > 0 ? 'text-[#7dff9b]' : d < 0 ? 'text-[#ff8b80]' : 'text-[#9aa3ad]'}`}>{matchOver ? '' : formatScore(d)}</div>
                                    <div className={`w-[96px] shrink-0 text-right text-[15px] font-bold tabular-nums ${p.score > 0 ? 'text-[#c9f7d3]' : p.score < 0 ? 'text-[#ffc2bb]' : 'text-[#e9dcc0]'}`}>{formatScore(p.score)}</div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="flex justify-end gap-[60px] pr-3 mt-1 text-[11px] text-[#8f8468]">{!matchOver && <span>本局</span>}<span>總分</span></div>

                    {matchOver && state.history.length > 1 && (
                        <div className="mt-3">
                            <div className="text-[13px] font-bold text-[#bfae86] mb-1.5 tracking-widest">每局得失</div>
                            <table data-zone="history" className="w-full text-[13px] tabular-nums border-separate border-spacing-y-0.5">
                                <thead>
                                    <tr className="text-[#8f8468]">
                                        <th className="text-left font-bold pl-3 w-[160px]">玩家</th>
                                        {state.history.map(h => <th key={h.round} className="font-bold text-right pr-2">{h.round}</th>)}
                                    </tr>
                                </thead>
                                <tbody>
                                    {players.map((p, seat) => (
                                        <tr key={p.id} className="bg-black/25">
                                            <td className="pl-3 py-1 rounded-l-lg font-bold text-[#fff1c8] max-w-[160px] truncate">{p.name}</td>
                                            {state.history.map((h, k) => {
                                                const v = h.deltas[seat] ?? 0;
                                                const last = k === state.history.length - 1;
                                                return (
                                                    <td key={h.round} className={`text-right pr-2 py-1 ${last ? 'rounded-r-lg' : ''} ${h.winner === p.id ? 'text-[#ffe08a] font-black' : v < 0 ? 'text-[#ffb3a8]' : 'text-[#cfc3a3]'}`}>
                                                        {formatScore(v)}
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>

                <div className="px-7 py-4 border-t border-[#e9c46a]/20 flex items-center gap-3">
                    <button className="mj-icon-btn" onClick={onHide}><Eye size={17} />看牌桌</button>
                    {matchOver ? (
                        <>
                            <span className="flex-1" />
                            <button className="mj-btn mj-btn-pass h-11 px-5 text-[16px] gap-2" onClick={onBackToRoom}><DoorOpen size={18} />{userId ? '回到房間' : '離開觀戰'}</button>
                            {isHost && <button className="mj-btn mj-btn-hu h-11 px-6 text-[16px] gap-2" onClick={onRestart}><RotateCcw size={18} />再來一場</button>}
                        </>
                    ) : (
                        <>
                            {seated && <button className="mj-icon-btn" onClick={onLeave}><DoorOpen size={17} />離開</button>}
                            <span className="flex-1 text-right text-[14px] text-[#cfc3a3]">
                                {iAmReady && voters.length > 1 ? `等待其他玩家（${ready.length}/${voters.length}）· ` : ''}
                                {secondsLeft !== null && secondsLeft > 0 ? `${secondsLeft} 秒後自動開始下一局` : '準備開始下一局…'}
                            </span>
                            {seated && (
                                <button className="mj-btn mj-btn-hu h-11 px-6 text-[17px] gap-2" onClick={goNext} disabled={busy || iAmReady}>
                                    {iAmReady ? '已準備' : <>下一局<ArrowRight size={18} /></>}
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};
