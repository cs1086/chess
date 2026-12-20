import { useState } from 'react';
import { Bot, Eye, Plus } from 'lucide-react';
import type { GameType } from '../../types';
import { GAME_CONFIGS } from '../../utils/gameConfig';
import { resolveOptions, visibleOptions } from '../../games/options';
import { Modal, Piece } from '../Common/Club';
import { Options } from '../Room/GameSettings';

export interface CreateRoomModalProps {
    initial: GameType;
    onClose: () => void;
    onCreate: (gameType: GameType, password?: string, allowSpectators?: boolean, fillWithBots?: boolean, options?: Record<string, string>) => Promise<void>;
}

export function CreateRoomModal({initial, onClose, onCreate}: CreateRoomModalProps) {
    const [game, setGame] = useState(initial);
    const [password, setPassword] = useState('');
    const [watch, setWatch] = useState(false);
    const [bots, setBots] = useState(false);
    const [values, setValues] = useState<Partial<Record<GameType, Record<string, string>>>>({});
    const [sending, setSending] = useState(false);
    const options = values[game];
    const shown = visibleOptions(game, options, bots);
    return <Modal title="建立房間" onClose={onClose} wide={shown.length > 3}>
        <form data-zone="create-room" onSubmit={async e => {
            e.preventDefault();
            setSending(true);
            try { await onCreate(game, password, watch, bots, resolveOptions(game, options, bots)); }
            finally { setSending(false); onClose(); }
        }}>
            <div className="scroll form-body">
                <div className="row choice">
                    <Piece game={game}/>
                    <label>遊戲類型
                        <select value={game} onChange={e => setGame(e.target.value as GameType)}>
                            {Object.entries(GAME_CONFIGS).map(([key, config]) => <option key={key} value={key}>{config.name}</option>)}
                        </select>
                    </label>
                </div>
                <div className="form-grid">
                    <label className="switch"><Bot/>電腦補位<input type="checkbox" checked={bots} onChange={e => setBots(e.target.checked)}/></label>
                    <label className="switch"><Eye/>開放觀戰<input type="checkbox" checked={watch} onChange={e => setWatch(e.target.checked)}/></label>
                </div>
                {shown.length > 0 && <div className="form-grid">
                    <Options game={game} bots={bots} options={options}
                        onChange={v => setValues({...values, [game]: {...options, ...v}})} />
                </div>}
                <label>房間密碼 <small>選填</small>
                    <input type="password" placeholder="留空即可自由加入" autoComplete="new-password" value={password}
                        maxLength={32} onChange={e => setPassword(e.target.value)}/>
                </label>
            </div>
            <div className="actions row">
                <button className="btn" type="button" onClick={onClose}>取消</button>
                <button className="btn gold" disabled={sending}><Plus size={18}/>{sending ? '建立中…' : '建立房間'}</button>
            </div>
        </form>
    </Modal>;
}
