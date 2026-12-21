import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { VOICE_IDLE, VoiceMesh } from './voice';

const noSubscribe = () => () => undefined;
const idleStatus = () => VOICE_IDLE;

/**
 * 加入這一局的語音（enabled 為 false 時離開）。userId 是坐在桌上的自己或觀戰者；speaker 表示自己是會發言的玩家。
 * 斷線時 enabled 會變成 false：重新連上後用新的代號加入，其他人會重新連線。
 */
export function useWerewolfVoice(gameId: string, userId: string | undefined, speaker: boolean, enabled: boolean) {
    const mesh = useMemo(() => (enabled && userId ? new VoiceMesh(gameId, userId, speaker) : null), [enabled, gameId, userId, speaker]);
    useEffect(() => {
        if (!mesh) return;
        mesh.join();
        if (import.meta.env.DEV) (window as unknown as { __wwVoice?: VoiceMesh }).__wwVoice = mesh;
        return () => mesh.leave();
    }, [mesh]);
    const status = useSyncExternalStore(mesh ? mesh.subscribe : noSubscribe, mesh ? mesh.getStatus : idleStatus);
    return { mesh, status };
}
