import { useModalKeys } from './useModalKeys';
import React, { useEffect, useState } from 'react';
import { ArrowRight, Eye, Crown, DoorOpen, RotateCcw } from 'lucide-react';
import type { MahjongGameState } from '../../types';
import { getNextRoundInfo } from '../../utils/mahjongEngine';
import { tileName } from '../../utils/mahjongLogic';
import { RESULT_LIMIT_MS, type MahjongTurn } from '../../hooks/useMahjongController';
import { MahjongTile } from './MahjongTile';
import { WIND_CHARS, formatScore, isBotId } from './tableLayout';

interface ResultProps {
    state: MahjongGameState;
    userId: string;
    isHost: boolean;
    turn: MahjongTurn | null;
    onNextRound: () => Promise<unknown>;
    onRestart: () => void;
    onBackToRoom: () => void;
    onLeave: () => void;
    onHide: () => void;
}

function useSecondsLeft(turn: MahjongTurn | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(id);
    }, []);
    if (!turn || turn.phase !== 'result') return null;
    return Math.max(0, Math.ceil((turn.startedAt + RESULT_LIMIT_MS - now) / 1000));
}

const MEDALS = ['#f5c443', '#c9d1d9', '#d08a4e', '#6b7a88'];

export const MahjongResult: React.FC<ResultProps> = ({ state, userId, isHost, turn, onNextRound, onRestart, onBackToRoom, onLeave, onHide }) => {
    const dialogRef = useModalKeys(onHide);
    const [busy, setBusy] = useState(false);
    const secondsLeft = useSecondsLeft(turn);
    const next = getNextRoundInfo(state);
    const players = state.players;
    const winner = players.find(p => p.id === state.winner);
    const loser = players.find(p => p.id === state.loser);
    const deltas = state.roundDeltas || players.map(() => 0);
    const scoring = state.scoringResult;
    const isDraw = state.endReason === 'exhaustive_draw';
    const flowerWin = state.winType === 'eightFlowers' || state.winType === 'sevenRobOne';
    const dealerName = players[state.dealer]?.name ?? '';

    let title = '胡牌';
    let tone = '#ffd54a';
    let subtitle = '';
    if (isDraw) {
        title = '流局';
        tone = '#d7dde3';
        subtitle = `牌牆只剩 16 張，沒有人胡牌。${next.matchOver ? '' : `${dealerName} 連莊。`}`;
    } else if (state.winType === 'eightFlowers') {
        title = '八仙過海';
        subtitle = `${winner?.name} 集齊八張花，三家都要付`;
    } else if (state.winType === 'sevenRobOne') {
        title = '七搶一';
        subtitle = `${winner?.name} 拿到七張花，搶走 ${loser?.name} 的那一張`;
    } else if (state.winType === 'robKong') {
        title = '搶槓胡';
        subtitle = `${winner?.name} 搶 ${loser?.name} 加槓的${state.winningTile ? tileName(state.winningTile) : ''}`;
    } else if (state.isZimo) {
        title = '自摸';
        subtitle = `${winner?.name} 自摸${state.winningTile ? tileName(state.winningTile) : ''}`;
    } else {
        subtitle = `${winner?.name} 胡 ${loser?.name} 打出的${state.winningTile ? tileName(state.winningTile) : ''}`;
    }
    if (state.isZimo && !flowerWin && players.length === 3) subtitle += '，兩家都要付';

    const concealed = (state.winningHand || []).filter(t => t.id !== state.winningTile?.id);
    const payersText = (() => {
        if (!scoring || isDraw) return '';
        if (state.isZimo) {
            const base = `其他${players.length === 3 ? '兩' : '三'}家各付 ${scoring.totalPoints.toLocaleString()}`;
            return scoring.dealerExtra ? `${base}，莊家多付 ${scoring.dealerExtra.points.toLocaleString()}（莊家台 ${scoring.dealerExtra.fan} 台）` : base;
        }
        return `${loser?.name} 付 ${scoring.totalPoints.toLocaleString()}`;
    })();

    const ranking = next.matchOver ? players.map((p, i) => ({ p, i })).sort((a, b) => b.p.score - a.p.score) : [];
    const ready = state.readyNext || [];
    const voters = players.filter(p => !isBotId(p.id) && !p.auto);
    const seated = players.some(p => p.id === userId);
    const iAmReady = ready.includes(userId);

    const goNext = () => {
        if (busy) return;
        setBusy(true);
        onNextRound().finally(() => setBusy(false));
    };

    return (
        <div className="absolute inset-0 z-50 bg-black/55 grid place-items-center mj-fade-in">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="台灣麻將結算" className="mj-panel mj-slide-up rounded-[22px] w-[960px] max-h-[680px] flex flex-col overflow-hidden">
                {/* 標題 */}
                <div className="px-7 pt-5 pb-3 flex items-end gap-4 border-b border-[#e9c46a]/20">
                    <div className="text-[46px] leading-none font-black" style={{ color: tone, fontFamily: "'Kaiti TC','BiauKai','DFKai-SB','STKaiti','KaiTi',serif", textShadow: '0 3px 0 rgba(90,40,0,.8), 0 0 18px rgba(255,190,60,.45)' }}>{title}</div>
                    <div className="pb-1">
                        <div className="text-[17px] font-bold text-[#fff1c8]">{subtitle}</div>
                        <div className="text-[13px] text-[#bfae86]">{WIND_CHARS[state.prevailingWind]}風{WIND_CHARS[(state.round - 1) % players.length]}局 · 第 {Math.min(state.round, state.totalRounds)} / {state.totalRounds} 局{state.lianZhuangCount ? ` · 連${state.lianZhuangCount}` : ''}</div>
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto mj-scroll px-7 py-4">
                    {/* 胡的牌 */}
                    {winner && !isDraw && (
                        <div className="flex items-end gap-5 mb-4 flex-wrap">
                            {flowerWin ? (
                                <div className="flex gap-1">{(winner.flowers || []).map(f => <MahjongTile key={f.id} tile={f} size="md" highlight="gold" />)}</div>
                            ) : (
                                <>
                                    {(winner.melds || []).length > 0 && (
                                        <div className="flex gap-3">
                                            {winner.melds.map((m, mi) => (
                                                <div key={mi} className="flex gap-[1px]">
                                                    {m.tiles.map(t => <MahjongTile key={t.id} tile={t} size="sm" />)}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    <div className="flex gap-[2px]">{concealed.map(t => <MahjongTile key={t.id} tile={t} size="md" />)}</div>
                                    {state.winningTile && (
                                        <div className="flex flex-col items-center gap-1">
                                            <span className="text-[11px] font-bold text-[#ffd54a]">{state.isZimo ? '自摸' : '胡'}</span>
                                            <MahjongTile tile={state.winningTile} size="md" highlight="gold" />
                                        </div>
                                    )}
                                    {(winner.flowers || []).length > 0 && (
                                        <div className="flex gap-[2px] ml-2">{winner.flowers.map(f => <MahjongTile key={f.id} tile={f} size="xs" />)}</div>
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-[1fr_1.1fr] gap-6">
                        {/* 台數 */}
                        <div>
                            {scoring && !isDraw ? (
                                <>
                                    <div className="text-[13px] font-bold text-[#bfae86] mb-1.5 tracking-widest">台數明細</div>
                                    <div className="rounded-xl bg-black/30 border border-white/5 divide-y divide-white/5">
                                        {scoring.items.length === 0 && <div className="px-3 py-2 text-[14px] text-[#cfc3a3]">沒有台數（只算底）</div>}
                                        {scoring.items.map((it, i) => (
                                            <div key={i} className="px-3 py-1.5 flex items-center justify-between gap-3" title={it.description}>
                                                <span className="text-[15px] font-bold text-[#fff1c8]">{it.name}</span>
                                                <span className="text-[15px] font-black text-[#ffd54a] tabular-nums">{it.fan} 台</span>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="mt-2 flex items-baseline justify-between">
                                        <span className="text-[14px] text-[#cfc3a3]">底 {scoring.basePoints} ＋ {scoring.totalFan} 台 × {scoring.pointsPerFan}</span>
                                        <span className="text-[22px] font-black text-[#ffe08a] tabular-nums">共 {scoring.totalFan} 台 · {scoring.totalPoints.toLocaleString()}</span>
                                    </div>
                                    <div className="text-[13px] text-[#bfae86] mt-1">{payersText}</div>
                                </>
                            ) : (
                                <div className="h-full grid place-items-center text-[16px] text-[#d7dde3] py-8">
                                    {next.matchOver ? '最後一局流局，整將結束' : '這局不算分，下一局同一位莊家繼續'}
                                </div>
                            )}
                        </div>

                        {/* 輸贏 / 最終排名 */}
                        <div>
                            <div className="text-[13px] font-bold text-[#bfae86] mb-1.5 tracking-widest">{next.matchOver ? '整將結束 · 最終排名' : '本局輸贏'}</div>
                            <div className="flex flex-col gap-1.5">
                                {(next.matchOver ? ranking : players.map((p, i) => ({ p, i }))).map(({ p, i }, rank) => {
                                    const d = deltas[i] || 0;
                                    const mine = p.id === userId;
                                    return (
                                        <div key={p.id} className={`rounded-xl px-3 py-2 flex items-center gap-3 border ${mine ? 'bg-[#e9c46a]/15 border-[#e9c46a]/60' : 'bg-black/30 border-white/5'}`}>
                                            {next.matchOver && (
                                                <div className="w-8 h-8 rounded-full grid place-items-center font-black text-[#1b1b1b]" style={{ background: MEDALS[rank] ?? MEDALS[3] }}>
                                                    {rank === 0 ? <Crown size={17} /> : rank + 1}
                                                </div>
                                            )}
                                            <div className={`w-7 h-7 rounded-full grid place-items-center text-[13px] font-black ${i === state.dealer ? 'bg-[#c62f2a] text-white' : 'bg-[#26342d] text-[#f3e3b5]'}`}>{WIND_CHARS[p.wind]}</div>
                                            <div className="flex-1 min-w-0">
                                                <div className="truncate font-bold text-[15px] text-[#fff6df]">
                                                    {p.name}{mine ? '（我）' : ''}{isBotId(p.id) ? <span className="text-[12px] text-[#9fbfae]"> 電腦</span> : null}
                                                </div>
                                                {!next.matchOver && ready.includes(p.id) && <div className="text-[12px] text-[#7dff9b] font-bold">已準備</div>}
                                                {p.id === state.winner && <div className="text-[12px] text-[#ffd54a] font-bold">{state.isZimo ? '自摸' : '胡牌'}</div>}
                                                {p.id === state.loser && <div className="text-[12px] text-[#ff8b80] font-bold">{state.winType === 'robKong' ? '被搶槓' : state.winType === 'sevenRobOne' ? '被搶花' : '放槍'}</div>}
                                            </div>
                                            <div className={`w-[92px] text-right text-[17px] font-black tabular-nums ${d > 0 ? 'text-[#7dff9b]' : d < 0 ? 'text-[#ff8b80]' : 'text-[#9aa3ad]'}`}>{formatScore(d)}</div>
                                            <div className={`w-[96px] text-right text-[15px] font-bold tabular-nums ${p.score > 0 ? 'text-[#c9f7d3]' : p.score < 0 ? 'text-[#ffc2bb]' : 'text-[#e9dcc0]'}`}>{formatScore(p.score)}</div>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="flex justify-end gap-[60px] pr-3 mt-1 text-[11px] text-[#8f8468]"><span>本局</span><span>總分</span></div>
                        </div>
                    </div>
                </div>

                {/* 按鈕 */}
                <div className="px-7 py-4 border-t border-[#e9c46a]/20 flex items-center gap-3">
                    <button className="mj-icon-btn" onClick={onHide}><Eye size={17} />看牌桌</button>
                    {next.matchOver ? (
                        <>
                            <span className="flex-1" />
                            <button className="mj-btn mj-btn-pass h-11 px-5 text-[16px] gap-2" onClick={onBackToRoom}><DoorOpen size={18} />{userId ? '回到房間' : '離開觀戰'}</button>
                            {isHost && <button className="mj-btn mj-btn-hu h-11 px-6 text-[16px] gap-2" onClick={onRestart}><RotateCcw size={18} />再來一將</button>}
                        </>
                    ) : (
                        <>
                            <button className="mj-icon-btn" onClick={onLeave}><DoorOpen size={17} />離開</button>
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
