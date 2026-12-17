import React from 'react';
import { MonitorSmartphone } from 'lucide-react';

interface SessionKickedProps {
    userId: string;
    onResume: () => void;
    onLogout: () => void;
}

/** 這個帳號在別的裝置或分頁登入了：這個分頁停下來，讓玩家決定要在這裡繼續，還是登出 */
export const SessionKicked: React.FC<SessionKickedProps> = ({ userId, onResume, onLogout }) => (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-900 text-white p-4">
        <div className="w-full max-w-md p-8 bg-gray-800 rounded-3xl shadow-2xl border border-gray-700 text-center">
            <MonitorSmartphone size={44} className="mx-auto mb-4 text-red-400" />
            <h1 className="text-2xl font-black mb-3">帳號已在別處使用中</h1>
            <p className="text-gray-300 leading-relaxed mb-8">
                「<span className="font-bold text-white">{userId}</span>」剛剛在其他裝置或分頁登入，這個分頁已經停止連線。
            </p>
            <div className="space-y-3">
                <button
                    onClick={onResume}
                    className="w-full py-4 bg-red-600 hover:bg-red-700 text-white font-black rounded-2xl transform active:scale-95 transition-all shadow-lg shadow-red-900/40 text-lg"
                >
                    在這裡繼續
                </button>
                <button
                    onClick={onLogout}
                    className="w-full py-3 bg-gray-700 hover:bg-gray-600 text-gray-200 font-bold rounded-2xl transition-all"
                >
                    登出，換別的 ID
                </button>
            </div>
            <p className="mt-6 text-xs text-gray-500">按「在這裡繼續」後，另一邊會改成停止連線。</p>
        </div>
    </div>
);
