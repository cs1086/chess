import { useEffect, useState } from 'react';

interface GameLoadingProps {
    /** 資料庫裡找不到這一盤（被清除了，或是舊版房間根本沒有牌局資料） */
    missing: boolean;
    /** 改版前的舊牌局（例如舊版暗棋）：資料還在，但新版沒辦法接著下 */
    legacy?: boolean;
    seated: boolean;
    onBack: () => void;
}

/**
 * 牌局資料還在讀取：平常一下子就好。確定找不到資料超過 2 秒（剛開局的瞬間也可能短暫讀不到），
 * 就說明原因、讓人回到房間，不會一直卡在「載入中」。
 */
export function GameLoading({ missing, legacy = false, seated, onBack }: GameLoadingProps) {
    const [waited, setWaited] = useState(false);
    useEffect(() => {
        if (!missing) return;
        const t = setTimeout(() => setWaited(true), 2000);
        return () => clearTimeout(t);
    }, [missing]);
    const stuck = legacy || (missing && waited);
    return (
        <div className="fixed inset-0 grid place-items-center bg-[#071b19] text-[#e9dcc0]">
            <div className="flex flex-col items-center gap-4 px-6 text-center">
                <div className="text-[16px] font-bold tracking-wider">{legacy ? '這是舊版的牌局' : stuck ? '找不到這一盤的資料' : '載入中…'}</div>
                {stuck && (
                    <>
                        <div className="text-[14px] text-[#cbb892]">
                            {legacy ? '遊戲已經改版，這一盤沒辦法接著下。回到房間就能開新的一盤。' : '這一盤可能已經結束或被清除了'}
                        </div>
                        <button
                            onClick={onBack}
                            className="px-6 py-2 rounded-lg bg-[#126855] text-white text-[15px] font-bold hover:bg-[#19826a]"
                        >
                            {seated ? '回到房間' : '回到大廳'}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}
