import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, FlipHorizontal2, History, RefreshCw, Shuffle, Sparkles } from 'lucide-react';
import { isBotId, type BoardEvent } from '../../common/types';
import { playBoardSound } from '../../common/boardSound';
import { BoardGameShell, type BoardGameProps, type ShellContext, type StatusView } from '../../common/ui/BoardGameShell';
import { seatInfo } from '../../common/ui/seat';
import { speak } from '../../../utils/gameAudio';
import { armyModule } from '../module';
import {
    armyDeadline, armyEndText, draftSetup, gameOf, lockSetup, playArmy, sideName, type ArmyState
} from '../game';
import { PRESETS, flipSetup, isValidSetup, randomSetup, swapSetup } from '../setup';
import { deducedIdentities } from '../knowledge';
import { describeRecord, peekTypes, viewFor, type ArmyView } from '../view';
import { useCatPeek } from '../../../components/Common/catPeek';
import { quietWarning } from '../referee';
import {
    BATTALION, BOMB, BRIGADE, COMPANY, CORPS, DIVISION, ENGINEER, FLAG, MARSHAL, MAX_TIMEOUTS, MINE, PLATOON, QUIET_LIMIT, REGIMENT,
    TYPE_COUNT, TYPE_NAME, ruleTags,
} from '../pieces';
import { ArmyBoard } from './ArmyBoard';
import { ArmyPiece } from './ArmyPiece';
import { ARMY_RULES } from './ArmyRules';
import { BOARD_H } from './geometry';
import './army.css';

const SIDE_DOT = ['#d8392b', '#33403f'];
/** 兵力表的順序：位階由大到小，再來是炸彈、地雷、軍旗 */
const FORCE_ORDER = [MARSHAL, CORPS, DIVISION, BRIGADE, REGIMENT, BATTALION, COMPANY, PLATOON, ENGINEER, BOMB, MINE, FLAG];
type Actions = ShellContext<ArmyState>['actions'];
const LAST_SETUP_KEY = 'army:lastSetup';

const loadLastSetup = (): string | null => {
    try {
        const v = localStorage.getItem(LAST_SETUP_KEY);
        return v && isValidSetup(v) ? v : null;
    } catch {
        return null;
    }
};
const saveLastSetup = (setup: string) => {
    try {
        localStorage.setItem(LAST_SETUP_KEY, setup);
    } catch {
        // 無痕模式等存不了：下次就用推薦陣型
    }
};
const marksKey = (gameId: string, side: number) => `army:marks:${gameId}:${side}`;
const loadMarks = (key: string): Record<number, string> => {
    try {
        const raw = JSON.parse(localStorage.getItem(key) ?? '{}');
        return raw && typeof raw === 'object' ? raw : {};
    } catch {
        return {};
    }
};

