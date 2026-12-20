import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { BigTwoCard, BigTwoSuit } from '../../types';
import { cardId } from '../../utils/bigTwoEngine';
import { useModalKeys } from '../Mahjong/useModalKeys';
import { PlayingCard } from './PlayingCard';

const SUIT_OF: Record<string, BigTwoSuit> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
const RANK_OF: Record<string, number> = { J: 11, Q: 12, K: 13, A: 14, '2': 15 };

/** 'S2 HK C10' → 牌；只給說明頁的範例用 */
function cards(text: string): BigTwoCard[] {
    return text.split(' ').map(t => {
        const suit = SUIT_OF[t[0]];
        const rank = RANK_OF[t.slice(1)] ?? Number(t.slice(1));
        return { id: cardId(suit, rank), suit, rank };
    });
}

function Example({ text, size = 'sm' }: { text: string; size?: 'xs' | 'sm' }) {
    const list = cards(text);
    const overlap = size === 'sm' ? -18 : -12;
    return (
        <div className="flex shrink-0">
            {list.map((c, i) => <PlayingCard key={c.id} card={c} size={size} style={{ marginLeft: i === 0 ? 0 : overlap }} />)}
        </div>
    );
}

const HAND_TYPES: { name: string; rule: string; example: string }[] = [
    { name: '單張', rule: '任何一張。先比點數，點數一樣比花色。', example: 'S2' },
    { name: '對子', rule: '兩張點數一樣。先比點數，點數一樣比兩張裡比較大的花色。', example: 'SK CK' },
    { name: '三條', rule: '三張點數一樣，比點數。', example: 'H7 D7 C7' },
    { name: '順子', rule: '五張連續點數，花色不限。最小 3～7，往上到 10～A，再來是 A～5，最大是 2～6。大小一樣時比最大那張的花色（A～5、2～6 比 2 的花色）。JQKA2、QKA23、KA234 不算順子。', example: 'C10 DJ SQ HK DA' },
    { name: '葫蘆', rule: '三條加一對，比三條的點數。', example: 'SQ HQ CQ D4 C4' },
    { name: '鐵支', rule: '四張一樣再帶一張，比四張的點數。可以壓單張、對子、三條、順子、葫蘆。', example: 'S9 H9 D9 C9 C3' },
    { name: '同花順', rule: '同一種花色的順子，可以壓鐵支。同花順之間先比順子大小，再比花色。', example: 'H5 H6 H7 H8 H9' },
    { name: '一條龍', rule: '3 到 2 各一張，共 13 張，可以壓任何牌。同花一條龍最大；一般一條龍之間比 2 的花色。', example: 'C3 D4 H5 S6 C7 D8 H9 S10 CJ DQ HK SA S2' },
];

const TABS = ['基本規則', '牌型大小', '計分', '操作說明'] as const;

