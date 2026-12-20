import { useState } from 'react';
import { X } from 'lucide-react';
import { useModalKeys } from '../../../components/Mahjong/useModalKeys';
import { lowestRank, rankLabel, showHandTimingText, startChipsOf, type ShowHandRules } from '..';
import { formatChips } from './timing';

const TABS = ['基本玩法', '牌型大小', '下注與梭哈', '計時與託管', '操作說明'] as const;
type Tab = (typeof TABS)[number];

const CAP_TEXT: Record<ShowHandRules['cap'], string> = {
    full: '全梭：梭哈額＝還沒棄牌的人當中，籌碼最少的那位能押的全部籌碼（大家都跟得起，所以不會有邊池）',
    half: '封頂（半梭）：梭哈額只有全梭的一半（取到底注的倍數）',
    limit: '固定上限：梭哈額最多是固定的倍數底注（籌碼更少時以籌碼為準）',
    free: '自由全下：可以押上自己全部的籌碼；跟不起可以全下跟注，多出來的部分另外成為邊池',
};

function Row({ k, v }: { k: string; v: string }) {
    return (
        <div className="flex gap-3 py-1 border-b border-white/5 last:border-b-0">
            <span className="w-24 shrink-0 font-bold text-[#ffe7a8]">{k}</span>
            <span className="flex-1">{v}</span>
        </div>
    );
}

