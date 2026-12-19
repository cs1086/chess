import React from 'react';
import type { ClockView } from '../envelope';
import { formatAway, formatClock } from './format';

export interface PlayerCardProps {
    name: string;
    /** 紅方、黑方、執黑… */
    sideLabel: string;
    /** 頭像位置放的小棋子 */
    token: React.ReactNode;
    isBot: boolean;
    isMe: boolean;
    /** 輪到這一方 */
    active: boolean;
    /** 有計時才傳 */
    clock: ClockView | null;
    /** 只有每步限時、沒有局時 */
    perMoveOnly: boolean;
    /** 離線多久（毫秒）；在線上是 0 */
    awayMs: number;
    /** 電腦正在想 */
    thinking: boolean;
    /** 連續對局時贏了幾盤；第一盤不顯示 */
    wins: number | null;
    /** 吃到的子 */
    captured?: React.ReactNode;
    /** 這一方剛被將軍之類的提醒 */
    alert?: string | null;
    zone: string;
}

/** 側邊的玩家資訊：名字、哪一方、棋鐘、吃到的子 */
export const PlayerCard = React.memo(function PlayerCard(props: PlayerCardProps) {
    const { name, sideLabel, token, isBot, isMe, active, clock, perMoveOnly, awayMs, thinking, wins, captured, alert, zone } = props;
    const offline = !isBot && awayMs > 0;
    let status = '';
    if (thinking) status = '思考中';
    else if (offline) status = `離線 ${formatAway(awayMs)}`.trim();
    else if (active) status = isMe ? '輪到你' : '思考中';
    return (
        <div data-zone={zone} className={`mj-panel bg-card rounded-2xl px-4 py-3 ${active ? 'is-active' : ''}`}>
            <div className="bg-player-heading flex items-center gap-3">
                <div className="bg-token shrink-0">{token}</div>
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                        <span className="bg-player-name truncate" title={name}>{name}</span>
                        {isMe && <span className="bg-chip bg-chip-me">你</span>}
                        {isBot && <span className="bg-chip">電腦</span>}
                    </div>
                    <div className="bg-player-label">
                        <span>{sideLabel}</span>
                        {status && (
                            <span className={offline ? 'is-away' : 'is-live'}>
                                {status}
                                {(thinking || (active && !isMe && !offline)) && <span className="bg-dots" />}
                            </span>
                        )}
                    </div>
                </div>
                {wins !== null && (
                    <div className="text-center shrink-0">
                        <div className="text-[22px] font-black leading-none text-[#ffd54a]">{wins}</div>
                        <div className="text-[11px] font-bold text-[#cdbb95] mt-0.5">勝</div>
                    </div>
                )}
            </div>
            {clock && <ClockFace clock={clock} perMoveOnly={perMoveOnly} />}
            {captured && <div className="bg-captured mt-2">{captured}</div>}
            {alert && <div key={alert} className="bg-card-alert mj-pop">{alert}</div>}
        </div>
    );
});

function ClockFace({ clock, perMoveOnly }: { clock: ClockView; perMoveOnly: boolean }) {
    if (clock.delay !== null) return <DelayClock clock={clock} />;
    const byoLabel = perMoveOnly ? '步時' : '讀秒';
    const stepLow = clock.step !== null && clock.step <= 10_000;
    const low = clock.inByo ? (clock.byo ?? 0) <= 10_000 : clock.main <= 30_000 || stepLow;
    const urgent = clock.running && low;
    // 沒輪到時顯示規則（步時、讀秒幾秒）；輪到時步時改成倒數
    const extra: string[] = [];
    if (!clock.inByo && clock.step !== null) extra.push(clock.running ? `本步 ${Math.ceil(clock.step / 1000)} 秒` : `步時 ${Math.round(clock.step / 1000)} 秒`);
    if (!clock.inByo && clock.byo !== null && !(clock.running && clock.step !== null)) {
        extra.push(`讀秒 ${Math.round(clock.byo / 1000)} 秒${clock.periods !== null ? `×${clock.periods}` : ''}`);
    }
    return (
        <div className={`bg-clock mt-2 ${clock.running ? 'is-running' : ''} ${urgent ? 'is-low' : ''}`}>
            {clock.inByo ? (
                <>
                    <span className="bg-clock-label">{byoLabel}</span>
                    <span className="bg-clock-digits">{Math.ceil((clock.byo ?? 0) / 1000)}</span>
                    <span className="bg-clock-label">秒{clock.periods !== null ? `・剩 ${clock.periods} 次` : ''}</span>
                </>
            ) : (
                <>
                    <span className="bg-clock-digits">{formatClock(clock.main)}</span>
                    {extra.length > 0 && (
                        <span className="bg-clock-stages">
                            {extra.map(stage => <span key={stage} className="bg-clock-label">{stage}</span>)}
                        </span>
                    )}
                </>
            )}
        </div>
    );
}

/** 每步時間＋備用時間：每步的秒數先倒數，用完才扣備用時間 */
function DelayClock({ clock }: { clock: ClockView }) {
    const perMove = clock.delay ?? 0;
    const inReserve = clock.running && perMove <= 0;
    const urgent = clock.running && (inReserve ? clock.main <= 30_000 : perMove <= 10_000);
    return (
        <div className={`bg-clock mt-2 ${clock.running ? 'is-running' : ''} ${urgent ? 'is-low' : ''}`}>
            {inReserve ? (
                <>
                    <span className="bg-clock-label">備用</span>
                    <span className="bg-clock-digits">{formatClock(clock.main)}</span>
                </>
            ) : (
                <>
                    <span className="bg-clock-label">每步</span>
                    <span className="bg-clock-digits">{Math.ceil(perMove / 1000)}</span>
                    <span className="bg-clock-label">秒</span>
                    <span className="bg-clock-label bg-clock-reserve">備用 {formatClock(clock.main)}</span>
                </>
            )}
        </div>
    );
}
