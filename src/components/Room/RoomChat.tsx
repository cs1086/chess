import { useEffect, useRef, useState } from 'react';
import { Send, MessageSquare } from 'lucide-react';
import type { ChatMessage, UserProfile } from '../../types';

interface RoomChatProps {
    messages: ChatMessage[];
    currentUser: UserProfile;
    onSendMessage: (content: string) => void;
}

export function RoomChat({messages, currentUser, onSendMessage}: RoomChatProps) {
    const [text, setText] = useState('');
    const log = useRef<HTMLDivElement>(null);
    const lastId = messages.at(-1)?.id;
    useEffect(() => {
        if (log.current) log.current.scrollTop = log.current.scrollHeight;
    }, [lastId]);
    return <aside className="panel messages">
        <h2><MessageSquare/>房間聊天</h2>
        <div className="scroll" ref={log} role="log" aria-label="聊天紀錄">
            {!messages.length && <p>和同桌的玩家打個招呼吧！</p>}
            {messages.map(m => <div key={m.id} className={m.from === currentUser.id ? 'mine' : ''}>
                <small>{m.fromName} · {new Date(m.timestamp).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false})}</small>
                <div>{m.content}</div>
            </div>)}
        </div>
        <form className="row" onSubmit={e => {
            e.preventDefault();
            if (!text.trim()) return;
            onSendMessage(text.trim());
            setText('');
        }}>
            <input value={text} onChange={e => setText(e.target.value)} maxLength={300} placeholder="輸入訊息…" aria-label="聊天訊息"/>
            <button aria-label="傳送訊息" className="btn jade icon-btn" disabled={!text.trim()}><Send size={18}/></button>
        </form>
    </aside>;
}
