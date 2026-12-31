import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BookOpen, DoorOpen, EyeOff, HeadphoneOff, Headphones, Mic, Moon, Send, Sun, Volume2, VolumeX } from 'lucide-react';
import { isMuted, setMuted, unlockAudio } from '../../../utils/gameAudio';
import { readStorage, writeStorage } from '../../../firebase/browser';
import {
    DEATH_TEXT, ROLE_NAME, canExplode, canSpeak, castVote, chatChannel, checkMarks, chooseOrder, claimCheck, currentSpeaker, endSpeech,
    explode, finishDeath, guardProtect, isAiSeat, isLegacyWerewolf, isSpeechPhase, isVotePhase, knownRole, orderPreview, phaseTitle,
    playerOf, portraitRole, seerCheck, seerClaimants, signup, speechLabel, statusText, timeline, viewerKind, voteWeight, witchAct, witchCanSave,
    withdraw, wolfConsensus, wolfPick, type WwChannel, type WwChat, type WwPlayer, type WwState, type WwViewer,
} from '..';
import { CHAT_MAX, sendWerewolfChat } from './commit';
import { useWerewolfController, type WwTurnView } from './useWerewolfController';
import { Confirm, RoleCard, WwResult, WwRules } from './WwModals';
import { RoleArt } from './RoleArt';
import { playWwSound } from './sound';
import { useWerewolfVoice } from './useWerewolfVoice';
import type { VoiceMesh, VoiceStatus } from './voice';
import { CatBadge } from '../../../components/Common/CatBadge';
import { useCatPeek } from '../../../components/Common/catPeek';
import './werewolf.css';

interface WerewolfGameProps {
    state: WwState;
    chat: WwChat[];
    connected?: boolean | null;
    serverOffset?: number;
    gameId: string;
    roomId: string;
    hostId: string;
    userId: string;
    spectating?: boolean;
    presentIds: string[];
    awayIds: string[];
    onLeave: () => void;
    onRestart: () => void;
    onBackToRoom: () => void;
}

const seatLabel = (s: WwState, id: string) => (id ? `${playerOf(s, id)?.seat ?? '?'} 號` : '');

export function WerewolfGame(props: WerewolfGameProps) {
    if (isLegacyWerewolf(props.state)) {
        return (
            <div className="club ww-root is-day grid place-items-center">
                <div className="panel ww-legacy">
                    <p>這一局狼人殺的版本已過期，請重新開局。</p>
                    <button className="btn gold" onClick={props.spectating ? props.onLeave : props.onBackToRoom}>離開牌局</button>
                </div>
            </div>
        );
    }
    return <Table {...props} />;
}

/** 倒數秒數：自己每 0.25 秒更新，牌桌其他部分不用跟著重畫 */
function Countdown({ turn, className, suffix = '', label }: { turn: WwTurnView; className: string; suffix?: string; label?: string }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(id);
    }, []);
    const left = Math.min(Math.ceil(turn.limitMs / 1000), Math.max(0, Math.ceil((turn.startedAt + turn.limitMs - now) / 1000)));
    return (
        <span className={`${className}${left <= 10 ? ' is-low' : ''}`} role={label ? 'timer' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
            {left}{suffix}
        </span>
    );
}

