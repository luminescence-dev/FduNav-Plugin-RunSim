import {call, onConnect, storageCall, tasksCall} from './bridge'
import {readVerifyCode} from './verify'
import {signBody} from './md5'
import {buildPlan, WINDOWS} from './track'
import type {Credentials, ScheduleItem} from './types'

const POLL = 1_500
const TICK = 1_000
const BASE = 'https://sport.fudan.edu.cn/sapi'
const ACTIVE = ['queued', 'pending', 'running', 'cancelling']

interface Job {
    taskId: string
    type: string
    input?: {
        creds?: Credentials
        scheduleId?: string
        plan?: {
            start: Record<string, unknown>
            pages: Array<{ path: string; body: Record<string, unknown>; due: number }>
            duration?: number
            distance?: number
        }
    }
}

let busy = false

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
}

async function post(path: string, body: Record<string, unknown>, token: string) {
    const code = await readVerifyCode()
    if (!code) throw new Error('缺少验证码：请先在插件页面输入并确认')
    const payload: Record<string, unknown> = {...body}
    payload.sign = signBody(payload, code)
    const url = `${BASE}${path}?userid=${encodeURIComponent(String(payload.userid))}&token=${encodeURIComponent(token)}`
    return call<{ status?: number; body?: { status?: unknown; message?: string; data?: { run_id?: number } } }>(
        'access',
        ['net.fetch', {
            url,
            method: 'POST',
            headers: {'content-type': 'application/json', 'access-token': token},
            body: payload,
            responseType: 'json',
            timeoutMs: 30_000
        }]
    )
}

type ServiceReply = { status?: number; body?: { status?: unknown; message?: string } } | undefined

function describeReply(reply: ServiceReply, fallback: string): string {
    const code = String(reply?.body?.status ?? reply?.status ?? '')
    const message = reply?.body?.message
    if (!message || message === 'An internal server error occurred.') {
        if (code === '500') return '服务端 500：多为路线已下线或当前不在打卡时段'
        if (code === '201') return '服务端 201：token 失效或与 userid 不匹配'
        if (code === '202') return '服务端 202：请求体缺少 userid 或 token'
        if (code === '403') return '服务端 403：run_id 不属于当前账号'
        if (code === '405') return '服务端 405：请求方法不被接受'
    }
    if (message) return message
    return code ? `服务端返回 ${code}` : fallback
}

async function readSchedules(): Promise<ScheduleItem[]> {
    try {
        const saved = await storageCall<ScheduleItem[] | null>('get', 'schedules')
        return Array.isArray(saved) ? saved : []
    } catch {
        return []
    }
}

async function writeSchedules(items: ScheduleItem[]): Promise<void> {
    try {
        await storageCall('set', {key: 'schedules', value: items})
    } catch {
    }
}

async function readCreds(): Promise<Credentials | null> {
    try {
        const saved = await storageCall<Credentials | null>('get', 'creds')
        if (saved && saved.userid && saved.token) return saved
    } catch {
    }
    return null
}

function windowEnd(item: ScheduleItem): number {
    const window = WINDOWS[item.routeType]
    if (!window) return Number.POSITIVE_INFINITY
    const [eh, em] = window[1].split(':').map(Number)
    const end = new Date(item.at)
    end.setHours(eh, em, 0, 0)
    return end.getTime()
}

function startDelay(item: ScheduleItem, now: number): number {
    const estimated = Math.round(item.laps * item.meters / 1000 * item.pace) + 25
    const room = (windowEnd(item) - 30_000 - estimated * 1000 - now) / 1000
    if (room <= 5) return 0
    return Math.random() * Math.min(300, room)
}

async function tick(): Promise<void> {
    if (busy) return
    busy = true
    try {
        await scheduleOnce()
        const job = await tasksCall<Job | null>('take').catch(() => null)
        if (job) await run(job).catch(error => console.warn('[run-sim] 执行失败：', error))
    } finally {
        busy = false
    }
}

async function scheduleOnce(): Promise<void> {
    const items = await readSchedules()
    const waiting = items.filter(item => item.status === 'waiting').sort((a, b) => a.at - b.at)
    if (!waiting.length) return
    const now = Date.now()
    const due = waiting.filter(item => item.at <= now)
    if (!due.length) return

    let changed = false
    for (const item of due.filter(entry => now > windowEnd(entry))) {
        item.status = 'missed'
        changed = true
        console.warn('[run-sim] 已错过时段：', item.kind, new Date(item.at).toLocaleString('zh-CN'))
    }
    if (changed) await writeSchedules(items)

    const ready = due.find(item => item.status === 'waiting')
    if (!ready) return

    const list = await tasksCall<Array<{ state: string }>>('list').catch(() => [])
    if ((list ?? []).some(item => ACTIVE.includes(item.state))) return

    if (!ready.shifted) {
        const delay = startDelay(ready, now)
        ready.shifted = true
        if (delay > 3) {
            ready.at = now + delay * 1000
            await writeSchedules(items)
            console.warn('[run-sim] 启动延迟：', Math.round(delay), '秒')
            return
        }
        await writeSchedules(items)
    }

    const creds = await readCreds()
    if (!creds) {
        ready.status = 'missed'
        await writeSchedules(items)
        console.warn('[run-sim] 没有可用账号，预约已跳过')
        return
    }

    const built = buildPlan({
        laps: ready.laps,
        meters: ready.meters,
        paceSeconds: ready.pace,
        routeId: ready.routeId,
        routeType: ready.routeType,
        startAt: now
    })
    ready.status = 'running'
    await writeSchedules(items)
    await tasksCall('start', {
        type: 'run-sim.timer',
        input: {
            creds,
            scheduleId: ready.id,
            plan: {
                start: built.start,
                pages: built.pages.map(page => ({path: page.path, body: page.body, due: page.due})),
                duration: built.duration,
                distance: built.distance
            }
        }
    })
}

