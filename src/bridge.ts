interface Pending {
    resolve: (value: unknown) => void
    reject: (error: Error) => void
    timer: ReturnType<typeof setTimeout>
}

let port: MessagePort | null = null
let lastId = 0
const pending = new Map<number, Pending>()
const listeners = new Set<() => void>()

window.addEventListener('message', event => {
    const data = event.data as { type?: string } | null
    if (event.source !== parent || !data || data.type !== 'fdunav:connect' || !event.ports?.[0]) return
    port?.close()
    port = event.ports[0]
    port.onmessage = reply
    port.start()
    port.postMessage({type: 'signal', name: 'ready'})
    for (const listener of listeners) listener()
})

function reply(event: MessageEvent) {
    const message = event.data as { type?: string; id?: number; ok?: boolean; value?: unknown }
    if (!message || message.type !== 'result' || typeof message.id !== 'number') return
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.ok === true) entry.resolve(message.value)
    else entry.reject(new Error(String(message.value)))
}

export function onConnect(listener: () => void): () => void {
    listeners.add(listener)
    if (port) listener()
    return () => listeners.delete(listener)
}

export function connected(): boolean {
    return Boolean(port)
}

export function call<T = unknown>(method: string, args: unknown[], timeout = 60_000): Promise<T> {
    if (!port) return Promise.reject(new Error('尚未连接到 FduNav。'))
    const id = ++lastId
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            pending.delete(id)
            reject(new Error('宿主请求超时。'))
        }, timeout)
        pending.set(id, {
            resolve: value => resolve(value as T),
            reject,
            timer
        })
        port!.postMessage({type: 'request', id, method, args})
    })
}

export function tasksCall<T = unknown>(action: string, payload?: unknown): Promise<T> {
    return call<T>('tasks', [action, payload])
}

export function storageCall<T = unknown>(action: string, payload?: unknown): Promise<T> {
    return call<T>('storage', [action, payload])
}