const mmss = (ms: number) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function ArmyGame(props: BoardGameProps<ArmyState>) {
    const { state, room, userId, gameId } = props;
    const { mySide, spectating, playing } = seatInfo(state, room, userId);
    const setupPhase = state.pos.phase === 'setup';
    const cat = useCatPeek(userId);
    const [spectatorFlip, setSpectatorFlip] = useState(false);
    const bottomSide = spectating ? (spectatorFlip ? 1 : 0) : mySide;
    const flipped = bottomSide === 1;
    const myReady = mySide >= 0 && state.pos.ready[mySide];

    // ---------- 佈陣草稿：本機先改，再依序寫回資料庫（換新的一盤就重來） ----------
    const serverDraft = mySide >= 0 ? state.pos.setups[mySide] : '';
    const [draftState, setDraftState] = useState({ game: gameId, setup: '' });
    const draft = draftState.game === gameId ? draftState.setup : '';
    const [presetNo, setPresetNo] = useState(0);
    const queue = useRef<Promise<unknown>>(Promise.resolve());
    const writeDraft = useCallback((actions: Actions, setup: string) => {
        queue.current = queue.current.then(() => actions.act((s, side) => draftSetup(s, side, setup))).catch(() => null);
    }, []);
    const shownSetup = setupPhase && mySide >= 0 ? (myReady ? serverDraft : draft || serverDraft) : '';
    const needsDraft = setupPhase && playing && mySide >= 0 && !myReady && !draft && !serverDraft;

    const applySetup = (actions: Actions, setup: string) => {
        if (!isValidSetup(setup) || setup === shownSetup) return;
        setDraftState({ game: gameId, setup });
        writeDraft(actions, setup);
    };

    // ---------- 開戰後的視角 ----------
    const view: ArmyView | null = useMemo(
        () => (setupPhase ? null : viewFor(gameOf(state), spectating ? -1 : mySide)),
        [state, setupPhase, spectating, mySide]
    );
    // 貓哥透視（人馬王）：佈陣中看對手的草稿，開戰後看對手的暗子
    const peek = useMemo(
        () => (cat.on ? peekTypes(state.pos, view, spectating ? -1 : mySide) : undefined),
        [cat.on, state.pos, view, spectating, mySide]
    );
    const deduced = useMemo(() => {
        if (!view || spectating || !playing) return {};
        try {
            return deducedIdentities(view);
        } catch {
            return {};
        }
    }, [view, spectating, playing]);

    // 敵子標記（存在這台裝置上，只有自己看得到）
    const markStore = mySide >= 0 ? marksKey(gameId, mySide) : '';
    const savedMarks = useMemo(() => (markStore ? loadMarks(markStore) : {}), [markStore]);
    const [markEdits, setMarkEdits] = useState<{ key: string; marks: Record<number, string> } | null>(null);
    const marks = markEdits && markEdits.key === markStore ? markEdits.marks : savedMarks;
    const onMark = (id: number, text: string | null) => {
        const next = { ...marks };
        if (text) next[id] = text;
        else delete next[id];
        try {
            if (markStore) localStorage.setItem(markStore, JSON.stringify(next));
        } catch {
            // 存不了也沒關係，這次還是看得到
        }
        setMarkEdits({ key: markStore, marks: next });
    };

    // 兵力：自己每種棋子還剩幾顆；雙方各剩幾顆
    const lostCounts = useMemo(() => {
        const c = new Array<number>(13).fill(0);
        for (const t of view?.lost ?? []) c[t]++;
        return c;
    }, [view]);

    const reports = useMemo(() => (view ? view.log.map((_, i) => describeRecord(view, i)) : []), [view]);

    // ---------- 事件：開戰、對方佈好、逾時、交戰 ----------
    const onEvent = useCallback((e: BoardEvent, ctx: ShellContext<ArmyState>, lastOne: boolean) => {
        if (e.type === 'start') {
            playBoardSound('start');
            ctx.shout('開戰', 'gold');
            return true;
        }
        if (e.type === 'pass') {
            if (e.call === 'ready') {
                if (e.side !== ctx.mySide) {
                    playBoardSound('turn');
                    ctx.flash(ctx.spectating ? `${sideName(e.side ?? 0)}佈好陣了` : '對方已經佈好陣');
                }
            } else if (e.call === 'timeout') {
                playBoardSound('illegal');
                ctx.flash(e.side === ctx.mySide ? '你逾時了，這一步被跳過' : `${sideName(e.side ?? 0)}逾時，跳過這一步`);
            }
            return true;
        }
        if (e.type !== 'move') return false;
        playBoardSound(e.capture ? 'capture' : 'move');
        if (e.call === '奪旗') {
            setTimeout(() => ctx.shout('奪旗', 'gold'), 300);
            if (lastOne) speak('奪旗');
        } else if (e.call === '司令陣亡') {
            setTimeout(() => ctx.shout('司令陣亡・亮旗', 'pink', 'small'), 300);
            if (lastOne) speak('司令陣亡，亮旗');
        } else if (e.call && lastOne) {
            speak(e.call);
        }
        return true;
    }, []);

    // ---------- 狀態區 ----------
    const status = (ctx: ShellContext<ArmyState>): StatusView => {
        const end = state.end;
        if (!playing) {
            const main = !end || end.winner === null ? '和局' : spectating ? `${sideName(end.winner)}勝` : end.winner === mySide ? '你贏了' : '你輸了';
            return { main, sub: '雙方的棋子都已經翻開', counter: setupPhase ? undefined : `共 ${state.history.length} 步` };
        }
        if (setupPhase) {
            const deadline = armyDeadline(state);
            const left = deadline === null ? null : deadline - ctx.now;
            const countdown = left !== null && <div className={`ar-countdown ${left <= 15_000 ? 'is-low' : ''}`}>{mmss(left)}</div>;
            if (spectating) {
                return {
                    main: '雙方佈陣中',
                    sub: `紅方${state.pos.ready[0] ? '已佈好' : '佈陣中'}・黑方${state.pos.ready[1] ? '已佈好' : '佈陣中'}`,
                    extra: countdown,
                };
            }
            const oppReady = state.pos.ready[1 - mySide];
            if (myReady) {
                return { main: '已佈好陣', sub: oppReady ? '雙方都好了，準備開戰' : isBotId(state.seats[1 - mySide]?.id) ? '準備開戰' : '等對方佈陣…', extra: countdown };
            }
            return {
                main: '佈陣',
                sub: '點兩顆棋子互換位置，也可以拖曳',
                extra: (
                    <>
                        {countdown}
                        <div className="ar-tools">
                            <button
                                className="ar-tool"
                                disabled={ctx.busy}
                                onClick={() => {
                                    const n = (presetNo + 1) % PRESETS.length;
                                    setPresetNo(n);
                                    applySetup(ctx.actions, PRESETS[n].setup);
                                    ctx.flash(`推薦陣型：${PRESETS[n].name}`);
                                }}
                                title="依序套用幾種推薦陣型"
                            >
                                <Sparkles size={15} />推薦陣型
                            </button>
                            <button className="ar-tool" disabled={ctx.busy} onClick={() => applySetup(ctx.actions, randomSetup())} title="隨機排出一個合規定的陣型">
                                <Shuffle size={15} />隨機
                            </button>
                            <button className="ar-tool" disabled={ctx.busy || !shownSetup} onClick={() => shownSetup && applySetup(ctx.actions, flipSetup(shownSetup))} title="整個陣型左右翻過來">
                                <FlipHorizontal2 size={15} />左右對調
                            </button>
                            <button
                                className="ar-tool"
                                disabled={ctx.busy || !loadLastSetup() || loadLastSetup() === shownSetup}
                                onClick={() => {
                                    const last = loadLastSetup();
                                    if (last) applySetup(ctx.actions, last);
                                }}
                                title="套用你上一盤用過的陣型"
                            >
                                <History size={15} />上次的佈陣
                            </button>
                        </div>
                        <button
                            className="ar-ready mj-btn mj-btn-hu h-11 w-full mt-3 text-[16px] gap-1.5"
                            disabled={ctx.busy || !shownSetup}
                            onClick={() => {
                                const setup = shownSetup;
                                saveLastSetup(setup);
                                ctx.run(queue.current.then(() => ctx.actions.act((s, side, now) => lockSetup(s, side, setup, now))));
                            }}
                        >
                            <Check size={18} />佈好了
                        </button>
                        <div className="ar-rule-hints">
                            <b>軍旗</b>放大本營・<b>地雷</b>只能放最後兩排・<b>炸彈</b>不能放第一排・行營要空著
                        </div>
                    </>
                ),
            };
        }
        const hints: string[] = [];
        const warn = quietWarning(state.pos.quiet);
        if (warn) hints.push(warn);
        if (!spectating && state.pos.timeouts[mySide] > 0) hints.push(`你已經逾時 ${state.pos.timeouts[mySide]} 次（${MAX_TIMEOUTS} 次判負）`);
        const tags = ruleTags(state.pos.rules);
        const counter = `第 ${state.history.length + 1} 步・沒有交戰 ${state.pos.quiet}／${QUIET_LIMIT}`;
        const sub = tags.length ? `規則：${tags.join('・')}` : undefined;
        if (spectating) return { main: `${sideName(state.turn)}走棋`, sub: sub ?? '觀戰中：看不到雙方的棋子', counter, hints };
        if (ctx.myTurn) return { main: '輪到你走棋', sub: sub ?? `你是${sideName(mySide)}`, counter, hints };
        return { main: isBotId(state.seats[state.turn]?.id) ? '電腦思考中' : '等對方走棋', sub, counter, hints };
    };

    // ---------- 右邊：兵力表與戰報 ----------
    const sidePanel = () => (
        <ArmyReport
            reports={reports}
            setupPhase={setupPhase}
            mySide={spectating ? -1 : mySide}
            lostCounts={lostCounts}
            alive={view?.alive ?? [25, 25]}
        />
    );

    const seat = (side: number) => {
        const alive = view?.alive[side] ?? 25;
        const timeouts = state.pos.timeouts[side] ?? 0;
        const flagShown = !!view && view.flagAt[side] >= 0 && playing;
        return {
            label: `${sideName(side)}${side === 0 ? '・先走' : ''}`,
            token: <ArmyPiece side={side} type={FLAG} />,
            captured: setupPhase ? (
                <span className={`ar-setup-label ${state.pos.ready[side] ? 'is-ready' : ''}`}>{state.pos.ready[side] ? '已佈好陣' : '佈陣中…'}</span>
            ) : (
                <span className="text-[12px] font-bold text-[#cdbb95]">
                    剩 {alive} 顆棋子{timeouts > 0 ? `・逾時 ${timeouts}／${MAX_TIMEOUTS}` : ''}
                </span>
            ),
            alert: flagShown ? '軍旗已公開' : null,
        };
    };

    const offsetTop = (720 - BOARD_H) / 2;

    return (
        <BoardGameShell
            {...props}
            module={armyModule}
            title="陸軍棋"
            peek={cat}
            rules={ARMY_RULES}
            sideName={sideName}
            bottomSide={bottomSide}
            seat={seat}
            status={status}
            moves={[]}
            moveColors={[SIDE_DOT[0], SIDE_DOT[1]]}
            endText={end => armyEndText(end)}
            onEvent={onEvent}
            sidePanel={sidePanel}
            noTurn={setupPhase}
            canDraw={!setupPhase}
            extraControls={spectating ? (
                <button className="mj-icon-btn" onClick={() => setSpectatorFlip(f => !f)} title="換一邊看">
                    <RefreshCw size={17} />翻轉
                </button>
            ) : undefined}
            renderBoard={ctx => {
                return (
                    <div className="absolute" style={{ left: 0, top: offsetTop }}>
                        {needsDraft && (
                            <DraftStarter
                                gameId={gameId}
                                onStart={() => {
                                    const first = loadLastSetup() ?? PRESETS[0].setup;
                                    setDraftState({ game: gameId, setup: first });
                                    writeDraft(ctx.actions, first);
                                }}
                            />
                        )}
                        <ArmyBoard
                            mode={setupPhase ? 'setup' : 'play'}
                            flipped={flipped}
                            mySide={spectating ? -1 : mySide}
                            live={!ctx.busy && (setupPhase ? playing && !spectating && !myReady && !!shownSetup : ctx.myTurn)}
                            setup={setupPhase ? shownSetup : undefined}
                            view={view}
                            deduced={deduced}
                            marks={marks}
                            peek={peek}
                            onSwap={(i, j) => applySetup(ctx.actions, swapSetup(shownSetup, i, j))}
                            onMove={(from, to) => ctx.run(ctx.actions.move((s, side, now) => playArmy(s, side, from, to, now)))}
                            onMark={spectating ? undefined : onMark}
                            onIllegal={ctx.flash}
                        />
                    </div>
                );
            }}
        />
    );
}