/** 梭哈規則說明（依這一桌的房間設定） */
export function ShRules({ rules, players, onClose }: { rules: ShowHandRules; players: number; onClose: () => void }) {
    const dialogRef = useModalKeys(onClose);
    const [tab, setTab] = useState<Tab>('基本玩法');
    const low = lowestRank(rules.deckSize);
    const deckText = rules.deckSize === 52 ? '52 張（2～A，電影版）' : `${rules.deckSize} 張（每種花色 ${rankLabel(low)}～A）`;
    const suitText = rules.suits === 'cn' ? '♠ > ♥ > ♣ > ♦' : '♠ > ♥ > ♦ > ♣';
    const capFractions = rules.showHandFrom === 'fifth' ? '1/4、1/2、3/4、全部' : rules.showHandFrom === 'any' ? '每一輪都可以下到梭哈額' : '1/4、1/2、全部、全部';
    const wheel = rules.deckSize === 52 ? 'A-2-3-4-5 算最小的順子' : rules.aceLow ? `A-${rankLabel(low)}-${rankLabel(low + 1)}-${rankLabel(low + 2)}-${rankLabel(low + 3)} 算最小的順子` : `A-${rankLabel(low)}-${rankLabel(low + 1)}-${rankLabel(low + 2)}-${rankLabel(low + 3)} 不算順子`;
    const ranks: [string, string][] = [
        ['同花順', '同花色的順子，例如 ♠10 J Q K A'],
        ['鐵支', '四張同點數，例如 K K K K 9'],
        ...(rules.flushOverFullHouse
            ? ([['同花', '五張同花色（本房：同花大於葫蘆）'], ['葫蘆', '三條加一對，例如 Q Q Q 9 9']] as [string, string][])
            : ([['葫蘆', '三條加一對，例如 Q Q Q 9 9'], ['同花', '五張同花色']] as [string, string][])),
        ['順子', `五張連續點數，例如 9 10 J Q K；${wheel}`],
        ['三條', '三張同點數'],
        ['兩對', '兩個對子'],
        ['一對', '兩張同點數'],
        ['散牌', '以上都不是，比最大的那張'],
    ];
    return (
        <div className="absolute inset-0 z-[60] bg-black/60 grid place-items-center mj-fade-in" onClick={onClose}>
            <div data-zone="rules" ref={dialogRef} role="dialog" aria-modal="true" aria-label="梭哈規則" className="mj-panel mj-pop rounded-2xl w-[720px] max-h-[620px] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="flex items-center px-5 pt-4 pb-2">
                    <div className="text-[22px] font-black text-[#ffe7a8]">梭哈規則</div>
                    <span className="ml-3 text-[13px] font-bold text-[#cfe9d8]">港式五張・這一桌 {players} 人</span>
                    <button className="ml-auto mj-icon-btn" onClick={onClose} title="關閉（Esc）"><X size={16} />關閉</button>
                </div>
                <div className="flex gap-1.5 px-5 pb-2">
                    {TABS.map(t => (
                        <button key={t} aria-pressed={tab === t} className={`mj-icon-btn ${tab === t ? 'is-on' : ''}`} onClick={() => setTab(t)}>{t}</button>
                    ))}
                </div>
                <div key={tab} tabIndex={0} className="mj-scroll overflow-y-auto px-5 pb-5 text-[14.5px] leading-relaxed text-[#efe4c8]">
                    {tab === '基本玩法' && (
                        <div>
                            <Row k="用牌" v={`${deckText}，不用鬼牌。花色只在點數比不出高下時用：${suitText}`} />
                            <Row k="底注" v={`每手開始每人先放底注 ${formatChips(rules.ante)}（${rules.mode === 'knockout' ? `淘汰制每 ${rules.doubleEvery} 手加倍` : '整場不變'}）；起始籌碼 ${formatChips(startChipsOf(rules))}`} />
                            <Row k="發牌" v={rules.chooseUp ? '每人先發兩張暗牌，自己選一張亮出來當明牌，另一張是底牌（只有自己看得到）' : '每人先發一張底牌（只有自己看得到），再發一張明牌'} />
                            <Row k="流程" v="之後每一輪每人再發一張明牌，最多五張；每發一輪就下注一輪，共四輪" />
                            <Row k="先說話" v="每一輪由明牌牌面最大的人先說話，再依座位順序（往右）輪流" />
                            <Row k="動作" v={`過牌（沒人下注時）、下注、跟注、加注、梭哈、棄牌。每人每輪最多加注一次${rules.mustOpen ? '；本房規定首家要下注，不能過牌' : ''}`} />
                            <Row k="勝負" v="只剩一人沒棄牌時他直接贏得彩池，不必亮底牌；最後一輪下注完還有兩人以上，就全部亮出底牌比牌型" />
                            <Row k="場次" v={rules.mode === 'hands' ? `局數制：打 ${rules.totalHands} 手，依籌碼排名；籌碼不夠一次底注就出局` : rules.mode === 'knockout' ? '淘汰制：打到只剩一人有籌碼' : '休閒：不限手數，籌碼不夠時自動補回起始籌碼，不計排名'} />
                        </div>
                    )}
                    {tab === '牌型大小' && (
                        <div>
                            <div className="mb-2 text-[13.5px] text-[#cfe9d8]">由大到小：</div>
                            {ranks.map(([k, v], i) => <Row key={k} k={`${i + 1}. ${k}`} v={v} />)}
                            <div className="mt-3 text-[13.5px] text-[#d9ccad]">
                                {rules.compare === 'main'
                                    ? '同牌型只比主牌（例如一對比對子的點數），主牌一樣再比主牌的花色。'
                                    : '同牌型先由大到小逐張比點數（含踢腳），點數全部一樣再比主牌的花色。'}
                                所以不會平手。明牌最大的人先說話，也用同一套比法。
                            </div>
                        </div>
                    )}
                    {tab === '下注與梭哈' && (
                        <div>
                            <Row k="上限制度" v={CAP_TEXT[rules.cap] + (rules.cap === 'limit' ? `（${rules.limitUnits} 倍底注）` : '')} />
                            <Row k="各輪上限" v={`本手累計下注最多到梭哈額的：${capFractions}（第 1～4 輪）`} />
                            <Row k="梭哈" v={`${showHandTimingText(rules.showHandFrom)}才可以梭哈。有人梭哈後，其他人只能跟或棄牌；之後不再下注，直接把牌發完開牌`} />
                            <Row k="最小加注" v="加注至少要加上一次下注或加注的差額（本輪開始時是一個底注）；剛好加到上限時例外" />
                            <Row k="金額" v="下注、加注都說「本手累計到多少」：例如加注到 600，表示這一手你一共押了 600" />
                        </div>
                    )}
                    {tab === '計時與託管' && (
                        <div>
                            {rules.turnSeconds ? <>
                                <Row k="每步" v={`${rules.turnSeconds} 秒${rules.chooseUp ? `；選明牌 ${rules.chooseSeconds} 秒` : ''}。發牌、開牌的動畫時間不算`} />
                                <Row k="延時額度" v={`每人每場 ${rules.timeBankSeconds} 秒：每步的時間用完會自動動用（圈圈變橘色），用完不補`} />
                                <Row k="逾時" v="能過牌就自動過牌，否則自動棄牌；不會自動跟注或梭哈。連續 2 次逾時改為託管" />
                            </> : <Row k="行動時間" v="不計時" />}
                            <Row k="託管" v="輪到你時 2 秒後「能過就過，否則棄牌」，隨時可以取消" />
                            <Row k="斷線" v="牌局不會暫停；斷線約 20 秒後由系統替你過牌或棄牌，回來就交還" />
                            <Row k="中途離開" v={`這一手視同棄牌；之後${rules.botTakeover ? '由電腦接手你的位子' : '你的位子改為託管'}，排名列最後`} />
                        </div>
                    )}
                    {tab === '操作說明' && (
                        <div>
                            <Row k="下注" v="按「下注」或「加注」打開金額面板：點快捷金額（一個底注、兩個底注、半池、一池、最大）或拖滑桿，再按確定" />
                            <Row k="梭哈" v="按「梭哈」後要再按一次確認；能免費過牌時，「棄牌」也要按兩次，避免誤按" />
                            <Row k="預選" v="有人加注時，「過牌」和指定金額的「跟注」會自動取消。「過牌／棄牌」和「跟任何注」會持續有效到本輪結束。" />
                            <Row k="快捷鍵" v="F 棄牌、C 或空白鍵 過牌／跟注、R 下注／加注（↑↓ 調金額、Enter 確定）、S 梭哈、Esc 取消" />
                            <Row k="提示" v="每個人的牌下面有明牌的牌型；你自己的提示包含底牌" />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
