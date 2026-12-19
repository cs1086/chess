import { SlidersHorizontal } from 'lucide-react';
import type { GameType, Room } from '../../types';
import { visibleOptions } from '../../games/options';

interface GameSettingsProps {
    room: Room;
    isHost: boolean;
    onChange: (change: { options?: Record<string, string>; fillWithBots?: boolean }) => void;
}

export function Options({game, options, bots, disabled, onChange}: {
    game: GameType; options?: Record<string,string>; bots: boolean; disabled?: boolean;
    onChange: (value: Record<string,string>) => void;
}) {
    return visibleOptions(game, options, bots).map(({ def, choices, value }) => (
        <label className={choices.some(c => c.label.length > 18) ? 'long-option' : undefined} key={def.key}>{def.label}
            <select title={choices.find(c => c.value === value)?.label} disabled={disabled} value={value} onChange={e => onChange({ [def.key]: e.target.value })}>
                {choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
        </label>
    ));
}

export function GameSettings({room, isHost, onChange}: GameSettingsProps) {
    return <section data-zone="game-settings" className="panel settings">
        <div className="bar">
            <h2><SlidersHorizontal/>對局設定</h2>
            <small>{isHost ? '變更後需重新準備' : '由房主設定'}</small>
        </div>
        <div className="form-grid">
            <label>對手
                <select disabled={!isHost} value={room.fillWithBots ? 'bot' : 'human'}
                    onChange={e => onChange({ fillWithBots: e.target.value === 'bot' })}>
                    <option value="human">等真人加入</option>
                    <option value="bot">電腦補位</option>
                </select>
            </label>
            <Options game={room.gameType} options={room.options} bots={room.fillWithBots}
                disabled={!isHost} onChange={options => onChange({options})}/>
        </div>
    </section>;
}
