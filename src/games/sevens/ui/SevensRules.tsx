import React, { useState } from 'react';
import { X } from 'lucide-react';
import { cardFromId, type SevensCard as Card } from '..';
import { useModalKeys } from '../../../components/Mahjong/useModalKeys';
import { SevensCard } from './SevensCard';

const SUIT_OF: Record<string, string> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
const RANK_OF: Record<string, number> = { A: 1, J: 11, Q: 12, K: 13 };

/** 'S7 H8 CK' → 牌；只給說明頁的範例用 */
function cards(text: string): Card[] {
    return text.split(' ').map(t => cardFromId(`sv_${SUIT_OF[t[0]]}_${RANK_OF[t.slice(1)] ?? Number(t.slice(1))}`) as Card);
}

function Example({ text }: { text: string }) {
    return (
        <div className="flex shrink-0">
            {cards(text).map((c, i) => <SevensCard key={c.id} card={c} size="sm" style={{ marginLeft: i === 0 ? 0 : -14 }} />)}
        </div>
    );
}

const TABS = ['基本規則', '計分', '操作說明', '房間設定'] as const;

export const SevensRules: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const [tab, setTab] = useState<(typeof TABS)[number]>('基本規則');
    const dialogRef = useModalKeys(onClose);
    const b = (text: string) => <b className="text-[#ffd54a]">{text}</b>;
    return (
        <div data-zone="rules" className="absolute inset-0 z-[70] bg-black/60 grid place-items-center mj-fade-in" onClick={onClose}>
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="牌七規則" className="mj-panel mj-pop rounded-2xl w-[880px] h-[620px] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
                <div className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-[#e9c46a]/20">
                    <div className="text-[22px] font-black text-[#ffe7a8] mr-4">牌七（蓋牌）</div>
                    {TABS.map(t => (
                        <button key={t} aria-pressed={tab === t} className={`px-4 h-9 rounded-full text-[15px] font-bold transition ${tab === t ? 'bg-[#e9c46a] text-[#2a1d08]' : 'text-[#e9dcc0] hover:bg-white/10'}`} onClick={() => setTab(t)}>
                            {t}
                        </button>
                    ))}
                    <span className="flex-1" />
                    <button className="mj-icon-btn justify-center" style={{ width: 36, height: 36, padding: 0 }} onClick={onClose} title="關閉"><X size={18} /></button>
                </div>
                <div key={tab} tabIndex={0} className="flex-1 overflow-y-auto mj-scroll px-6 py-4 text-[15px] leading-[1.75] text-[#efe3c6]">
                    {tab === '基本規則' && (
                        <div className="space-y-3">
                            <p>{b('牌：')}一副 52 張撲克牌，不用鬼牌。點數 A＝1，2～10 照牌面，J＝11，Q＝12，K＝13；點數就是計分的點數。</p>
                            <p>{b('發牌：')}四人每人 13 張。三人時拿到 ♠7 的人 18 張，另外兩家各 17 張。</p>
                            <p>{b('開局：')}拿到 ♠7 的人先出，第一手一定是 ♠7（系統自動打出）。之後輪到右手邊的下一家（逆時針），每次出一張或蓋一張。</p>
                            <div className="flex items-center gap-5">
                                <p className="flex-1">{b('接牌：')}可以出的牌只有兩種：任何一張 7（開一個新的花色），或是桌上已開花色兩端的下一張，往小接 6、5…A，往大接 8、9…K。A 和 K 不相連。</p>
                                <div className="flex flex-col items-center gap-1"><Example text="H6 H7 H8" /><span className="text-[12px] text-[#bfae86]">♥ 兩端可以接 5 或 9</span></div>
                            </div>
                            <p>{b('有牌必出：')}手上只要有可以出的牌，就一定要出一張（有好幾張可以自己挑，也可以扣著 7 先不出）。不能過牌。</p>
                            <p>{b('蓋牌：')}沒有任何一張可以出時，才選一張手牌背面朝下蓋在自己前面。蓋了就不能收回，本局也不能再出。蓋牌的牌面只有自己看得到，別人只知道你蓋了幾張。</p>
                            <p>{b('結束：')}每個人的牌都出完或蓋完，這一局才結束（出完的人輪到時跳過）。剩下的牌全都接不上時，系統會自動替大家蓋完。</p>
                            <p>{b('勝負：')}攤開蓋牌，蓋牌點數加起來最少的人是贏家。點數一樣時，蓋的張數少的人勝；再一樣時，尾張七的人勝，接著依出牌順序（從 ♠7 那家算起）比較早的人勝。把自己的牌全部蓋掉的人（全蓋，四人局叫十三蓋）直接成為贏家。</p>
                        </div>
                    )}
                    {tab === '計分' && (
                        <div className="space-y-3">
                            <p>{b('贏家通吃（預設）：')}每位輸家付「自己的蓋牌點數 × 底分」給贏家，所以每一局大家的分數加起來是 0。</p>
                            <table className="w-full border-separate border-spacing-y-1">
                                <tbody>
                                    {[
                                        ['脫手', '贏家一張都沒蓋：每位輸家付的分數 ×2'],
                                        ['尾張七', '贏家最後打出的一張是 7：×4（不再另外乘脫手的 ×2）'],
                                        ['全蓋／十三蓋', '一張都沒打出、全部蓋掉的人直接贏（×1）；其他全蓋的人不付也不收'],
                                        ['超過 40 點（房間設定）', '蓋牌超過 40 點的輸家，付的分數再 ×2'],
                                        ['斬龍（房間設定）', '某個花色接到 A 或 K 就整列封閉；封閉時被斬掉的每張牌，出牌的人扣 3 點'],
                                    ].map(([k, v]) => (
                                        <tr key={k} className="bg-black/25">
                                            <td className="pl-4 py-1.5 rounded-l-lg font-bold text-[#fff1c8] w-[210px]">{k}</td>
                                            <td className="pr-4 py-1.5 rounded-r-lg">{v}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <p>{b('例：')}四人局、底分 1，贏家脫手。三位輸家蓋了 12、25、3 點，分別付 24、50、6 分，贏家收 80 分。</p>
                            <p>{b('互找差額（房間設定）：')}任兩家之間，點數多的人付差額給點數少的人，不套用任何加倍；全蓋的人以 0 點計算。</p>
                            <p>{b('一場：')}四人局預設 8 局、三人局 6 局，每局重新洗牌、由拿到 ♠7 的人先出。總分最高的人獲勝；同分時全場蓋牌點數少的人排前面。</p>
                        </div>
                    )}
                    {tab === '操作說明' && (
                        <div className="space-y-3">
                            <p>{b('出牌：')}輪到你時，可以出的牌會跳起來發亮，牌桌上對應的空格也會發亮。點一下牌選起來再按「出牌」（或 Enter）；點兩下牌、或直接點牌桌上發亮的空格，就會馬上出那張。</p>
                            <p>{b('蓋牌：')}沒有牌可以出時，出牌列會提醒你要蓋牌。選一張牌按「蓋牌」，再按一次確認（蓋了不能收回）。手牌上標「死」的牌是因為你自己蓋了中間的牌而再也接不上的牌，通常先蓋這種。</p>
                            <p>{b('提示：')}按「提示」或 H，會選起電腦建議的那張牌。</p>
                            <p>{b('鍵盤：')}←、→ 換選的牌，Enter 出牌或蓋牌，Esc 取消選牌，S 切換理牌方式。</p>
                            <p>{b('倒數：')}預設不計時，房主可設定每手的時限。時間到由系統代打這一手；連續 3 次時間到會改成託管，按「取消託管」就能自己打。</p>
                            <p>{b('自動出牌：')}右上角開啟後，只有一張可以出（或只有一張可以蓋）時，約 1 秒後自動幫你出。</p>
                            <p>{b('出牌紀錄：')}左上角「紀錄」可以看這一局每一手；蓋牌只會寫「蓋了一張牌」。</p>
                            <p>{b('斷線：')}離線超過 20 秒由電腦代打，回來後自動交還。中途離開的話，位子改由電腦託管打完這一場。</p>
                        </div>
                    )}
                    {tab === '房間設定' && (
                        <div className="space-y-3">
                            <p>房主在等待畫面可以設定：</p>
                            <ul className="list-disc pl-6 space-y-1.5">
                                <li>{b('人數：')}四人或三人；人數不足可以由電腦補位。</li>
                                <li>{b('局數：')}四人 1／4／8／12 局，三人 1／3／6／9 局。</li>
                                <li>{b('底分：')}1、5、10、50。</li>
                                <li>{b('出手時間：')}不計時，或每手 10、15、20、30 秒。</li>
                                <li>{b('結算方式：')}贏家通吃，或互找差額。</li>
                                <li>{b('加倍規則：')}脫手 ×2、尾張七 ×4（預設開啟；互找差額時不適用）。</li>
                                <li>{b('超過 40 點加倍：')}蓋牌超過 40 點的輸家 ×2（預設關閉）。</li>
                                <li>{b('首張蓋牌：')}每人這一局第一張蓋牌不能是 A 或 K（手牌全是 A、K 時例外；預設關閉）。</li>
                                <li>{b('斬龍：')}某個花色接到 A 或 K 就整列封閉，被斬掉的牌由出牌的人扣點（預設關閉）。</li>
                                <li>{b('電腦接手：')}斷線或離開時由電腦接手（預設開啟；關閉時等到逾時才代打，不計時則等到離開房間才代打）。</li>
                                <li>{b('電腦難度：')}簡單、標準、困難。</li>
                            </ul>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
