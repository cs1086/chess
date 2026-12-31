import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, ChevronRight, LogOut, Trophy, X } from 'lucide-react';
import type { GameType, UserProfile } from '../../types';
import { GAME_CONFIGS } from '../../utils/gameConfig';

const pieces: Record<GameType, string> = {
    pool: '8', chinese_dark_chess: '暗', chinese_checkers_2: '帥', gomoku: '五', go: '圍',
    army_chess: '軍旗', chess: '♞', big_two: '2♠', sevens: '7♥', show_hand: 'A♠', mahjong: '中', werewolf: '狼',
};
const descriptions: Record<GameType, string> = {
    pool: '雙人 8 號球。點選球桌瞄準，調整力道出桿。先打完自己的實色球或花色球，再打進黑 8 即獲勝。',
    chinese_dark_chess: '翻開棋子決定陣營，利用棋子階級和炮的隔子攻擊，讓對方無棋可走。',
    chinese_checkers_2: '紅黑兩軍隔河對陣，調動車、馬、炮，將死對方的將帥。',
    gomoku: '輪流落子，讓同色棋子連成一線。開房時可選自由、標準或連珠規則。',
    go: '黑白雙方輪流落子，以包圍對方棋子和爭奪地盤取得優勢。',
    army_chess: '部署軍隊，運用軍階和特殊兵種攻破防線，奪取敵軍軍旗。',
    chess: '運用西洋棋子的不同走法控制棋盤，保護自己的王並將死對方。',
    big_two: '用更大的牌或牌型壓過上家，最先出完手牌的人獲勝。',
    sevens: '從 7 開始，按同一花色向兩端接牌。無法接牌就扣牌，比較最後的扣牌分數。',
    show_hand: '看明牌、猜底牌，逐輪決定跟注、加注或棄牌，最後用五張牌比大小。',
    mahjong: '台灣十六張麻將。摸牌、吃碰槓，湊出五組面子與一對將眼，依台數計分。',
    werewolf: '6～12 人的推理遊戲，由系統擔任法官。狼人每晚獵殺一人，神職各有技能；白天輪流發言（按住說話或打字）、投票放逐可疑的人。好人放逐所有狼人獲勝，狼人殺光所有平民或所有神職獲勝。',
};

export function Piece({game}: {game: GameType}) {
    return <span aria-hidden="true" className={'token token-' + game}>
        <i>{pieces[game]}</i>
    </span>;
}

export function GameShelf({onSelect, onPractice}: {onSelect?: (game: GameType) => void; onPractice?: () => void}) {
    const [info, setInfo] = useState<GameType>();
    return <>
        <div className="game-shelf">
            {(Object.keys(GAME_CONFIGS) as GameType[]).map(game => <button type="button" key={game}
                onClick={() => onSelect ? onSelect(game) : setInfo(game)}>
                <Piece game={game} />
                {GAME_CONFIGS[game].name.split(' ')[0]}
            </button>)}
        </div>
        {info && <Modal title={GAME_CONFIGS[info].name} onClose={() => setInfo(undefined)}>
            <div className="guide"><Piece game={info} /><p>{descriptions[info]}</p></div>
            {info === 'pool' && onPractice && <button className="btn gold" onClick={onPractice}>單機試打</button>}
            <button className="btn" onClick={() => setInfo(undefined)}>回到登入頁</button>
        </Modal>}
    </>;
}

export function Modal({title, children, onClose, wide}: {
    title: string; children: ReactNode; onClose: () => void; wide?: boolean;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = ref.current!;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    return <dialog className={'club-modal panel' + (wide ? ' wide' : '')} ref={ref}
        aria-label={title} onCancel={onClose}
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="modal-wrap">
            <div className="bar"><h2>{title}</h2>
                <button className="btn icon-btn" onClick={onClose} aria-label="關閉"><X size={19}/></button>
            </div>
            {children}
        </div>
    </dialog>;
}

export function ClubHeader({user, leaderboard, logout}: {
    user?: UserProfile; leaderboard: UserProfile[]; logout?: () => void;
}) {
    const [open, setOpen] = useState<'ranking' | 'help'>();
    return <header className="club-header">
        <div className="frame bar">
            <div className="wordmark">
                <img alt="" width="44" height="44" src={import.meta.env.BASE_URL + 'mark.svg'} />
                棋聚<span>線上棋牌館</span>
            </div>
            <nav className="row">
                {!user && <button onClick={() => setOpen('help')}><BookOpen/>玩法說明</button>}
                {user && <button onClick={() => setOpen('ranking')}><Trophy/>排行榜</button>}
                {user && <><span className="account"><i/>{user.name}</span>
                    <button onClick={logout} aria-label="登出" title="登出"><LogOut/></button></>}
            </nav>
        </div>
        {open && <Modal title={open === 'ranking' ? '棋類勝場榜' : '玩法說明'} wide={open === 'ranking'} onClose={() => setOpen(undefined)}>
            {open === 'ranking' ? <>
                <p>依真人對弈的勝場數排名，取前十名。和棋與電腦對戰不列入。</p>
                {leaderboard.length ? <div className="scroll"><table>
                    <thead><tr>{['排名','玩家','勝','敗','投降','逃跑','拒絕','勝率'].map(label => <th key={label}>{label}</th>)}</tr></thead>
                    <tbody>{leaderboard.map((p, i) => <tr key={p.id}>
                        <td>{i+1}</td><td>{p.name}</td><td>{p.wins}</td><td>{p.losses}</td>
                        <td>{p.surrenders || 0}</td><td>{p.runaways || 0}</td><td>{p.rejections || 0}</td>
                        <td>{Math.round(p.wins / (p.wins + p.losses) * 100)}%</td>
                    </tr>)}</tbody>
                </table></div> : <div className="guide"><Trophy/><p>還沒有勝場紀錄</p></div>}
            </> : <ol className="steps">
                <li><b>使用 Google 登入</b><p>第一次登入時取一個固定的玩家 ID。換裝置登入同一帳號，原本的連線會暫停。</p></li>
                <li><b>選擇遊戲</b><p>加入朋友的房間，或點選遊戲建立新房間。一個人玩時，開啟「電腦補位」即可開局。</p></li>
                <li><b>準備對局</b><p>所有玩家準備好後，由房主開始遊戲。開放觀戰的房間也可以直接旁觀。</p></li>
            </ol>}
            <button className="btn" onClick={() => setOpen(undefined)}>知道了<ChevronRight size={16}/></button>
        </Modal>}
    </header>;
}