export const BigTwoRules: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const [tab, setTab] = useState<(typeof TABS)[number]>('基本規則');
    const dialogRef = useModalKeys(onClose);
    const b = (text: string) => <b className="text-[#ffd54a]">{text}</b>;
    return (
        <div className="absolute inset-0 z-[70] bg-black/60 grid place-items-center mj-fade-in" onClick={onClose}>
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="大老二規則" className="mj-panel mj-pop rounded-2xl w-[860px] h-[620px] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
                <div className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-[#e9c46a]/20">
                    <div className="text-[22px] font-black text-[#ffe7a8] mr-4">台灣大老二</div>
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
                            <div className="flex items-center gap-5">
                                <p className="flex-1">{b('牌：')}一副 52 張撲克牌，不用鬼牌。點數 2 最大，接著是 A、K、Q、J、10…3；點數一樣時比花色：黑桃 ♠ ＞ 紅心 ♥ ＞ 方塊 ♦ ＞ 梅花 ♣。整副牌最小是 ♣3，最大是 ♠2。</p>
                                <div className="flex flex-col items-center gap-1"><Example text="C3 S2" /><span className="text-[12px] text-[#bfae86]">最小、最大</span></div>
                            </div>
                            <p>{b('發牌：')}四人每人 13 張。三人每人 17 張，多出的 1 張給拿到 ♣3 的人（多出的那張就是 ♣3 時，給拿到 ♦3 的人）。</p>
                            <p>{b('開局：')}每一局都由拿到 ♣3 的人先出，第一手一定要包含 ♣3（單張 ♣3，或含 ♣3 的對子、順子……都可以）。</p>
                            <p>{b('順序：')}輪到右手邊的下一家（逆時針）。</p>
                            <p>{b('跟牌：')}出同樣張數、同樣牌型而且比較大的牌；或用鐵支、同花順、一條龍壓。也可以喊「過」。</p>
                            <p>{b('過：')}喊過之後，這一輪就不能再出。其他人都過了，最後出牌的人清桌，重新自由出任何牌型。</p>
                            <p>{b('頂大：')}下家只剩一張時，你如果出單張，一定要出手上最大的那張；出對子、順子等其他牌型不受限制。</p>
                            <p>{b('勝負：')}有人先出完手上的牌，這一局立刻結束，他贏，其他人依剩下的牌付分（見「計分」）。</p>
                            <p>{b('一場：')}打 8 局，總分最高的人獲勝。</p>
                        </div>
                    )}
                    {tab === '牌型大小' && (
                        <div className="space-y-2">
                            <p className="text-[14px] text-[#cfc3a3]">台灣玩法的五張牌型只有順子、葫蘆、鐵支、同花順四種，沒有同花、沒有兩對；四張一樣不能單獨出。</p>
                            {HAND_TYPES.map(h => (
                                <div key={h.name} className="rounded-xl bg-black/25 border border-white/5 px-4 py-2.5 flex items-center gap-4">
                                    <div className="w-[64px] shrink-0 text-[17px] font-black text-[#ffe7a8]">{h.name}</div>
                                    <div className="flex-1 text-[14px] leading-relaxed">{h.rule}</div>
                                    <Example text={h.example} size={h.name === '一條龍' ? 'xs' : 'sm'} />
                                </div>
                            ))}
                            <p className="text-[14px] text-[#cfc3a3] pt-1">壓牌順序：一條龍 ＞ 同花順 ＞ 鐵支 ＞ 其他牌型。其他牌型只能用同樣張數、同樣牌型比大小。</p>
                        </div>
                    )}
                    {tab === '計分' && (
                        <div className="space-y-3">
                            <p>一局結束時，每位輸家依手上剩下的張數付分給贏家：</p>
                            <table className="w-full border-separate border-spacing-y-1">
                                <tbody>
                                    {[
                                        ['剩 1～7 張', '每張 1 分'],
                                        ['剩 8～9 張', '每張 2 分（×2）'],
                                        ['剩 10 張以上', '每張 3 分（×3）'],
                                        ['一張都還沒出過', '每張 4 分（×4）'],
                                        ['手上有 2', '每有一張 2 再加倍（一張 ×2、兩張 ×4、三張 ×8、四張 ×16）'],
                                    ].map(([k, v]) => (
                                        <tr key={k} className="bg-black/25">
                                            <td className="pl-4 py-1.5 rounded-l-lg font-bold text-[#fff1c8] w-[200px]">{k}</td>
                                            <td className="pr-4 py-1.5 rounded-r-lg">{v}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <p>{b('例：')}剩 9 張、其中一張是 2：9 × 2 × 2 ＝ 36 分。剩 3 張、沒有 2：3 分。</p>
                            <p>贏家拿到所有輸家付的分數，所以每一局大家的分數加起來是 0。8 局打完，總分最高的人獲勝。</p>
                        </div>
                    )}
                    {tab === '操作說明' && (
                        <div className="space-y-3">
                            <p>{b('選牌：')}點一下牌選起來，再點一下放下；按住滑過好幾張可以一次選（或一次放下）。</p>
                            <p>{b('出牌：')}選好後按「出牌」或 Enter。不出就按「過」或空白鍵。手牌上方的出牌列會說明選的牌是什麼牌型、能不能出。</p>
                            <p>{b('提示：')}按「提示」或 H，依序建議可以出的牌；再按一次換下一種。按「重選」或 Esc 把選的牌放下。</p>
                            <p>{b('理牌：')}按右下角的「照點數／照花色」或 S，切換手牌的排列方式。</p>
                            <p>{b('倒數：')}預設不計時。開啟計時後，每手 20 秒。時間到時，跟牌會自動過；自由出牌會自動出最小的單張。連續兩次時間到會改成托管，按「取消托管」就能自己打。</p>
                            <p>{b('自動過：')}開啟時，手上沒有牌壓得過會自動幫你喊過。</p>
                            <p>{b('托管：')}按右上角的「托管」讓電腦替你打，按「取消托管」就能拿回來。</p>
                            <p>{b('記牌器：')}顯示每種點數還有幾張在別人手上，2 和 A 會列出是哪幾種花色。</p>
                            <p>{b('斷線：')}離線超過 20 秒由電腦代打，回來後自動交還。中途離開的話，位子改由電腦托管打完這一場。</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
