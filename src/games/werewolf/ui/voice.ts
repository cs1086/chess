import { onChildAdded, onDisconnect, onValue, push, ref, remove, serverTimestamp, set, type Unsubscribe } from 'firebase/database';
import { db } from '../../../firebase/config';

/*
 * 狼人殺語音：按住說話。只有輪到發言（或發表遺言）的人說話，其他人才聽得到。
 * - 點對點（WebRTC）：聲音直接在玩家之間傳送，不經過伺服器，也不錄音。
 *   Firebase 只用來交換連線資訊（games/{id}/voice），對方收到就刪掉。
 * - 每位真人玩家都和其他人連線（觀戰者彼此不用連）。平常不送聲音，按住按鈕時才接上麥克風。
 * - 收聽端只播放「現在可以發言的人」的聲音，就算有人在別的時候送出聲音也聽不到。
 * - 預設只用公開的 STUN 伺服器。部分網路（例如某些行動網路、公司網路）要經過 TURN 中繼才連得上，
 *   可以在建置時設定 VITE_TURN_URLS（逗號分隔）、VITE_TURN_USERNAME、VITE_TURN_CREDENTIAL。
 */

const STUN: RTCIceServer = { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] };
/** 連線失敗時，主動的一方重試幾次 */
const MAX_RETRIES = 2;

function iceServers(): RTCIceServer[] {
    const env = import.meta.env;
    const urls = String(env.VITE_TURN_URLS ?? '').split(',').map(u => u.trim()).filter(Boolean);
    if (!urls.length) return [STUN];
    return [STUN, { urls, username: String(env.VITE_TURN_USERNAME ?? ''), credential: String(env.VITE_TURN_CREDENTIAL ?? '') }];
}

export type MicState = 'off' | 'asking' | 'on' | 'denied' | 'error';

export interface VoiceStatus {
    /** 已加入語音 */
    joined: boolean;
    /** 需要連線的人數 */
    expected: number;
    /** 已經連上的人數 */
    connected: number;
    /** 連不上的人數（多半是網路限制） */
    failed: number;
    /** 正在按住說話的人 */
    talking: string[];
    /** 瀏覽器擋住自動播放，要點一下畫面才聽得到 */
    blocked: boolean;
    mic: MicState;
}

export const VOICE_IDLE: VoiceStatus = { joined: false, expected: 0, connected: 0, failed: 0, talking: [], blocked: false, mic: 'off' };

interface Presence { session: string; speaker: boolean }

/** 連線訊號：fs 是送出者這次加入的代號，ts 是收件者的代號（對不上就是舊的訊號） */
interface Signal { from: string; fs: string; ts: string; kind: 'offer' | 'answer' | 'ice'; sdp?: string; cand?: string }

interface Peer {
    id: string;
    session: string;
    /** 由代號比較小的一方發起連線，避免兩邊同時發起 */
    offerer: boolean;
    pc: RTCPeerConnection;
    sender: RTCRtpSender | null;
    audio: HTMLAudioElement;
    queued: RTCIceCandidateInit[];
    described: boolean;
    /** 在語音名單上看過這個代號（收到邀請時對方可能還沒出現在名單上） */
    present: boolean;
    retries: number;
    failed: boolean;
}

const randomId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** 兩個人要不要連線：至少一方是會說話的玩家 */
export const shouldConnect = (meSpeaker: boolean, otherSpeaker: boolean) => meSpeaker || otherSpeaker;

function readRoster(raw: unknown): Record<string, Presence> {
    const out: Record<string, Presence> = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
        const v = value as Partial<Presence> | null;
        if (v && typeof v.session === 'string' && v.session) out[id] = { session: v.session, speaker: v.speaker === true };
    }
    return out;
}

const sameStatus = (a: VoiceStatus, b: VoiceStatus) => a.joined === b.joined && a.expected === b.expected && a.connected === b.connected
    && a.failed === b.failed && a.blocked === b.blocked && a.mic === b.mic && a.talking.join('|') === b.talking.join('|');

/**
 * 一局狼人殺的語音連線。建構時不做任何事；join() 加入、leave() 離開（可以重複加入）。
 * 畫面用 subscribe / getStatus 取得狀態（配合 useSyncExternalStore）。
 */