function Table(props: WerewolfGameProps) {
    const { state: s, chat, gameId, roomId, hostId, userId, spectating, presentIds, awayIds, onLeave, onRestart, onBackToRoom } = props;
    const seatedMe = !spectating && presentIds.includes(userId) ? playerOf(s, userId) : undefined;
    const viewer: string | undefined = seatedMe && !seatedMe.botControl ? userId : undefined;
    const me = viewer ? seatedMe : undefined;
    const connected = props.connected !== false;
    const { turn, act } = useWerewolfController({
        state: s, gameId, roomId, hostId, userId: viewer, connected, serverOffset: props.serverOffset ?? 0, presentIds, awayIds,
    });
    const kind = viewerKind(s, viewer);
    // 貓哥透視（人馬王）：活著也用上帝視角看身分、夜晚行動、狼人和出局者頻道、即時投票；
    // 只改這台瀏覽器的畫面，能做的動作和發言頻道不變
    const cat = useCatPeek(userId);
    const eye = cat.on ? undefined : viewer;
    const seeKind: WwViewer = cat.on ? 'god' : kind;
    const [pick, setPickState] = useState({ key: '', id: '' });
    const picked = pick.key === turn?.key ? pick.id : '';
    const setPick = (id: string) => setPickState({ key: turn?.key ?? '', id });
    const [modal, setModal] = useState<'rules' | 'exit' | 'role' | 'explode' | null>(() =>
        me && (s.phase === 'intro' || readStorage('sessionStorage', 'ww_seen') !== gameId) ? 'role' : null);
    const [hideRole, setHideRole] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [resultHidden, setResultHidden] = useState(false);
    const [muted, setMute] = useState(isMuted);

    // 語音：輪到發言（或遺言）的人按住說話；每個人只聽得到現在可以發言的人
    const [voiceOn, setVoiceOn] = useState(() => readStorage('localStorage', 'ww_voice') !== 'off');
    const voiceUser = viewer ?? (seatedMe ? undefined : userId);
    const { mesh: voice, status: voiceStatus } = useWerewolfVoice(gameId, voiceUser, !!viewer, voiceOn && connected && s.phase !== 'ended');
    const audibleKey = s.players.filter(p => canSpeak(s, p.id)).map(p => p.id).join('|');
    useEffect(() => { voice?.setAudible(audibleKey ? audibleKey.split('|') : []); }, [voice, audibleKey]);
    const canTalk = !!me && !!voice && canSpeak(s, me.id);
    useEffect(() => { if (!canTalk) voice?.releaseMic(); }, [canTalk, voice]);
    useEffect(() => {
        if (!voice) return;
        // 切到別的 App 或分頁：放開按鈕
        const hidden = () => { if (document.hidden) voice.hush(); };
        document.addEventListener('visibilitychange', hidden);
        return () => document.removeEventListener('visibilitychange', hidden);
    }, [voice]);
    const talking = voiceStatus.talking.filter(id => canSpeak(s, id));
    const toggleVoice = () => {
        writeStorage('localStorage', 'ww_voice', voiceOn ? 'off' : 'on');
        setVoiceOn(!voiceOn);
    };

    const send = (task: Promise<WwState | null>, after?: () => void) => {
        setBusy(true);
        setMessage('');
        task.then(next => {
            if (!next) setMessage('局面已經更新，請再確認一次');
            else after?.();
        }).catch(() => setMessage('動作沒有送出，請再試一次')).finally(() => setBusy(false));
    };

    // 音效：天黑、天亮、有人出局、輪到自己
    const prev = useRef(s);
    const myTurn = !!viewer && !!turn?.actors.includes(viewer);
    useEffect(() => {
        const before = prev.current;
        prev.current = s;
        if (before === s) return;
        if (s.phase === 'night' && before.phase !== 'night') playWwSound('night');
        else if (before.phase === 'night' && s.phase !== 'night') playWwSound('day');
        const died = s.players.filter(p => !p.alive).length > before.players.filter(p => !p.alive).length;
        if (died && s.phase !== 'night') playWwSound('death');
    }, [s]);
    const turnKey = turn?.key;
    useEffect(() => {
        if (myTurn) playWwSound('turn');
    }, [myTurn, turnKey]);

    const items = useMemo(() => timeline(s, chat, eye), [s, chat, eye]);
    const marks = useMemo(() => checkMarks(s, eye), [s, eye]);
    const claimants = useMemo(() => seerClaimants(s), [s]);
    const half = Math.ceil(s.players.length / 2);
    const selectable = selectableFor(s, me, turn);
    const ended = s.phase === 'ended';
    const night = s.phase === 'night' || s.phase === 'intro';
    const solo = !presentIds.some(id => id !== userId && s.players.some(p => p.id === id));
    const exit = viewer || seatedMe ? onBackToRoom : onLeave;

    const seat = (p: WwPlayer) => (
        <Seat key={p.id} s={s} p={p} viewer={viewer} eye={eye} peek={cat.on} kind={seeKind} turn={turn} marks={marks} claimant={claimants.includes(p.id)}
            present={presentIds.includes(p.id)} away={awayIds.includes(p.id)} selectable={selectable.includes(p.id)} selected={picked === p.id}
            talking={talking.includes(p.id)} concealed={hideRole && p.id === viewer} onPick={() => setPick(picked === p.id ? '' : p.id)} />
    );

    return (
        <div className={`club ww-root ${night ? 'is-night' : 'is-day'}`} data-phase={s.phase}
            onPointerDown={() => { unlockAudio(); if (voiceStatus.blocked) voice?.resume(); }}>
            <header className="ww-top">
                <div className="row ww-tools">
                    <CatBadge peek={cat} />
                    <button className="btn" onClick={() => (ended ? exit() : setModal('exit'))}><DoorOpen size={17} /><span className="ww-label">離開</span></button>
                    <button className="btn" onClick={() => setModal('rules')}><BookOpen size={17} /><span className="ww-label">規則</span></button>
                    <button className="btn icon-btn" aria-label={muted ? '開啟音效' : '關閉音效'} aria-pressed={!muted}
                        onClick={() => { setMuted(!muted); setMute(!muted); }}>{muted ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
                    <button className={`btn icon-btn ww-voice${voiceOn ? ' is-on' : ''}`} aria-pressed={voiceOn} onClick={toggleVoice}
                        data-voice-connected={voiceStatus.connected} data-voice-expected={voiceStatus.expected}
                        aria-label={voiceOn ? `語音開啟中（已連線 ${voiceStatus.connected}/${voiceStatus.expected} 人），點一下關閉` : '語音已關閉，點一下開啟'}
                        title={voiceOn ? `語音：已連線 ${voiceStatus.connected}/${voiceStatus.expected} 人` : '語音已關閉'}>
                        {voiceOn ? <Headphones size={18} /> : <HeadphoneOff size={18} />}
                        {voiceOn && voiceStatus.expected > 0 && (
                            <small className={`ww-voice-count${voiceStatus.connected < voiceStatus.expected ? ' is-partial' : ''}`} aria-hidden>
                                {voiceStatus.connected}/{voiceStatus.expected}
                            </small>
                        )}
                    </button>
                </div>
                <div className="ww-title" aria-live="polite">
                    <b>{night ? <Moon size={17} /> : <Sun size={17} />}{phaseTitle(s)}</b>
                    <span>{statusText(s)}</span>
                </div>
                <div className="row ww-me">
                    {turn?.limitMs ? <Countdown turn={turn} className="ww-timer" suffix="s" label="剩餘秒數" /> : null}
                    {me ? (
                        <button className={`ww-rolechip role-${hideRole ? 'hidden' : me.role}`} onClick={() => setHideRole(!hideRole)}
                            aria-label={hideRole ? '顯示身分' : '隱藏身分'} title={hideRole ? '顯示身分' : '隱藏身分'}>
                            {hideRole ? <EyeOff size={15} /> : <RoleArt role={me.role} className="ww-chip-art" />}
                            {me.seat} 號 · {hideRole ? '身分已隱藏' : ROLE_NAME[me.role]}{!me.alive && ' · 已出局'}
                        </button>
                    ) : <span className="ww-rolechip role-god">{seatedMe ? '電腦接手中' : '觀戰中'} · 上帝視角</span>}
                </div>
            </header>
            <main className="ww-main">
                <section className="ww-seats" aria-label="座位">{s.players.slice(0, half).map(seat)}</section>
                <section className="ww-center">
                    <Timeline s={s} items={items} viewer={viewer} />
                    <div className="ww-panel panel" data-zone="actions" aria-live="polite">
                        <Panel s={s} me={me} kind={kind} turn={turn} picked={picked} busy={busy} send={send} act={act}
                            talk={canTalk && voice ? <TalkButton mesh={voice} status={voiceStatus} /> : null} onExplode={() => setModal('explode')} />
                        {message && <p className="ww-msg" role="alert">{message}</p>}
                        {voiceStatus.blocked && (
                            <button className="btn ww-voice-resume" onClick={() => voice?.resume()}><Volume2 size={17} />瀏覽器暫停了語音，點這裡收聽</button>
                        )}
                        {voiceStatus.failed > 0 && <p className="ww-sub">有 {voiceStatus.failed} 人的語音連不上（可能是網路限制），可以改用打字。</p>}
                    </div>
                    <Composer s={s} gameId={gameId} from={viewer ?? (seatedMe ? '' : userId)} me={me} busy={busy} act={act} send={send} />
                </section>
                <section className="ww-seats" aria-label="座位">{s.players.slice(half).map(seat)}</section>
            </main>
            {modal === 'role' && me && <RoleCard state={s} me={me} onClose={() => { writeStorage('sessionStorage', 'ww_seen', gameId); setModal(null); }} />}
            {modal === 'rules' && <WwRules state={s} onClose={() => setModal(null)} />}
            {modal === 'exit' && (
                <Confirm title={viewer ? '要離開牌局嗎？' : '要離開觀戰嗎？'} cancel={viewer ? '繼續玩' : '繼續觀戰'} confirm="離開"
                    text={!viewer ? '你將回到大廳，這一局會繼續進行。' : solo ? '你是最後一位真人玩家，離開後這一局就結束了。' : '離開後由電腦接手你的座位和身分。'}
                    onCancel={() => setModal(null)} onConfirm={() => { setModal(null); onLeave(); }} />
            )}
            {modal === 'explode' && (
                <Confirm title="確定要自爆嗎？" danger cancel="取消" confirm="自爆"
                    text="你會立刻出局並公開狼人身分，沒有遺言，今天直接進入黑夜。"
                    onCancel={() => setModal(null)} onConfirm={() => { setModal(null); send(act((st, id) => explode(st, id), false)); }} />
            )}
            {ended && !resultHidden && (
                <WwResult state={s} viewer={viewer ?? seatedMe?.id} canRestart={!!viewer && hostId === viewer} waitingHost={!!viewer && hostId !== viewer}
                    onRestart={onRestart} onBack={exit} backLabel={viewer || seatedMe ? '回到房間' : '離開觀戰'} onHide={() => setResultHidden(true)} />
            )}
            {ended && resultHidden && <button className="btn gold ww-show-result" onClick={() => setResultHidden(false)}>查看結果</button>}
        </div>
    );
}

/** 目前可以點選的座位（選刀口、查驗、守護、毒藥、投票） */
function selectableFor(s: WwState, me: WwPlayer | undefined, turn: WwTurnView | null): string[] {
    if (!me?.alive || !turn) return [];
    const alive = s.players.filter(p => p.alive).map(p => p.id);
    if (s.phase === 'night' && s.night.stage === 'act') {
        if (me.role === 'wolf') return alive;
        if (me.role === 'seer' && !s.night.seerDone) return alive.filter(id => id !== me.id);
        if (me.role === 'guard' && !s.night.guardDone) return alive.filter(id => id !== s.lastGuard);
    }
    if (s.phase === 'night' && s.night.stage === 'witch' && me.role === 'witch' && !s.night.witchDone && s.poison) return alive.filter(id => id !== me.id);
    if (isVotePhase(s.phase) && s.voters.includes(me.id)) return s.targets.filter(id => id !== me.id);
    return [];
}

function Seat({ s, p, viewer, eye, peek, kind, turn, marks, claimant, present, away, selectable, selected, talking, concealed, onPick }: {
    s: WwState; p: WwPlayer; viewer?: string; eye?: string; peek: boolean; kind: WwViewer; turn: WwTurnView | null; marks: Map<string, boolean>; claimant: boolean;
    present: boolean; away: boolean; selectable: boolean; selected: boolean; talking: boolean; concealed: boolean; onPick: () => void;
}) {
    // 知道這個人的身分才翻開角色圖；沒翻開的是牌背和座位號碼（eye 是看的角度：貓哥透視時是上帝視角）
    const role = concealed ? null : knownRole(s, eye, p);
    const art = concealed ? null : portraitRole(s, eye, p);
    const mine = p.id === viewer;
    const day = s.phase !== 'night' && s.phase !== 'intro';
    const active = day && !!turn?.actors.includes(p.id) && !isVotePhase(s.phase) && s.phase !== 'sheriff_signup';
    const speaking = currentSpeaker(s) === p.id || (s.phase === 'death' && s.deaths[0]?.id === p.id);
    const check = marks.get(p.id);
    const wolfView = kind !== 'player' && s.phase === 'night' && s.night.stage === 'act';
    const knives = wolfView ? s.players.filter(w => w.alive && w.role === 'wolf' && w.wolfPick === p.id).length : 0;
    const voting = isVotePhase(s.phase) && s.voters.includes(p.id);
    const election = s.phase.startsWith('sheriff_');
    const cause = !p.alive ? (kind === 'god' || ['vote', 'shot', 'explode'].includes(p.deathCause) ? DEATH_TEXT[p.deathCause] : '夜晚出局') : '';
    const status = isAiSeat(p) ? (p.botControl ? '電腦接手' : '電腦') : !present ? '已離開' : away ? '離線' : '';
    const cls = ['ww-seat', p.alive ? '' : 'is-dead', mine ? 'is-me' : '', speaking ? 'is-speaking' : '', talking ? 'is-talking' : '',
        selectable ? 'is-selectable' : '',
        selected ? 'is-selected' : '', role === 'wolf' && !mine && kind === 'wolf' ? 'is-mate' : ''].filter(Boolean).join(' ');
    return (
        <button type="button" className={cls} disabled={!selectable} onClick={onPick} data-seat={p.seat}
            aria-pressed={selectable ? selected : undefined}
            aria-label={`${p.seat} 號 ${p.name}${art ? `（${ROLE_NAME[art]}）` : ''}${selectable ? '，點選選擇' : ''}`}>
            {art ? (
                <span className="ww-card" title={ROLE_NAME[art]}>
                    <RoleArt role={art} />
                    <b className="ww-card-no">{p.seat}</b>
                </span>
            ) : <span className="ww-card is-back">{p.seat}</span>}
            <span className="ww-who">
                <b>{p.name}{mine && '（你）'}</b>
                <span className="ww-tags">
                    {talking && <i className="t-talk"><Mic size={11} />說話中</i>}
                    {s.sheriff === p.id && <i className="t-sheriff">警長</i>}
                    {role && <i className={`t-role role-${role}`}>{ROLE_NAME[role]}{p.role === 'idiot' && p.revealed ? '（翻牌）' : ''}</i>}
                    {check !== undefined && <i className={check ? 't-kill' : 't-gold'}>{check ? '查殺' : '金水'}</i>}
                    {claimant && <i className="t-claim">自稱預言家</i>}
                    {election && p.signup === 'run' && <i className={p.candidate ? 't-run' : 't-quit'}>{p.candidate ? '上警' : '退水'}</i>}
                    {(s.phase === 'pk_speech' || s.phase === 'pk_vote' || s.phase === 'sheriff_pk_speech' || s.phase === 'sheriff_pk_vote') && s.targets.includes(p.id) && <i className="t-pk">PK</i>}
                    {voting && (peek && p.vote
                        ? <i className="t-done t-peekvote" data-peek-vote={p.vote}>{p.vote === '-' ? '棄票' : `投 ${seatLabel(s, p.vote)}`}</i>
                        : <i className={p.vote ? 't-done' : 't-wait'}>{p.vote ? '已投票' : '投票中'}</i>)}
                    {knives > 0 && <i className="t-kill">刀 ×{knives}</i>}
                    {wolfView && p.role === 'wolf' && p.alive && p.wolfPick && <i className="t-wolfpick">→ {p.wolfPick === '-' ? '空刀' : seatLabel(s, p.wolfPick)}</i>}
                    {status && <i className="t-status">{status}</i>}
                    {cause && <i className="t-dead">{cause}</i>}
                </span>
            </span>
            {active && turn?.limitMs ? <Countdown turn={turn} className="ww-seat-timer" /> : null}
        </button>
    );
}

function Timeline({ s, items, viewer }: { s: WwState; items: ReturnType<typeof timeline>; viewer?: string }) {
    const box = useRef<HTMLDivElement>(null);
    /** 停在最底下時，新的紀錄進來（包括插在中間的聊天、下方面板變高）都保持看得到最新一筆；往上捲就不打擾 */
    const stick = useRef(true);
    useLayoutEffect(() => {
        const el = box.current;
        if (el && stick.current) el.scrollTop = el.scrollHeight;
    });
    return (
        <div className="ww-log panel" ref={box} role="log" aria-label="遊戲紀錄"
            onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
            {items.map(item => {
                if (item.kind === 'log') {
                    const e = item.entry;
                    if (e.type === 'say') return <Bubble key={item.key} s={s} from={e.player} text={e.text} mine={false} />;
                    const cls = e.type === 'night' ? 'is-night' : e.type === 'dawn' ? 'is-dawn' : e.type === 'speak' || e.type === 'words' ? 'is-turn'
                        : e.scope ? `is-${e.scope}` : e.type === 'claim' ? 'is-claim' : e.type === 'end' ? 'is-end' : '';
                    return <div key={item.key} className={`ww-sys ${cls}`}>{item.text}</div>;
                }
                const c = item.chat;
                return <Bubble key={item.key} s={s} from={c.from} text={c.text} channel={c.channel} mine={c.from === viewer} />;
            })}
        </div>
    );
}

function Bubble({ s, from, text, channel, mine }: { s: WwState; from: string; text: string; channel?: WwChannel; mine: boolean }) {
    const p = playerOf(s, from);
    return (
        <div className={`ww-bubble ${mine ? 'is-mine' : ''} ${channel && channel !== 'public' ? `ch-${channel}` : ''}`}>
            <small>
                {p ? `${p.seat} 號 ${p.name}` : `觀眾 ${from}`}
                {channel === 'wolf' && ' · 狼人頻道'}{channel === 'dead' && ' · 亡者頻道'}
            </small>
            <div>{text}</div>
        </div>
    );
}

type Act = (action: (s: WwState, me: string) => WwState | null, strict?: boolean) => Promise<WwState | null>;

/** 依現在的階段和自己的身分，顯示要做的事 */
function Panel({ s, me, kind, turn, picked, busy, send, act, talk, onExplode }: {
    s: WwState; me?: WwPlayer; kind: WwViewer; turn: WwTurnView | null; picked: string; busy: boolean;
    send: (task: Promise<WwState | null>, after?: () => void) => void; act: Act; talk: ReactNode; onExplode: () => void;
}) {
    const mine = !!me && !!turn?.actors.includes(me.id);
    const label = (id: string) => seatLabel(s, id);
    const explodeBtn = me && canExplode(s, me.id) && <button className="btn ww-danger" disabled={busy} onClick={onExplode}>自爆</button>;
    const hint = (text: string) => <p className="ww-hint">{text}</p>;

    if (s.phase === 'ended') return hint('遊戲結束。');
    if (!me) return hint(kind === 'god' ? '你正在觀戰（上帝視角），看得到所有人的身分和夜晚行動。' : '觀戰中');
    if (!me.alive) {
        const task = s.phase === 'death' ? s.deaths[0] : undefined;
        if (task?.id === me.id && mine) return <DeathPanel s={s} me={me} busy={busy} send={send} act={act} talk={talk} />;
        return hint(`你已出局（${me.deathCause ? DEATH_TEXT[me.deathCause] : ''}）。現在是上帝視角，可以在亡者頻道聊天。`);
    }
    if (s.phase === 'intro') return hint(`你是 ${me.seat} 號，身分是「${ROLE_NAME[me.role]}」。馬上就要天黑了。`);

    if (s.phase === 'night') {
        if (s.night.stage === 'act' && me.role === 'wolf') {
            const mates = s.players.filter(p => p.alive && p.role === 'wolf' && p.id !== me.id);
            const consensus = wolfConsensus(s);
            return (
                <div className="ww-act">
                    <p className="ww-hint">狼人請睜眼：點選座位選擇今晚要擊殺的人，也可以空刀。隊友都選好、其他神職行動完就鎖定。</p>
                    <p className="ww-sub">
                        {mates.length ? `隊友：${mates.map(m => `${m.seat} 號${m.wolfPick ? `→${m.wolfPick === '-' ? '空刀' : label(m.wolfPick)}` : '（還沒選）'}`).join('、')}` : '你是唯一的狼人。'}
                        {me.wolfPick && ` · 你選了${me.wolfPick === '-' ? '空刀' : label(me.wolfPick)}，目前刀口：${consensus ? label(consensus) : '空刀'}`}
                    </p>
                    <div className="row ww-buttons">
                        <button className="btn gold" disabled={busy || !picked} onClick={() => send(act((st, id) => wolfPick(st, id, picked)))}>
                            {picked ? `擊殺 ${label(picked)}` : '先點選目標'}</button>
                        <button className="btn" disabled={busy} onClick={() => send(act((st, id) => wolfPick(st, id, '')))}>空刀</button>
                    </div>
                </div>
            );
        }
        if (s.night.stage === 'act' && me.role === 'seer') {
            const today = s.checks.find(c => c.day === s.day);
            if (s.night.seerDone) return hint(today ? `查驗結果：${label(today.target)} 是${today.wolf ? '狼人' : '好人'}。` : '今晚沒有查驗。');
            return (
                <div className="ww-act">
                    <p className="ww-hint">預言家請睜眼：點選一位玩家查驗他的身分。</p>
                    <div className="row ww-buttons">
                        <button className="btn gold" disabled={busy || !picked} onClick={() => send(act((st, id) => seerCheck(st, id, picked)))}>
                            {picked ? `查驗 ${label(picked)}` : '先點選目標'}</button>
                    </div>
                </div>
            );
        }
        if (s.night.stage === 'act' && me.role === 'guard') {
            if (s.night.guardDone) return hint(s.night.guardTarget ? `今晚守護 ${label(s.night.guardTarget)}。` : '今晚空守。');
            return (
                <div className="ww-act">
                    <p className="ww-hint">守衛請睜眼：點選今晚要守護的人（可以守自己，不能連續兩晚守同一人{s.lastGuard ? `；昨晚守 ${label(s.lastGuard)}` : ''}）。</p>
                    <div className="row ww-buttons">
                        <button className="btn gold" disabled={busy || !picked} onClick={() => send(act((st, id) => guardProtect(st, id, picked)))}>
                            {picked ? `守護 ${label(picked)}` : '先點選目標'}</button>
                        <button className="btn" disabled={busy} onClick={() => send(act((st, id) => guardProtect(st, id, '')))}>空守</button>
                    </div>
                </div>
            );
        }
        if (s.night.stage === 'witch' && me.role === 'witch' && !s.night.witchDone) {
            const canSave = witchCanSave(s, me.id);
            const info = !s.antidote ? '解藥已經用掉，看不到今晚的刀口。'
                : s.night.kill ? `今晚 ${label(s.night.kill)} 被殺了${s.night.kill === me.id ? '（是你自己）' : ''}。` : '今晚沒有人被殺。';
            return (
                <div className="ww-act">
                    <p className="ww-hint">女巫請睜眼：{info}{s.antidote && s.night.kill && !canSave && '（依本局規則不能自救）'}</p>
                    <p className="ww-sub">解藥{s.antidote ? '還在' : '已用'} · 毒藥{s.poison ? '還在（點選座位選擇要毒的人）' : '已用'} · 同一晚只能用一瓶</p>
                    <div className="row ww-buttons">
                        {canSave && <button className="btn jade" disabled={busy} onClick={() => send(act((st, id) => witchAct(st, id, true, '')))}>用解藥救 {label(s.night.kill)}</button>}
                        {s.poison && <button className="btn ww-danger" disabled={busy || !picked} onClick={() => send(act((st, id) => witchAct(st, id, false, picked)))}>
                            {picked ? `毒 ${label(picked)}` : '毒藥：先點選目標'}</button>}
                        <button className="btn" disabled={busy} onClick={() => send(act((st, id) => witchAct(st, id, false, '')))}>都不用</button>
                    </div>
                </div>
            );
        }
        if (s.night.stage === 'witch' && me.role === 'witch') return hint('你已經做好決定，等待天亮。');
        if (me.role === 'wolf') return hint('狼隊已經決定，等待天亮。');
        return hint('天黑請閉眼，等待天亮…');
    }

    if (s.phase === 'sheriff_signup') {
        return (
            <div className="ww-act">
                <p className="ww-hint">{me.signup ? `你選擇${me.signup === 'run' ? '上警' : '不上警'}，等其他人決定（還可以改）。` : '要競選警長嗎？上警的人輪流發言，由警下的人投票。'}</p>
                <div className="row ww-buttons">
                    <button className={`btn ${me.signup === 'run' ? 'jade' : 'gold'}`} disabled={busy} onClick={() => send(act((st, id) => signup(st, id, true)))}>上警</button>
                    <button className="btn" disabled={busy} onClick={() => send(act((st, id) => signup(st, id, false)))}>不上警</button>
                    {explodeBtn}
                </div>
            </div>
        );
    }

    if (isSpeechPhase(s.phase)) {
        const speaking = currentSpeaker(s) === me.id;
        const election = s.phase === 'sheriff_speech' || s.phase === 'sheriff_pk_speech';
        const canQuit = election && me.candidate;
        return (
            <div className="ww-act">
                <p className="ww-hint">{!speaking ? statusText(s)
                    : talk ? `輪到你${speechLabel(s)}：按住「按住說話」用語音，或在下方打字，說完按「結束發言」。`
                        : `輪到你${speechLabel(s)}：可以在下方打字，說完按「結束發言」。`}</p>
                <div className="row ww-buttons">
                    {speaking && talk}
                    {speaking && <button className="btn gold" disabled={busy} onClick={() => send(act((st, id) => endSpeech(st, id)))}>結束發言</button>}
                    {canQuit && <button className="btn" disabled={busy} onClick={() => send(act((st, id) => withdraw(st, id), false))}>退水</button>}
                    {explodeBtn}
                </div>
            </div>
        );
    }

    if (isVotePhase(s.phase)) {
        const sheriffVote = s.phase.startsWith('sheriff');
        if (!s.voters.includes(me.id)) {
            return hint(sheriffVote ? '你在警上，等待警下的玩家投票。' : s.targets.includes(me.id) ? '你在 PK 台上，等待其他人投票。' : '你不能投票（翻牌的白痴），等待開票。');
        }
        const weight = voteWeight(s, me.id);
        return (
            <div className="ww-act">
                <p className="ww-hint">{sheriffVote ? '選出警長：' : '放逐投票：'}點選座位投票，也可以棄票。{weight > 1 && '你是警長，這一票算 1.5 票。'}
                    {me.vote && ` 你已${me.vote === '-' ? '棄票' : `投給 ${label(me.vote)}`}，開票前可以改。`}</p>
                <div className="row ww-buttons">
                    <button className="btn gold" disabled={busy || !picked} onClick={() => send(act((st, id) => castVote(st, id, picked)))}>
                        {picked ? `投給 ${label(picked)}` : '先點選座位'}</button>
                    <button className="btn" disabled={busy} onClick={() => send(act((st, id) => castVote(st, id, '')))}>棄票</button>
                </div>
            </div>
        );
    }

    if (s.phase === 'order') {
        if (s.sheriff !== me.id) return <div className="ww-act">{hint(statusText(s))}<div className="row ww-buttons">{explodeBtn}</div></div>;
        const right = orderPreview(s, 1);
        const left = orderPreview(s, -1);
        return (
            <div className="ww-act">
                <p className="ww-hint">你是警長，請決定發言順序，你最後發言（歸票）。</p>
                <div className="row ww-buttons">
                    <button className="btn gold" disabled={busy} onClick={() => send(act((st, id) => chooseOrder(st, id, 1)))}>從 {label(right)} 開始（號碼往上）</button>
                    <button className="btn gold" disabled={busy} onClick={() => send(act((st, id) => chooseOrder(st, id, -1)))}>從 {label(left)} 開始（號碼往下）</button>
                    {explodeBtn}
                </div>
            </div>
        );
    }

    if (s.phase === 'death') return hint(statusText(s));
    return hint(statusText(s));
}

/** 自己出局時：獵人開槍、警長移交警徽、發表遺言 */
function DeathPanel({ s, me, busy, send, act, talk }: {
    s: WwState; me: WwPlayer; busy: boolean; send: (task: Promise<WwState | null>) => void; act: Act; talk: ReactNode;
}) {
    const task = s.deaths[0];
    const [shoot, setShoot] = useState('');
    const [badge, setBadge] = useState('');
    const living = s.players.filter(p => p.alive && p.id !== me.id);
    return (
        <div className="ww-act">
            <p className="ww-hint">你出局了（{DEATH_TEXT[me.deathCause] ?? ''}）。
                {!task.words ? '這次沒有遺言。' : talk ? '請發表遺言：按住「按住說話」用語音，或在下方打字。' : '請發表遺言（可以在下方打字）。'}</p>
            {task.words && talk && <div className="row ww-buttons">{talk}</div>}
            <div className="row ww-buttons ww-death">
                {task.shoot && (
                    <label>你是獵人，可以開槍
                        <select value={shoot} onChange={e => setShoot(e.target.value)}>
                            <option value="">不開槍</option>
                            {living.map(p => <option key={p.id} value={p.id}>帶走 {p.seat} 號 {p.name}</option>)}
                        </select>
                    </label>
                )}
                {task.badge && s.sheriff === me.id && (
                    <label>移交警徽
                        <select value={badge} onChange={e => setBadge(e.target.value)}>
                            <option value="">撕掉警徽</option>
                            {living.filter(p => p.id !== shoot && !(p.role === 'idiot' && p.revealed)).map(p => <option key={p.id} value={p.id}>交給 {p.seat} 號 {p.name}</option>)}
                        </select>
                    </label>
                )}
                <button className="btn gold" disabled={busy} onClick={() => send(act((st, id) => finishDeath(st, id, { shoot, badge: badge === shoot ? '' : badge })))}>
                    {task.words ? '結束遺言' : '完成'}</button>
            </div>
        </div>
    );
}

/** 按住說話：按下才接上麥克風，放開就停止；第一次會詢問麥克風權限 */
function TalkButton({ mesh, status }: { mesh: VoiceMesh; status: VoiceStatus }) {
    const holding = useRef(false);
    const [held, setHeld] = useState(false);
    const down = () => {
        if (holding.current) return;
        holding.current = true;
        setHeld(true);
        void mesh.talk();
    };
    const up = () => {
        if (!holding.current) return;
        holding.current = false;
        setHeld(false);
        mesh.hush();
    };
    const live = held && status.mic === 'on';
    return (
        <>
            <button type="button" className={`btn ww-talk${live ? ' is-live' : ''}`} aria-pressed={held}
                onPointerDown={e => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    down();
                }}
                onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onBlur={up}
                onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); down(); } }}
                onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); up(); } }}
                onContextMenu={e => e.preventDefault()}>
                <Mic size={18} />{status.mic === 'asking' ? '等待麥克風權限…' : live ? '說話中，放開結束' : '按住說話'}
            </button>
            {status.mic === 'denied' && <p className="ww-msg" role="alert">沒有麥克風權限：請在瀏覽器的網站設定允許麥克風，或改用打字。</p>}
            {status.mic === 'error' && <p className="ww-msg" role="alert">找不到可以用的麥克風，請改用打字。</p>}
        </>
    );
}

