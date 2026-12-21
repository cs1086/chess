import { useEffect, useRef, type ReactNode } from 'react';
import { Modal } from '../../../components/Common/Club';
import {
    CAMP_NAME, DEATH_TEXT, ROLE_CAMP, ROLE_HELP, ROLE_NAME, WIN_REASON, boardSummary, playerOf, rulesSummary, type WwPlayer, type WwRole,
    type WwState,
} from '..';
import { RoleArt } from './RoleArt';

const ROLE_ORDER: WwRole[] = ['wolf', 'seer', 'witch', 'hunter', 'idiot', 'guard', 'villager'];

/** 發身分：自己的角色、陣營和技能；狼人看得到隊友 */
export function RoleCard({ state, me, onClose }: { state: WwState; me: WwPlayer; onClose: () => void }) {
    const mates = state.players.filter(p => p.role === 'wolf' && p.id !== me.id);
    return (
        <Modal title="你的身分" onClose={onClose}>
            <div className={`ww-rolecard role-${me.role}`} data-zone="role-card">
                <RoleArt role={me.role} className="ww-rolecard-art" />
                <div className="ww-rolecard-name">{ROLE_NAME[me.role]}</div>
                <small>{me.seat} 號 · {ROLE_CAMP[me.role] === 'wolf' ? '狼人陣營' : `好人陣營（${CAMP_NAME[ROLE_CAMP[me.role]]}）`}</small>
                <p>{ROLE_HELP[me.role]}</p>
                {me.role === 'wolf' && <p className="ww-mates">你的狼隊友：{mates.length ? mates.map(p => `${p.seat} 號 ${p.name}`).join('、') : '沒有，只有你一匹狼'}</p>}
                <small>本局：{boardSummary(state.rules.roles)}</small>
            </div>
            <button className="btn gold" onClick={onClose}>我知道了</button>
        </Modal>
    );
}

export function WwRules({ state, onClose }: { state: WwState; onClose: () => void }) {
    const roles = ROLE_ORDER.filter(r => state.rules.roles.includes(r));
    return (
        <Modal title="狼人殺規則" wide onClose={onClose}>
            <div className="scroll ww-rules">
                <ul>{rulesSummary(state.rules).map(line => <li key={line}>{line}</li>)}</ul>
                <h3>流程</h3>
                <ol>
                    <li><b>黑夜</b>：狼人一起選擇擊殺目標（可以空刀），預言家查驗一人，{roles.includes('guard') && '守衛守護一人，'}之後女巫決定用不用藥。</li>
                    {state.rules.sheriff && <li><b>警長競選</b>：第一天先上警、競選發言（可以退水），由警下的玩家投票；平票 PK 一次，再平票警徽流失。競選時狼人自爆，競選延到第二天。</li>}
                    <li><b>天亮</b>：公布昨晚出局的人。只有第一夜出局、白天被放逐或被帶走的人有遺言。死訊不公布身分。</li>
                    <li><b>發言</b>：{state.rules.sheriff ? '警長決定從左邊或右邊開始，自己最後發言；沒有警長時隨機起點。' : '隨機決定起點，依序發言。'}狼人可以在白天發言時自爆，當天直接天黑。</li>
                    <li><b>放逐投票</b>：每人一票，{state.rules.sheriff && '警長 1.5 票，'}可以棄票。平票的人 PK 發言後，其他人再投一次；再平票就沒有人出局。</li>
                    <li><b>勝負</b>：{state.rules.win === 'side' ? '狼人殺光所有平民或所有神職（屠邊）就獲勝' : '狼人殺光所有好人（屠城）才獲勝'}；好人放逐所有狼人獲勝。同時達成時，狼人先動手，算狼人獲勝。</li>
                </ol>
                <h3>角色</h3>
                <dl>
                    {roles.map(r => (
                        <div key={r}>
                            <dt><RoleArt role={r} />{ROLE_NAME[r]} × {state.rules.roles.filter(x => x === r).length}</dt>
                            <dd>{ROLE_HELP[r]}</dd>
                        </div>
                    ))}
                </dl>
                <h3>發言（語音和文字）</h3>
                <p>輪到自己發言或發表遺言時，按住「按住說話」就能用語音講話，放開就停止；只有現在可以發言的人說話，其他人才聽得到。也可以打字，說完按「結束發言」。發言時可用「報查驗」公開宣稱預言家的查驗結果，電腦玩家會參考。</p>
                <p>語音是玩家之間直接連線，不經過伺服器、也不錄音；第一次說話時瀏覽器會詢問麥克風權限。右上角的耳機可以開關語音，旁邊的數字是已連上的人數；有些網路（例如部分行動網路）可能連不上，可以改用打字。</p>
                <p>狼人晚上有狼人頻道（打字）；出局的人和觀戰者有亡者頻道，存活的玩家看不到。</p>
            </div>
            <button className="btn" onClick={onClose}>知道了</button>
        </Modal>
    );
}

