import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Crosshair, Eye, Flag, Move, Sparkles, UsersRound, Volume2, VolumeX, Zap } from 'lucide-react';
import { Modal } from '../../components/Common/Club';
import { CatBadge } from '../../components/Common/CatBadge';
import { useCatPeek } from '../../components/Common/catPeek';
import { writeStorage } from '../../firebase/browser';
import { isMuted, setMuted, unlockAudio } from '../../utils/gameAudio';
import { groupOf, onEight, type PoolState } from './game';
import { canPlace, guide, H, R, W, type Ball, type Point } from './physics';
import { canClaimWin, readAim, type Action, type Aim } from './match';
import { PoolTable, PoolBall } from './PoolTable';
import { usePlayback } from './playback';
import { poolBot, type Shot as BotShot } from './bot';
import './pool.css';

interface Props {
    gameId?: string;
    state: PoolState;
    seat: number;
    bot: boolean;
    away: number;
    spectators: number;
    connected: boolean;
    offset: number;
    local?: 'duo' | 'solo';
    send: (action: Action) => Promise<boolean>;
    remote?: Aim;
    preview?: (aim: Aim) => void;
    exit: () => void;
    back: () => void;
    switchMode?: () => void;
    /** 登入的玩家（人馬王點貓哥可以開提示）；單機練習沒有 */
    userId?: string;
}

function Score({s, index, active, seat, balls, away}: {
    s: PoolState; index: number; active: boolean; seat: number; balls: Ball[]; away: number;
}) {
    const group = s.groups[index];
    const ids = balls.filter(b => group !== 'open' && groupOf(b.id) === group);
    const groupText = group === 'open' ? '未分色' : ids.every(b => b.down) ? '黑 8' : group === 'solid' ? '實色' : '花色';
    return <div className={'pool-score' + (active ? ' active' : '')}>
        <div><b>{s.players[index].name}</b>{seat === index && <small>我</small>}<span>{away === Infinity ? '已離開' : away > 0 ? '離線' : groupText}</span></div>
        <div className="pool-rack" aria-label={group === 'open' ? '尚未分色' : '剩餘目標球'}>
            {group === 'open' ? Array.from({length:7},(_,i) => <i key={i}/>) :
                ids.every(b => b.down) ? <PoolBall id={8}/> :
                ids.map(b => b.down ? <i key={b.id}/> : <PoolBall key={b.id} id={b.id}/>)}
        </div>
    </div>;
}

const portraitQuery = '(orientation: portrait)';
const radians = Math.PI / 180;
const initialAim = (s: PoolState): Aim => {
    const cue = s.balls[0];
    const target = s.balls.filter(b => !b.down && b.id && (onEight(s,s.turn) ? b.id === 8 :
        s.groups[s.turn] === 'open' ? b.id !== 8 : groupOf(b.id) === s.groups[s.turn]))
        .sort((a,b) => Math.hypot(a.x-cue.x,a.y-cue.y) - Math.hypot(b.x-cue.x,b.y-cue.y))[0];
    return {
        angle: target ? Math.atan2(target.y-cue.y,target.x-cue.x) : 0, power: s.breakShot ? .9 : .48,
        point: {x:cue.x,y:cue.y}, placing:false,
    };
};