/** 打字發言：輪到自己（公開）、狼人夜晚（狼人頻道）、出局和觀戰（亡者頻道）；發言時可以報查驗 */
function Composer({ s, gameId, from, me, busy, act, send }: {
    s: WwState; gameId: string; from: string; me?: WwPlayer; busy: boolean; act: Act;
    send: (task: Promise<WwState | null>) => void;
}) {
    const speaking = !!me && canSpeak(s, me.id);
    const channel = from ? chatChannel(s, me?.id) : null;
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [claim, setClaim] = useState<{ target: string; wolf: boolean } | null>(null);
    if (!channel) return null;
    const placeholder = channel === 'public' ? '輸入發言內容，Enter 送出' : channel === 'wolf' ? '狼人頻道：和隊友討論（好人看不到）' : '亡者頻道：只有出局的人和觀戰者看得到';
    const others = s.players.filter(p => p.id !== me?.id);
    return (
        <div className={`ww-compose ch-${channel}`}>
            <form className="row" onSubmit={e => {
                e.preventDefault();
                if (!text.trim() || sending) return;
                setSending(true);
                sendWerewolfChat(gameId, s, from, channel, text).then(() => setText(''))
                    .catch(err => console.error('送出發言失敗', err)).finally(() => setSending(false));
            }}>
                <input value={text} maxLength={CHAT_MAX} onChange={e => setText(e.target.value)} placeholder={placeholder} aria-label="發言內容" />
                <button className="btn jade icon-btn" aria-label="送出發言" disabled={!text.trim() || sending}><Send size={18} /></button>
            </form>
            {speaking && (claim ? (
                <div className="row ww-claim">
                    <select aria-label="查驗對象" value={claim.target} onChange={e => setClaim({ ...claim, target: e.target.value })}>
                        <option value="">選擇座位</option>
                        {others.map(p => <option key={p.id} value={p.id}>{p.seat} 號 {p.name}</option>)}
                    </select>
                    <select aria-label="查驗結果" value={claim.wolf ? 'wolf' : 'good'} onChange={e => setClaim({ ...claim, wolf: e.target.value === 'wolf' })}>
                        <option value="good">好人（金水）</option>
                        <option value="wolf">狼人（查殺）</option>
                    </select>
                    <button className="btn gold" disabled={busy || !claim.target}
                        onClick={() => send(act((st, id) => claimCheck(st, id, claim.target, claim.wolf), false).then(r => { if (r) setClaim(null); return r; }))}>宣稱</button>
                    <button className="btn" onClick={() => setClaim(null)}>取消</button>
                </div>
            ) : <button className="btn ww-claim-open" onClick={() => setClaim({ target: '', wolf: false })}>報查驗（自稱預言家）</button>)}
        </div>
    );
}