/** 剛進佈陣、還沒有草稿：用上次的佈陣（沒有就用推薦陣型）開始，每一盤只做一次 */
function DraftStarter({ gameId, onStart }: { gameId: string; onStart: () => void }) {
    const done = useRef<string | null>(null);
    useEffect(() => {
        if (done.current === gameId) return;
        done.current = gameId;
        onStart();
    });
    return null;
}

/** 右邊面板：自己的兵力表、雙方剩幾顆、戰報 */
function ArmyReport({ reports, setupPhase, mySide, lostCounts, alive }: {
    reports: { public: string; private: string | null }[];
    setupPhase: boolean;
    mySide: number;
    lostCounts: number[];
    alive: number[];
}) {
    const scroller = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = scroller.current;
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }, [reports.length]);
    const last = reports.length - 1;
    return (
        <div data-zone="movelist" className="mj-panel rounded-2xl flex flex-col overflow-hidden h-full">
            <div className="bg-history-heading">
                <span><History size={17} />{mySide >= 0 && !setupPhase ? '兵力與戰報' : '戰報'}</span>
                <span className="text-[12px] font-bold text-[#cdbb95]">{setupPhase ? '' : `紅 ${alive[0]} 顆・黑 ${alive[1]} 顆`}</span>
            </div>
            {mySide >= 0 && !setupPhase && (
                <div className="ar-forces" data-zone="forces">
                    {FORCE_ORDER.map(t => {
                        const left = TYPE_COUNT[t] - lostCounts[t];
                        return (
                            <div key={t} className={`ar-force ${left <= 0 ? 'is-out' : ''}`} title={`${TYPE_NAME[t]}：還剩 ${left} 顆`}>
                                <ArmyPiece side={mySide} type={t} mini />
                                <span className="ar-force-count">×{left}</span>
                            </div>
                        );
                    })}
                </div>
            )}
            <div ref={scroller} className="flex-1 overflow-y-auto mj-scroll px-2 py-2">
                {reports.length === 0 && (
                    <div className="bg-empty-log">
                        <div className="ar-flags"><ArmyPiece side={0} type={FLAG} /><ArmyPiece side={1} type={FLAG} /></div>
                        {setupPhase ? '雙方佈好陣後就會開戰' : '等待第一步棋'}
                    </div>
                )}
                {reports.map((r, i) => (
                    <div key={i} className={`ar-report-row ${i === last ? 'is-last' : ''}`} data-step={i}>
                        <span className="ar-report-no">{i + 1}</span>
                        <span className={`ar-report-text ${r.public.includes('逾時') ? 'ar-report-skip' : ''}`}>
                            <i style={{ background: SIDE_DOT[i % 2] }} />
                            {r.public}
                        </span>
                        {r.private && <span className="ar-report-private">{r.private}</span>}
                    </div>
                ))}
            </div>
        </div>
    );
}
