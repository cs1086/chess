type Action = () => Promise<void>;

const logoutLimit = 6000;

function waitForTabs(name: string) {
    const channel = new BroadcastChannel(name);
    const request = crypto.randomUUID();
    const pending = new Set<string>();
    let received = false;
    let collecting = true;
    return new Promise<void>(resolve => {
        const finish = () => {
            clearTimeout(minimum);
            clearTimeout(noTabs);
            clearTimeout(limit);
            channel.close();
            resolve();
        };
        const check = () => {
            if (!collecting && received && !pending.size) finish();
        };
        // 自己的分頁可能很快就完成，留時間給其他分頁回報。
        const minimum = setTimeout(() => { collecting = false; check(); }, 300);
        const noTabs = setTimeout(() => { if (!received) finish(); }, 1000);
        const limit = setTimeout(finish, logoutLimit);
        channel.onmessage = ({ data }) => {
            if (typeof data?.tab !== 'string') return;
            if (data.joined === true || data.started === request) {
                received = true;
                pending.add(data.tab);
                // 先把晚到的分頁列入等待，再只向它重送這次請求。
                if (data.joined === true) channel.postMessage({ request, target: data.tab });
            } else if (data.finished === request) {
                pending.delete(data.tab);
                check();
            }
        };
        channel.postMessage({ request });
    });
}

/** 每個帳號在這個分頁各有一個協調者。只有發起者在所有分頁收尾後登出帳號。 */
export function coordinateLogout(name: string, signOut: Action) {
    let local: Action | undefined;
    let pending: Promise<void> | undefined;

    function handleLogoutRequests(leave: Action) {
        local = leave;
        if (typeof BroadcastChannel === 'undefined') return () => { local = undefined; };
        const channel = new BroadcastChannel(name);
        const tab = crypto.randomUUID();
        let active = true;
        let cleanup: Promise<void> | undefined;
        let fallback: ReturnType<typeof setTimeout> | undefined;
        const respond = async (request: string) => {
            channel.postMessage({ started: request, tab });
            // 多個分頁同時發起登出，也只離房和寫離線一次。
            cleanup ??= leave();
            await cleanup;
            if (!active) return;
            channel.postMessage({ finished: request, tab });
            // 發起者中途關閉時，仍在同一帳號的分頁自行完成登出。
            fallback ??= setTimeout(signOut, logoutLimit + 500);
        };
        channel.onmessage = ({ data }) => {
            if (typeof data?.request === 'string' && (data.target === undefined || data.target === tab)) {
                void respond(data.request);
            }
        };
        // 讀取帳號期間可能已有人發起登出。略過 StrictMode 立即卸載的監聽。
        queueMicrotask(() => { if (active) channel.postMessage({ joined: true, tab }); });
        return () => {
            local = undefined;
            active = false;
            clearTimeout(fallback);
            channel.close();
        };
    }

    async function logout() {
        if (typeof BroadcastChannel === 'undefined') await local?.();
        else await waitForTabs(name);
        await signOut();
    }

    function requestLogout() {
        return pending ??= logout().finally(() => { pending = undefined; });
    }

    return { handleLogoutRequests, requestLogout };
}