export function PoolView(props: Props) {
    const [muted, mute] = useState(isMuted);
    const [modal, show] = useState<'help'|'leave'|'resign'|'switch'>();
    const [portrait, rotate] = useState(() => matchMedia(portraitQuery).matches);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const {state:s,seat,local,connected,offset,away,exit,back,spectators,bot,send} = props;
    const {rolling, balls} = usePlayback(s, offset);
    const watching = seat < 0;
    const finished = s.status === 'ended';
    const ended = finished && !rolling;
    const turn = rolling && s.last ? s.last.by : s.turn;
    const myTurn = turn === seat && !rolling && !ended;
    const current = s.players[turn].name;
    const controls = connected && myTurn && !busy;
    const cat = useCatPeek(props.userId);
    // 貓哥提示：輪到人馬王時，用電腦的出桿規劃（不加瞄準誤差）建議這一桿
    const hint = useMemo(() => (cat.on && myTurn && s.status === 'playing' ? poolBot(s, true) : null), [cat.on, myTurn, s]);
    const title = ended ? '本局結束' : rolling ? '球滾動中' : myTurn && local !== 'duo'
        ? s.inHand ? '你的自由球' : s.breakShot ? '輪到你開球' : '輪到你擊球'
        : current + (s.breakShot ? ' 開球' : ' 擊球');

    useEffect(() => {
        const query = matchMedia(portraitQuery);
        const update = () => rotate(query.matches);
        query.addEventListener('change',update);
        return () => query.removeEventListener('change',update);
    }, []);

    useEffect(() => {
        if (!bot || rolling || !connected || s.status === 'ended' || busy) return;
        let stopped = false;
        const run = async () => {
            const aim = {...poolBot(s),placing:false};
            const done = await send({type:'shoot',shot:s.shot,aim}).catch(() => false);
            if (!done && !stopped) timer = window.setTimeout(run,3000);
        };
        let timer = window.setTimeout(run,1100);
        return () => { stopped = true; clearTimeout(timer); };
    },[bot,rolling,connected,s,send,busy]);

    async function act(action: Action, leave = false) {
        if (busy || !connected || watching) return;
        setBusy(true);
        setError('');
        try {
            if (!await send(action)) setError('球局已更新，請確認輪次後再試。');
            else if (leave) exit();
        } catch {
            setError('操作未送出，請再試一次。');
        } finally { setBusy(false); show(undefined); }
    }

    function leave() {
        if (watching || finished) exit();
        else show('leave');
    }
    const changeMode = () => {
        if (!s.shot || ended) props.switchMode?.();
        else show('switch');
    };
    return <main className="club pool" onPointerDown={unlockAudio}>
        <header className="pool-header">
            <button onClick={leave} className="pool-tool"><ArrowLeft/>{watching ? '離開觀戰' : '離開'}</button>
            <h1><PoolBall id={8}/>美式撞球</h1>
            <div className="pool-tools">
                <CatBadge peek={cat} mode="hint" />
                {local ? <button className="pool-tool" onClick={changeMode}><UsersRound/>{local === 'duo' ? '改打電腦' : '同機雙人'}</button> :
                    <span className="pool-audience"><Eye/>{watching ? '觀戰中' : spectators + ' 人觀戰'}</span>}
                <button className="pool-tool" aria-label="規則" onClick={() => show('help')}><BookOpen/><span>規則</span></button>
                <button className="pool-tool" aria-label="音效" aria-pressed={!muted} onClick={() => {
                    setMuted(!muted); mute(!muted); unlockAudio();
                }}>{muted ? <VolumeX/> : <Volume2/>}</button>
            </div>
        </header>
        <div className="pool-hud">
            {[0,1].map(i => <Score key={i} s={s} balls={balls} index={i}
                active={!ended && turn===i} seat={local ? -1 : seat} away={!watching && i!==seat ? away : 0}/>)}
            <div className="pool-turn" role="status"><small>{local ? '單機' : '8 號球'} · 第 {s.shot + (rolling || ended ? 0 : 1)} 桿</small>
                <strong>{title}</strong>
            </div>
        </div>
        <div className="pool-news" aria-live="polite">
            {error || (rolling ? current + ' 已出桿' : s.message)}
            {!rolling && s.last?.potted.map(id => <PoolBall id={id} key={id}/>)}
        </div>
        <Shot key={s.shot} gameId={props.gameId} state={s} balls={balls} portrait={portrait} enabled={controls} myTurn={myTurn}
            remote={props.remote} preview={props.preview} rolling={rolling} watching={watching} busy={busy}
            hint={hint} shoot={aim => act({type:'shoot',shot:s.shot,aim})} />
        <div className="pool-meta">
            <span>{watching ? '觀戰模式 · 僅觀看' : local === 'duo' ? '同機雙人 · 輪流操作' : local ? '單機練習'
                : away === Infinity ? '對方已離開' : away > 0 ? '對方暫時離線' : '雙人對決'}</span>
            {!watching && !local && !finished && (canClaimWin(s.players[1 - seat]?.id, away)
                ? <button onClick={() => act({type:'claim'})}>
                    {away === Infinity ? '對手已離開，申請獲勝' : '對手離線超時，申請獲勝'}
                </button>
                : <button onClick={() => show('resign')}><Flag size={14}/>認輸</button>)}
        </div>
        {ended && !modal && <Modal title={watching || local === 'duo' ? s.players[s.winner!].name + ' 獲勝' :
            s.winner===seat ? '你贏了！' : '這局落敗'} onClose={watching ? exit : back}>
            <p>{s.message} · 共 {s.shot} 桿</p>
            <div className="actions row"><button className="btn" onClick={exit}>{watching ? '離開觀戰' : '離開'}</button>
                {!watching && <button className="btn gold" onClick={back}>{local ? '再來一局' : '回到房間'}</button>}</div>
        </Modal>}
        {modal === 'help' && <Modal title="8 號球 · 休閒規則" onClose={() => show(undefined)}>
            <ol className="steps scroll">
                <li><b>瞄準與擊球</b><p>點按或拖曳球桌瞄準，白色虛線指示母球路徑，金線預測目標球方向。用左右按鈕微調角度，拉動力道滑桿，再按「出桿」。</p></li>
                <li><b>分色與連桿</b><p>第一顆合法入袋的色球決定球組。實色為 1～7 號，花色為 9～15 號。打進自己的球可繼續擊球。</p></li>
                <li><b>犯規與自由球</b><p>白球入袋、沒先碰合法目標球，或碰球後沒有球碰庫或進袋，對手可自由擺放白球。按「移動白球」再選落點即可。</p></li>
                <li><b>黑 8 決勝</b><p>打完自己的球，下一桿起才能打進黑 8，不必指定袋口。提前打進或犯規時進黑 8 判負。開球進黑 8 則重排，犯規時換手。</p></li>
            </ol>
            <button className="btn gold" onClick={() => show(undefined)}>知道了</button>
        </Modal>}
        {modal && modal !== 'help' && <Modal title={modal === 'switch' ? '切換模式？' : modal === 'leave' ? '離開球桌？' : '確認認輸？'} onClose={() => show(undefined)}>
            <p>{local ? '目前的單機對局將結束。' : '這一局將判對方獲勝。'}</p>
            <div className="row actions"><button className="btn" onClick={() => show(undefined)}>取消</button>
                <button className="btn gold" disabled={busy} onClick={() => {
                    if (modal === 'switch') props.switchMode?.();
                    else if (local || finished) exit();
                    else void act({type:'resign'}, modal === 'leave');
                }}>{modal === 'switch' ? '重新開局' : modal === 'resign' ? '認輸' : local ? '離開' : '認輸並離開'}</button></div>
        </Modal>}
    </main>;
}

