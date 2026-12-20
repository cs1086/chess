import React, { useState } from 'react';
import { X } from 'lucide-react';
import { BASE_POINTS, POINTS_PER_FAN } from '../../utils/mahjongScoring';
import { useModalKeys } from './useModalKeys';

const FAN_TABLE: [string, string, string][] = [
    ['莊家', '1', '莊家胡牌或莊家放槍、被自摸；連 N 拉 N 再加 2N 台'],
    ['門清', '1', '沒有吃、碰、明槓（暗槓不影響）'],
    ['自摸', '1', '自己摸到胡牌'],
    ['門清自摸', '3', '門清又自摸（取代門清、自摸）'],
    ['獨聽', '1', '只聽一種牌（邊張、中洞、單吊）'],
    ['圈風、門風', '各 1', '風牌刻子剛好是圈風或自己的門風'],
    ['三元牌', '每組 1', '中、發、白的刻子'],
    ['正花', '每張 1', '花牌的號碼和自己的座位相同'],
    ['花槓', '每組 2', '春夏秋冬或梅蘭菊竹集滿一組'],
    ['搶槓', '1', '胡別人加槓的那張牌'],
    ['槓上開花', '1', '槓牌或補花後補到的牌自摸'],
    ['海底撈月', '1', '摸最後一張牌自摸'],
    ['河底撈魚', '1', '胡最後一張打出的牌'],
    ['平胡', '2', '無花、無字、全是順子；眼要先湊好，胡的那張是兩面聽；不能自摸'],
    ['全求人', '2', '五組都是吃碰來的，最後單吊別人打的牌'],
    ['三暗刻／四暗刻／五暗刻', '2／5／8', '手中自己摸齊的刻子'],
    ['碰碰胡', '4', '全部是刻子'],
    ['混一色', '4', '只有一種花色加上字牌'],
    ['小三元', '4', '中發白兩組刻子加一組眼（不再另算三元牌）'],
    ['清一色', '8', '全部同一種花色'],
    ['大三元', '8', '中發白三組刻子（不再另算三元牌）'],
    ['小四喜', '8', '東南西北三組刻子加一組眼（圈風、門風另外算）'],
    ['八仙過海', '8', '集齊八張花直接胡牌，算自摸，其他每家都要付'],
    ['七搶一', '8', '拿到七張花時，搶走別人手上的第八張，由被搶的人付'],
    ['人胡', '8', '閒家還沒打過牌、也還沒有人吃碰槓時，胡別人打的牌（不另算門清）'],
    ['字一色', '16', '全部是字牌；可以再加碰碰胡、三元、四喜、風牌的台'],
    ['大四喜', '16', '東南西北四組刻子（不再另算風牌）'],
    ['地胡', '16', '閒家第一次摸牌就自摸，之前沒有人吃碰槓（不另算門清、自摸）'],
    ['天胡', '24', '莊家開門就胡牌（不另算門清、自摸、獨聽）'],
];

const TABS = ['基本規則', '台數表', '操作說明'] as const;