async function settleSchedule(scheduleId: string | undefined, status: ScheduleItem['status'], note?: string) {
    if (!scheduleId) return
    const items = await readSchedules()
    const item = items.find(entry => entry.id === scheduleId)
    if (!item) return
    item.status = status
    item.note = note
    item.finishedAt = Date.now()
    await writeSchedules(items)
}

async function run({taskId, type, input}: Job): Promise<void> {
    if (type !== 'run-sim.timer') {
        await tasksCall('finish', {taskId, error: `未知任务类型：${type}`})
        return
    }
    const scheduleId = input?.scheduleId
    const creds = input?.creds
    const plan = input?.plan
    if (!creds?.userid || !creds.token) {
        await settleSchedule(scheduleId, 'missed', '缺少账号')
        await tasksCall('finish', {taskId, error: '缺少 userid 或 token'})
        return
    }
    if (!plan || !Array.isArray(plan.pages) || !plan.pages.length || !plan.start) {
        await settleSchedule(scheduleId, 'missed', '参数无效')
        await tasksCall('finish', {taskId, error: '模拟参数无效'})
        return
    }
    const total = plan.pages.length
    if (!(await readVerifyCode())) {
        await settleSchedule(scheduleId, 'missed', '缺少验证码')
        await tasksCall('finish', {taskId, error: '缺少验证码，请在插件页面输入并确认'})
        return
    }
    await tasksCall('progress', {taskId, progress: {step: 0, total, label: '起跑'}})

    const started = await post('/v2/run/start', {...plan.start, userid: creds.userid, token: creds.token}, creds.token)
    const biz = started?.body?.status
    if (String(biz ?? started?.status) !== '200') {
        await settleSchedule(scheduleId, 'missed', '启动失败')
        await tasksCall('finish', {taskId, error: '启动失败：' + describeReply(started, String(biz))})
        return
    }
    const runId = started?.body?.data?.run_id
    if (runId === undefined || runId === null) {
        await settleSchedule(scheduleId, 'missed', '未拿到 run_id')
        await tasksCall('finish', {taskId, error: '未拿到 run_id'})
        return
    }

    for (const [index, page] of plan.pages.entries()) {
        if (await cancelled(taskId, runId, creds, scheduleId)) return
        await tasksCall('progress', {
            taskId,
            progress: {step: index + 1, total, label: page.path, nextAt: page.due}
        })
        let left = page.due - Date.now()
        while (left > 0) {
            await sleep(Math.min(TICK, left))
            if (await cancelled(taskId, runId, creds, scheduleId)) return
            left = page.due - Date.now()
        }
        if (await cancelled(taskId, runId, creds, scheduleId)) return
        const body = {...page.body, run_id: String(runId), userid: creds.userid, token: creds.token}
        const reply = await post(page.path, body, creds.token)
        const pageBiz = reply?.body?.status
        if (String(pageBiz ?? reply?.status) !== '200') {
            await settleSchedule(scheduleId, 'missed', `${page.path} 失败`)
            await tasksCall('finish', {taskId, error: `${page.path} 失败：${describeReply(reply, String(pageBiz))}`})
            return
        }
    }
    await settleSchedule(scheduleId, 'done', String(runId))
    await tasksCall('finish', {taskId, result: {runId: String(runId), seconds: plan.duration ?? null}})
}

async function cancelled(taskId: string, runId: number, creds: Credentials, scheduleId?: string): Promise<boolean> {
    const snapshot = await tasksCall<{ state: string } | null>('get', {taskId}).catch(() => null)
    if (snapshot?.state !== 'cancelling' && snapshot?.state !== 'cancelled') return false
    await cancelRun(runId, creds)
    await settleSchedule(scheduleId, 'cancelled', '用户取消')
    await tasksCall('finish', {taskId, error: '已取消'})
    return true
}

async function cancelRun(runId: number, creds: Credentials): Promise<void> {
    try {
        await post('/v2/run/finish', {
            run_id: Number(runId),
            distance: 0,
            duration: 0,
            pace: '00:00',
            points: '[]',
            is_abnormal: 0,
            check_points: '[]',
            user_cancel: 1,
            userid: creds.userid,
            token: creds.token
        }, creds.token)
    } catch (error) {
        console.warn('[run-sim] 取消失败：', error)
    }
}

onConnect(() => {
    tick().catch(() => undefined)
    setInterval(() => tick().catch(() => undefined), POLL)
})