interface ShotProps {
    gameId?: string;
    state: PoolState;
    balls: Ball[];
    portrait: boolean;
    enabled: boolean;
    myTurn: boolean;
    remote?: Aim;
    preview?: (aim: Aim) => void;
    rolling: boolean;
    watching: boolean;
    busy: boolean;
    /** 貓哥提示的一桿 */
    hint: BotShot | null;
    shoot: (aim: Aim) => void;
}

const draftKey = 'chess_pool_aim';

function restoreAim(gameId: string, state: PoolState) {
    try {
        const draft = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
        return draft?.gameId === gameId ? readAim(draft, state) : undefined;
    } catch { return undefined; }
}

function Shot({gameId,state:s,balls,portrait,enabled,myTurn,remote,preview,rolling,watching,busy,hint,shoot}: ShotProps) {
    const [local,setAim] = useState(() =>
        (gameId && myTurn ? restoreAim(gameId,s) : undefined) ?? remote ?? initialAim(s));
    const aim = myTurn ? local : remote ?? local;
    const {angle,power,point,placing} = aim;
    const valid = !s.inHand || canPlace(s.balls,point);
    const placed = !rolling && s.inHand ? [{...balls[0],x:point.x,y:point.y}, ...balls.slice(1)] : balls;
    const ready = !rolling && s.status === 'playing';
    const target = ready && !placing ? guide(placed,angle).target : null;
    const drag = useRef<number | null>(null);
    const tip = !valid ? '此處不能放白球' : placing ? '點按桌面選擇落點' : s.breakShot ? '點按或拖曳桌面瞄準' :
        target ? '預計先碰 ' + target + ' 號球' : '瞄準庫邊';

    // 重載若比網路同步還快，仍保留這一桿最後的有效瞄準。只存在當前分頁。
    useEffect(() => {
        if (!gameId || !myTurn || !valid) return;
        writeStorage('sessionStorage', draftKey, null);
        const save = () => writeStorage('sessionStorage', draftKey, JSON.stringify({
            ...local, gameId, actor:s.players[s.turn].id, shot:s.shot,
        }));
        window.addEventListener('pagehide', save);
        return () => window.removeEventListener('pagehide', save);
    }, [gameId, myTurn, valid, local, s]);

    // 拖曳中定期送出最新瞄準位置，停止時也補送最後一次調整。
    const lastSent = useRef(0);
    useEffect(() => {
        if (!enabled || !preview || !valid) return;
        const timer = window.setTimeout(() => {
            lastSent.current = performance.now();
            preview(local);
        }, Math.max(0, 150 - (performance.now() - lastSent.current)));
        return () => clearTimeout(timer);
    }, [enabled,preview,valid,local]);

    function choose(e: PointerEvent<HTMLDivElement>) {
        if (!enabled || drag.current !== e.pointerId) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX-rect.left)/rect.width;
        const y = (e.clientY-rect.top)/rect.height;
        const p: Point = { x: (portrait ? y : x)*1120-60, y: (portrait ? 1-x : y)*620-60 };
        if (placing) {
            setAim({...local,point:{x:Math.min(W-R,Math.max(R,p.x)), y:Math.min(H-R,Math.max(R,p.y))}});
        } else if (Math.hypot(p.y-point.y,p.x-point.x)>4) {
            setAim({...local,angle:Math.atan2(p.y-point.y,p.x-point.x)});
        }
    }
    function adjust(delta: number) {
        setAim(a => ({...a,angle:a.angle+delta*radians}));
    }
    return <>
        <div className="pool-play">
            <div className={'pool-surface' + (enabled ? ' interactive' : '')}
                onPointerDown={e => {
                    if (!enabled || !e.isPrimary || e.button!==0) return;
                    drag.current=e.pointerId;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    choose(e);
                }} onPointerMove={choose} onLostPointerCapture={() => { drag.current=null; }}>
                <PoolTable balls={placed} angle={angle} power={power} aiming={ready} placing={placing && !rolling}
                    valid={valid} portrait={portrait} hint={myTurn && ready ? hint : null}/>
            </div>
        </div>
        <div className="pool-controls">
            {myTurn ? <>
                <div className="pool-aim">
                    <button className="pool-tool" disabled={!enabled || placing} aria-label="逆時針微調" onClick={() => adjust(-.25)}><ChevronLeft/></button>
                    <span><Crosshair/>{((Math.round(angle / radians * 100) % 36000 + 36000) % 36000 / 100).toFixed(2)}°</span>
                    <button className="pool-tool" disabled={!enabled || placing} aria-label="順時針微調" onClick={() => adjust(.25)}><ChevronRight/></button>
                </div>
                {s.inHand && <button className="pool-tool pool-place" disabled={!enabled || !valid} onClick={() => setAim({...local,placing:!placing})}>
                    <Move/>{placing ? '確認位置' : '移動白球'}</button>}
                <label className="pool-force">力道
                    <input type="range" aria-label="力道" min={5} max={100} value={Math.round(power*100)} disabled={!enabled || placing}
                        onChange={e => setAim({...local,power:Number(e.target.value)/100})}/>
                    <output>{Math.round(power*100)}%</output>
                </label>
                {hint && <button className="pool-tool pool-cat-aim" disabled={!enabled} data-cat-aim
                    title={`貓哥建議的一桿：力道 ${Math.round(hint.power*100)}%`}
                    onClick={() => setAim({angle:hint.angle,power:hint.power,point:{...hint.point},placing:false})}>
                    <Sparkles/>貓哥瞄準</button>}
                <button className="btn gold pool-fire" disabled={!enabled || placing || !valid} onClick={() => shoot(local)}>
                    <Zap size={19}/>{busy ? '出桿中' : '出桿'}</button>
                <small>{tip}</small>
            </> : <div className="pool-passive">{rolling ? '等球停穩…' : watching ? '正在觀看雙人對決' : '等待對方出桿'}
                {!rolling && remote && <span>力道 {Math.round(power*100)}%</span>}</div>}
        </div>
    </>;
}