export const MahjongRules: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const [tab, setTab] = useState<(typeof TABS)[number]>('基本規則');
    const dialogRef = useModalKeys(onClose);
    return (
        <div className="absolute inset-0 z-[70] bg-black/60 grid place-items-center mj-fade-in" onClick={onClose}>
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="台灣麻將規則" className="mj-panel mj-pop rounded-2xl w-[820px] h-[600px] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
                <div className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-[#e9c46a]/20">
                    <div className="text-[22px] font-black text-[#ffe7a8] mr-4">台灣十六張麻將</div>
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
                            <p><b className="text-[#ffd54a]">牌：</b>萬、筒、條各 1～9 四張，東南西北中發白各四張，加上春夏秋冬、梅蘭菊竹八張花，共 144 張。花牌的號碼 1～4 對應東南西北。</p>
                            <p><b className="text-[#ffd54a]">開局：</b>擲骰決定莊家。每人 16 張，莊家多拿一張先打。摸到花牌要亮出來，從牌尾補一張。</p>
                            <p><b className="text-[#ffd54a]">胡牌：</b>五組（順子或刻子，吃碰槓的也算）加一對眼，共 17 張。</p>
                            <p><b className="text-[#ffd54a]">吃碰槓：</b>只有下家可以吃；任何人都可以碰、明槓。同時有人要時，胡 ＞ 碰、槓 ＞ 吃：你選了比較低的動作，要等可以做更優先動作的人都放棄才會成立。兩家都能胡時，由放槍者的下家優先（截胡，不會一炮多響）。最後一張打出的牌只能胡，不能吃碰槓。</p>
                            <p><b className="text-[#ffd54a]">暗槓、加槓：</b>自己摸牌後才能槓，吃碰後不能馬上槓；牌牆已經補不到牌時不能槓。別人加槓的那張如果是你要胡的牌，可以搶槓。</p>
                            <p><b className="text-[#ffd54a]">花牌：</b>摸到花要亮出來，從牌尾補一張。一個人集齊八張花（八仙過海），或拿到七張花時別人摸到第八張（七搶一），立刻胡牌，最後一張牌也一樣。</p>
                            <p><b className="text-[#ffd54a]">過水：</b>能胡別人的牌卻不胡（包括改選吃、碰、槓），到自己下次摸牌前（補花、槓後補牌也算），不能再胡別人打的牌；自摸不受影響。</p>
                            <p><b className="text-[#ffd54a]">流局：</b>牌牆只剩最後 16 張時還沒人胡，這局流局，莊家連莊。</p>
                            <p><b className="text-[#ffd54a]">算錢：</b>底 {BASE_POINTS}、每台 {POINTS_PER_FAN}。放槍由放槍的人付；自摸由其他每家各付一份。莊家台只算在莊家有關的那一份。沒有台數也能胡，只收底。</p>
                            <p><b className="text-[#ffd54a]">一將：</b>四人打 16 局、三人打 12 局（東南西北四圈）。莊家胡牌或流局時連莊，連莊不算局數。</p>
                        </div>
                    )}
                    {tab === '台數表' && (
                        <table className="w-full border-separate border-spacing-y-1">
                            <thead>
                                <tr className="text-[13px] text-[#bfae86] text-left">
                                    <th className="font-bold pl-3 w-[210px]">名稱</th>
                                    <th className="font-bold w-[84px]">台數</th>
                                    <th className="font-bold">條件</th>
                                </tr>
                            </thead>
                            <tbody>
                                {FAN_TABLE.map(([name, fan, desc]) => (
                                    <tr key={name} className="bg-black/25">
                                        <td className="pl-3 py-1.5 rounded-l-lg font-bold text-[#fff1c8]">{name}</td>
                                        <td className="font-black text-[#ffd54a]">{fan}</td>
                                        <td className="pr-3 rounded-r-lg text-[14px] text-[#e2d6b8]">{desc}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                    {tab === '操作說明' && (
                        <div className="space-y-3">
                            <p><b className="text-[#ffd54a]">打牌：</b>點一下選牌，再點一下（或連點兩下）打出。也可以用 ← → 選牌、Enter 打出。</p>
                            <p><b className="text-[#ffd54a]">聽牌提示：</b>打掉後就能聽牌的牌，上面會標「聽」；選起來會顯示會聽哪些牌、還剩幾張。</p>
                            <p><b className="text-[#ffd54a]">吃碰槓胡：</b>出現按鈕時點選，或按 H 胡、G 槓、P 碰、C 吃、空白鍵過。能吃好幾種時會讓你選。</p>
                            <p><b className="text-[#ffd54a]">時間：</b>預設不計時。開啟計時後，打牌 15 秒、吃碰槓胡 10 秒。時間到會替你打掉剛摸的牌；連續兩次超時會自動托管，按「取消托管」就能拿回來。</p>
                            <p><b className="text-[#ffd54a]">離開：</b>牌局中離開，你的位子改由電腦托管，其他人可以繼續打。</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