function deathText(p: WwPlayer) {
    if (p.alive) return p.role === 'idiot' && p.revealed ? '存活（已翻牌）' : '存活';
    return `第 ${p.deathDay} ${p.deathCause === 'wolf' || p.deathCause === 'poison' ? '夜' : '天'}${DEATH_TEXT[p.deathCause] ?? '出局'}`;
}

/** 遊戲結束：勝負、原因和所有人的身分 */
export function WwResult({ state, viewer, canRestart, waitingHost, onRestart, onBack, backLabel, onHide }: {
    state: WwState; viewer?: string; canRestart: boolean; waitingHost: boolean;
    onRestart: () => void; onBack: () => void; backLabel: string; onHide: () => void;
}) {
    const me = viewer ? playerOf(state, viewer) : undefined;
    const won = me ? (state.winner === 'wolf') === (me.role === 'wolf') : null;
    return (
        <Modal title="遊戲結束" wide onClose={onHide}>
            <div className={`ww-result ${state.winner === 'wolf' ? 'is-wolf' : 'is-good'}`} data-zone="result">
                <div className="ww-result-head">
                    <b>{state.winner === 'wolf' ? '狼人陣營獲勝' : '好人陣營獲勝'}</b>
                    <span>{WIN_REASON[state.winReason] ?? ''}{won !== null && (won ? ' 你贏了！' : ' 你輸了。')}</span>
                </div>
                <div className="scroll">
                    <table>
                        <thead><tr><th>座位</th><th>玩家</th><th>身分</th><th>結果</th></tr></thead>
                        <tbody>
                            {state.players.map(p => (
                                <tr key={p.id} className={p.role === 'wolf' ? 'is-wolf' : ''}>
                                    <td>{p.seat} 號</td>
                                    <td>{p.name}{p.id === viewer && '（你）'}{state.sheriff === p.id && ' ★警長'}</td>
                                    <td><span className="ww-result-role"><RoleArt role={p.role} />{ROLE_NAME[p.role]}</span></td>
                                    <td>{deathText(p)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
            <div className="actions row">
                {canRestart && <button className="btn gold" onClick={onRestart}>再來一局</button>}
                {waitingHost && <small>等待房主再開一局</small>}
                <button className="btn" onClick={onBack}>{backLabel}</button>
                <button className="btn" onClick={onHide}>查看紀錄</button>
            </div>
        </Modal>
    );
}

/** 確認視窗（離開、自爆）：role="alertdialog" */
export function Confirm({ title, text, confirm, cancel, onConfirm, onCancel, danger }: {
    title: string; text: ReactNode; confirm: string; cancel: string; onConfirm: () => void; onCancel: () => void; danger?: boolean;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = ref.current!;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    return (
        <dialog ref={ref} role="alertdialog" aria-label={title} className="club-modal panel" onCancel={e => { e.preventDefault(); onCancel(); }}
            onClick={e => { if (e.target === e.currentTarget) onCancel(); }}>
            <div className="modal-wrap">
                <h2>{title}</h2>
                <p>{text}</p>
                <div className="actions row">
                    <button className="btn" onClick={onCancel}>{cancel}</button>
                    <button className={danger ? 'btn ww-danger' : 'btn gold'} onClick={onConfirm}>{confirm}</button>
                </div>
            </div>
        </dialog>
    );
}