export class VoiceMesh {
    private session = '';
    private peers = new Map<string, Peer>();
    private roster: Record<string, Presence> = {};
    /** games/{id}/voice/talk：誰按住說話（值是那次加入的代號） */
    private talkRaw: Record<string, unknown> = {};
    private offs: Unsubscribe[] = [];
    private box: HTMLDivElement | null = null;
    private stream: MediaStream | null = null;
    private track: MediaStreamTrack | null = null;
    private asking: Promise<MediaStream | null> | null = null;
    private wantTalk = false;
    private audible = new Set<string>();
    private blocked = false;
    private mic: MicState = 'off';
    private status: VoiceStatus = VOICE_IDLE;
    private listeners = new Set<() => void>();
    private readonly gameId: string;
    private readonly me: string;
    private readonly speaker: boolean;

    constructor(gameId: string, me: string, speaker: boolean) {
        this.gameId = gameId;
        this.me = me;
        this.speaker = speaker;
    }

    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => { this.listeners.delete(fn); };
    };

    getStatus = () => this.status;

    private path(...parts: string[]) {
        return ref(db, ['games', this.gameId, 'voice', ...parts].join('/'));
    }

    join() {
        if (this.session) return;
        const session = randomId();
        this.session = session;
        this.box = document.createElement('div');
        this.box.hidden = true;
        this.box.dataset.wwVoice = this.me;
        document.body.appendChild(this.box);
        const me = this.path('peers', this.me);
        const inbox = this.path('inbox', this.me);
        void onDisconnect(me).remove();
        void onDisconnect(inbox).remove();
        void onDisconnect(this.path('talk', this.me)).remove();
        void set(me, { session, speaker: this.speaker, at: serverTimestamp() }).catch(err => console.warn('加入語音失敗', err));
        this.offs.push(onChildAdded(inbox, snap => {
            void remove(snap.ref);
            void this.receive(snap.val() as Signal | null);
        }));
        this.offs.push(onValue(this.path('peers'), snap => {
            this.roster = readRoster(snap.val());
            this.reconcile();
        }));
        this.offs.push(onValue(this.path('talk'), snap => {
            this.talkRaw = (snap.val() as Record<string, unknown> | null) ?? {};
            this.emit();
        }));
        this.emit();
    }

    leave() {
        if (!this.session) return;
        const refs = [this.path('peers', this.me), this.path('inbox', this.me), this.path('talk', this.me)];
        this.releaseMic();
        for (const off of this.offs) off();
        this.offs = [];
        for (const peer of [...this.peers.values()]) this.closePeer(peer);
        this.peers.clear();
        for (const r of refs) {
            void onDisconnect(r).cancel();
            void remove(r);
        }
        this.box?.remove();
        this.box = null;
        this.roster = {};
        this.talkRaw = {};
        this.session = '';
        this.blocked = false;
        this.emit();
    }

    /** 只播放這些人的聲音（現在可以發言的人） */
    setAudible(ids: string[]) {
        this.audible = new Set(ids);
        for (const p of this.peers.values()) p.audio.muted = !this.audible.has(p.id);
    }

    /** 使用者點了畫面：之前被瀏覽器擋住的播放再試一次 */
    resume() {
        for (const p of this.peers.values()) if (p.audio.srcObject && p.audio.paused) this.play(p.audio);
    }

    /** 按下說話：第一次會詢問麥克風權限 */
    async talk() {
        this.wantTalk = true;
        const stream = await this.microphone();
        if (!stream || !this.wantTalk || !this.session) return;
        const track = stream.getAudioTracks()[0];
        if (!track) return;
        this.track = track;
        for (const p of this.peers.values()) void p.sender?.replaceTrack(track).catch(() => undefined);
        void set(this.path('talk', this.me), this.session);
        this.setMic('on');
    }

    /** 放開：停止送出聲音（麥克風先留著，同一次發言再按就不用重新開） */
    hush() {
        this.wantTalk = false;
        if (this.track) {
            this.track = null;
            for (const p of this.peers.values()) void p.sender?.replaceTrack(null).catch(() => undefined);
            if (this.session) void remove(this.path('talk', this.me));
        }
        if (this.mic === 'on') this.setMic('off');
    }

    /** 發言結束：關掉麥克風（瀏覽器的錄音提示也會消失） */
    releaseMic() {
        this.hush();
        if (this.stream) {
            for (const t of this.stream.getTracks()) t.stop();
            this.stream = null;
        }
    }

    /** 測試用：每個連線收到多少聲音 */
    async stats() {
        const out: { id: string; state: string; bytes: number; level: number; muted: boolean; paused: boolean }[] = [];
        for (const p of this.peers.values()) {
            let bytes = 0;
            let level = 0;
            (await p.pc.getStats()).forEach((r: Record<string, unknown>) => {
                if (r.type === 'inbound-rtp' && r.kind === 'audio') {
                    bytes += Number(r.bytesReceived) || 0;
                    level = Math.max(level, Number(r.audioLevel) || 0);
                }
            });
            out.push({ id: p.id, state: p.pc.connectionState, bytes, level, muted: p.audio.muted, paused: p.audio.paused });
        }
        return out;
    }

    private microphone(): Promise<MediaStream | null> {
        if (this.stream?.getAudioTracks().some(t => t.readyState === 'live')) return Promise.resolve(this.stream);
        if (!navigator.mediaDevices?.getUserMedia) {
            this.setMic('error');
            return Promise.resolve(null);
        }
        if (!this.asking) {
            this.setMic('asking');
            this.asking = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
                .then(stream => {
                    this.stream = stream;
                    if (this.mic === 'asking') this.setMic('off');
                    return stream;
                }, (err: unknown) => {
                    const name = (err as { name?: string } | null)?.name;
                    this.setMic(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error');
                    return null;
                })
                .finally(() => { this.asking = null; });
        }
        return this.asking;
    }

    private reconcile() {
        for (const [id, info] of Object.entries(this.roster)) {
            if (id === this.me || !shouldConnect(this.speaker, info.speaker)) continue;
            const peer = this.peers.get(id);
            if (peer && peer.session === info.session) {
                peer.present = true;
                continue;
            }
            if (peer) this.closePeer(peer);
            if (this.me < id) this.open(id, info.session, true);
        }
        for (const peer of [...this.peers.values()]) {
            const info = this.roster[peer.id];
            if ((info && info.session !== peer.session) || (!info && peer.present)) this.closePeer(peer);
        }
        this.emit();
    }

    private open(id: string, session: string, offerer: boolean): Peer {
        const pc = new RTCPeerConnection({ iceServers: iceServers() });
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.dataset.peer = id;
        audio.muted = !this.audible.has(id);
        // 瀏覽器可能在取消靜音時暫停播放（使用者還沒點過畫面）：再試一次，不行就請使用者點一下
        audio.onpause = () => {
            if (audio.srcObject && this.peers.get(id)?.audio === audio) this.play(audio);
        };
        this.box?.appendChild(audio);
        const peer: Peer = {
            id, session, offerer, pc, sender: null, audio, queued: [], described: false,
            present: this.roster[id]?.session === session, retries: 0, failed: false,
        };
        this.peers.set(id, peer);
        pc.onicecandidate = e => {
            if (e.candidate) this.send(peer, { kind: 'ice', cand: JSON.stringify(e.candidate.toJSON()) });
        };
        pc.ontrack = e => {
            audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
            this.play(audio);
        };
        pc.onconnectionstatechange = () => this.watch(peer);
        if (offerer) {
            const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
            peer.sender = transceiver.sender;
            if (this.track) void transceiver.sender.replaceTrack(this.track).catch(() => undefined);
            void this.offer(peer);
        }
        return peer;
    }

    private async offer(peer: Peer) {
        try {
            const offer = await peer.pc.createOffer();
            if (this.peers.get(peer.id) !== peer) return;
            await peer.pc.setLocalDescription(offer);
            this.send(peer, { kind: 'offer', sdp: offer.sdp ?? '' });
        } catch (err) {
            console.warn('語音連線失敗', err);
        }
    }

    private async receive(m: Signal | null) {
        if (!m || !this.session || m.ts !== this.session || typeof m.from !== 'string' || m.from === this.me) return;
        try {
            if (m.kind === 'offer' && m.sdp) {
                const old = this.peers.get(m.from);
                if (old) this.closePeer(old);
                const peer = this.open(m.from, m.fs, false);
                if (old?.session === m.fs) peer.retries = old.retries;
                await peer.pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
                const transceiver = peer.pc.getTransceivers()[0];
                if (transceiver) {
                    transceiver.direction = 'sendrecv';
                    peer.sender = transceiver.sender;
                    if (this.track) await transceiver.sender.replaceTrack(this.track);
                }
                const answer = await peer.pc.createAnswer();
                if (this.peers.get(peer.id) !== peer) return;
                await peer.pc.setLocalDescription(answer);
                this.send(peer, { kind: 'answer', sdp: answer.sdp ?? '' });
                await this.described(peer);
            } else if (m.kind === 'answer' && m.sdp) {
                const peer = this.peers.get(m.from);
                if (!peer || peer.session !== m.fs || !peer.offerer || peer.pc.signalingState !== 'have-local-offer') return;
                await peer.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
                await this.described(peer);
            } else if (m.kind === 'ice' && m.cand) {
                const peer = this.peers.get(m.from);
                if (!peer || peer.session !== m.fs) return;
                const cand = JSON.parse(m.cand) as RTCIceCandidateInit;
                if (peer.described) await peer.pc.addIceCandidate(cand);
                else peer.queued.push(cand);
            }
        } catch (err) {
            console.warn('語音連線訊號處理失敗', err);
        }
    }

    private async described(peer: Peer) {
        peer.described = true;
        for (const cand of peer.queued.splice(0)) await peer.pc.addIceCandidate(cand).catch(() => undefined);
    }

    private send(peer: Peer, body: Pick<Signal, 'kind' | 'sdp' | 'cand'>) {
        if (!this.session) return;
        const message: Signal = { from: this.me, fs: this.session, ts: peer.session, kind: body.kind };
        if (body.sdp) message.sdp = body.sdp;
        if (body.cand) message.cand = body.cand;
        void push(this.path('inbox', peer.id), message).catch(err => console.warn('語音連線訊號送出失敗', err));
    }

    /** 連線斷掉：發起的一方重新連線幾次，還是不行就標示連不上 */
    private watch(peer: Peer) {
        if (this.peers.get(peer.id) !== peer) return;
        const state = peer.pc.connectionState;
        if (state === 'connected') {
            peer.retries = 0;
            peer.failed = false;
        } else if (state === 'failed') {
            if (peer.offerer && peer.retries < MAX_RETRIES) {
                const retries = peer.retries + 1;
                this.closePeer(peer);
                setTimeout(() => {
                    if (!this.session || this.peers.has(peer.id) || this.roster[peer.id]?.session !== peer.session) return;
                    const again = this.open(peer.id, peer.session, true);
                    again.retries = retries;
                    this.emit();
                }, 1500);
            } else if (!peer.offerer && !peer.present) {
                this.closePeer(peer); // 對方已經不在語音名單上
            } else {
                peer.failed = true;
            }
        }
        this.emit();
    }

    private closePeer(peer: Peer) {
        peer.audio.onpause = null;
        peer.pc.onicecandidate = null;
        peer.pc.ontrack = null;
        peer.pc.onconnectionstatechange = null;
        peer.pc.close();
        peer.audio.srcObject = null;
        peer.audio.remove();
        if (this.peers.get(peer.id) === peer) this.peers.delete(peer.id);
    }

    private play(audio: HTMLAudioElement) {
        audio.play().then(() => {
            if (this.blocked) this.setBlocked(false);
        }, (err: unknown) => {
            if ((err as { name?: string } | null)?.name === 'NotAllowedError') this.setBlocked(true);
        });
    }

    private setBlocked(blocked: boolean) {
        this.blocked = blocked;
        this.emit();
    }

    private setMic(mic: MicState) {
        this.mic = mic;
        this.emit();
    }

    private emit() {
        let expected = 0;
        for (const [id, info] of Object.entries(this.roster)) if (id !== this.me && shouldConnect(this.speaker, info.speaker)) expected++;
        let connected = 0;
        let failed = 0;
        for (const p of this.peers.values()) {
            if (p.pc.connectionState === 'connected') connected++;
            else if (p.failed) failed++;
        }
        const talking = Object.keys(this.talkRaw).filter(id => this.roster[id]?.session === this.talkRaw[id]).sort();
        const next: VoiceStatus = { joined: !!this.session, expected, connected, failed, talking, blocked: this.blocked, mic: this.mic };
        if (sameStatus(this.status, next)) return;
        this.status = next;
        for (const fn of this.listeners) fn();
    }
}
