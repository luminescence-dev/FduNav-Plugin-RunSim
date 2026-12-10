import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {connected, onConnect, storageCall, tasksCall} from './bridge'
import {readVerifyCode, writeVerifyCode} from './verify'
import {buildPlan, parsePace, WINDOWS} from './track'
import type {Credentials, ScheduleItem, TaskSnapshot} from './types'

const ACTIVE = ['queued', 'pending', 'running', 'cancelling']
const LABEL: Record<string, string> = {
    queued: '等待执行', pending: '等待执行', running: '执行中', cancelling: '取消中'
}
const TYPES: Record<string, [number, number]> = {
    '早操': [28, 1], '课外活动': [33, 2], '夜跑': [38, 3], '自由跑': [43, 4]
}
const STATUS: Record<string, string> = {
    waiting: '等待中', running: '执行中', done: '已完成', missed: '已错过', cancelled: '已取消'
}
const SCHEDULABLE: Array<{ kind: string; label: string; window: string }> = [
    {kind: '早操', label: '早操', window: '06:30–07:20'},
    {kind: '课外活动', label: '课外', window: '15:20–16:45'},
    {kind: '夜跑', label: '夜跑', window: '18:30–21:30'}
]

function dayKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function windowRange(kind: string, day: string): { start: Date; end: Date } | null {
    const routeType = (TYPES[kind] ?? TYPES['早操'])[1]
    const window = WINDOWS[routeType]
    if (!window) return null
    const [sh, sm] = window[0].split(':').map(Number)
    const [eh, em] = window[1].split(':').map(Number)
    const start = new Date(`${day}T00:00:00`)
    const end = new Date(`${day}T00:00:00`)
    start.setHours(sh, sm, 0, 0)
    end.setHours(eh, em, 0, 0)
    return {start, end}
}

function nextWindowStart(kind: string): Date {
    const now = new Date()
    const today = windowRange(kind, dayKey(now))
    if (today && now < today.start) return today.start
    const tomorrow = new Date(now)
    tomorrow.setDate(tomorrow.getDate() + 1)
    return windowRange(kind, dayKey(tomorrow))!.start
}

function clock(date: Date): string {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function scheduleText(item: ScheduleItem): string {
    const date = new Date(item.at)
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${clock(date)}`
}

function countdown(item: ScheduleItem): string {
    if (item.status !== 'waiting') return ''
    const left = item.at - Date.now()
    if (left <= 0) return '即将开始'
    const minutes = Math.floor(left / 60000)
    if (minutes < 60) return `${Math.max(1, minutes)} 分钟后`
    return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分后`
}

export function App() {
    const [creds, setCreds] = useState<Credentials>({userid: '', token: ''})
    const [kind, setKind] = useState('早操')
    const [laps, setLaps] = useState(3)
    const [meters, setMeters] = useState(400)
    const [pace, setPace] = useState('8:20')
    const [task, setTask] = useState<TaskSnapshot | null>(null)
    const [known, setKnown] = useState(false)
    const [lines, setLines] = useState<string[]>([])
    const [schedules, setSchedules] = useState<ScheduleItem[]>([])
    const [schedKind, setSchedKind] = useState('早操')
    const [schedDate, setSchedDate] = useState('')
    const [schedTime, setSchedTime] = useState('')
    const [codeReady, setCodeReady] = useState(false)
    const [codeOpen, setCodeOpen] = useState(false)
    const [codeValue, setCodeValue] = useState('')
    const [codeAgain, setCodeAgain] = useState('')
    const [codeError, setCodeError] = useState('')
    const logRef = useRef<HTMLPreElement | null>(null)

    const log = useCallback((text: string) => {
        const stamp = new Date().toLocaleTimeString('zh-CN', {hour12: false})
        setLines(current => [...current, `${stamp}  ${text}`].slice(-200))
    }, [])

    const paceSeconds = parsePace(pace)
    const plan = useMemo(() => {
        if (!paceSeconds) return null
        const [routeId, routeType] = TYPES[kind] ?? TYPES['早操']
        return {laps, meters, pace: paceSeconds, routeId, routeType, km: laps * meters / 1000}
    }, [kind, laps, meters, paceSeconds])

    const active = Boolean(task && ACTIVE.includes(task.state))
    const ready = Boolean(plan) && Boolean(creds.userid) && Boolean(creds.token) && codeReady

    useEffect(() => {
        if (!logRef.current) return
        logRef.current.scrollTop = logRef.current.scrollHeight
    }, [lines])

    const refresh = useCallback(async () => {
        if (!connected()) {
            setKnown(false)
            return
        }
        try {
            const list = await tasksCall<TaskSnapshot[]>('list')
            const items = list ?? []
            setTask(items.find(item => ACTIVE.includes(item.state)) ?? items[0] ?? null)
            setKnown(true)
        } catch (error) {
            setKnown(false)
            log('查询任务失败：' + (error as Error).message)
        }
    }, [log])

    const loadSchedules = useCallback(async () => {
        try {
            const saved = await storageCall<ScheduleItem[] | null>('get', 'schedules')
            setSchedules(Array.isArray(saved) ? saved : [])
        } catch {
            setSchedules([])
        }
    }, [])

    const saveSchedules = useCallback(async (items: ScheduleItem[]) => {
        setSchedules(items)
        await storageCall('set', {key: 'schedules', value: items})
    }, [])

    useEffect(() => {
        const boot = () => {
            refresh().catch(() => undefined)
            loadSchedules().catch(() => undefined)
            readVerifyCode().then(saved => {
                setCodeReady(Boolean(saved))
                if (!saved) setCodeOpen(true)
            }).catch(() => undefined)
            storageCall<Credentials | null>('get', 'creds').then(saved => {
                if (saved?.userid && saved.token) setCreds(saved)
            }).catch(() => undefined)
        }
        const off = onConnect(boot)
        if (connected()) boot()
        const taskTimer = setInterval(() => {
            if (connected()) refresh().catch(() => undefined)
        }, active ? 1_000 : 5_000)
        const listTimer = setInterval(() => loadSchedules().catch(() => undefined), 2_000)
        return () => {
            off()
            clearInterval(taskTimer)
            clearInterval(listTimer)
        }
    }, [active, loadSchedules, refresh])

    useEffect(() => {
        const start = nextWindowStart(schedKind)
        setSchedDate(dayKey(start))
        setSchedTime(clock(start))
    }, [schedKind])

    const saveCreds = async () => {
        if (!creds.userid || !creds.token) {
            log('请先填写 userid 与 token')
            return
        }
        try {
            await storageCall('set', {key: 'creds', value: creds})
            log('账号已保存')
        } catch (error) {
            log('保存失败：' + (error as Error).message)
        }
    }

    const openCodeDialog = () => {
        setCodeValue('')
        setCodeAgain('')
        setCodeError('')
        setCodeOpen(true)
    }

    const submitCode = async () => {
        const value = codeValue.trim()
        if (value.length < 8) {
            setCodeError('验证码长度不足，请检查是否漏输')
            return
        }
        if (value !== codeAgain.trim()) {
            setCodeError('两次输入不一致')
            return
        }
        try {
            await writeVerifyCode(value)
            setCodeReady(true)
            setCodeOpen(false)
            setCodeValue('')
            setCodeAgain('')
            setCodeError('')
            log('验证码已保存')
        } catch (error) {
            setCodeError('保存失败：' + (error as Error).message)
        }
    }

    const startRun = async () => {
        if (!plan || !ready || active) return
        const built = buildPlan({
            laps: plan.laps,
            meters: plan.meters,
            paceSeconds: plan.pace,
            routeId: plan.routeId,
            routeType: plan.routeType
        })
        log(`轨迹：${built.distance} m · ${built.duration} 秒 · ${built.pages.length} 段`)
        try {
            const started = await tasksCall<{ taskId: string }>('start', {
                type: 'run-sim.timer',
                input: {
                    creds,
                    plan: {
                        start: built.start,
                        pages: built.pages.map(page => ({path: page.path, body: page.body, due: page.due})),
                        duration: built.duration,
                        distance: built.distance
                    }
                }
            })
            log(`已创建任务 ${started?.taskId ?? ''}`)
        } catch (error) {
            log('启动失败：' + (error as Error).message)
        }
        await refresh()
    }

    const cancelRun = async () => {
        if (!task) return
        log('已请求取消')
        try {
            const result = await tasksCall<{ requested: boolean }>('cancel', {taskId: task.taskId})
            if (!result?.requested) {
                log('该任务已结束')
                await refresh()
                return
            }
            const deadline = Date.now() + 8_000
            while (Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 500))
                await refresh()
                if (task.state !== 'cancelling') break
            }
        } catch (error) {
            log('取消失败：' + (error as Error).message)
        }
        await refresh()
    }

    const addSchedule = async () => {
        if (!plan || !ready) {
            log('请先填写账号与参数')
            return
        }
        if (!schedDate || !schedTime) {
            log('请选择日期与时间')
            return
        }
        const range = windowRange(schedKind, schedDate)
        if (!range) {
            log('该场景没有可用时段')
            return
        }
        const at = new Date(`${schedDate}T${schedTime}:00`).getTime()
        if (at < range.start.getTime() || at > range.end.getTime()) {
            log(`${schedKind} 只能在 ${WINDOWS[(TYPES[schedKind] ?? TYPES['早操'])[1]].join('–')} 之间开始`)
            return
        }
        if (at < Date.now()) {
            log('开始时间已过，请选择将来的时间')
            return
        }
        const [routeId, routeType] = TYPES[schedKind] ?? TYPES['早操']
        const item: ScheduleItem = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind: schedKind,
            routeId,
            routeType,
            laps: plan.laps,
            meters: plan.meters,
            pace: plan.pace,
            at,
            status: 'waiting'
        }
        try {
            await storageCall('set', {key: 'creds', value: creds})
        } catch {
        }
        await saveSchedules([...schedules, item])
        log(`已加入预约：${item.kind} ${scheduleText(item)}`)
    }

    const removeSchedule = async (id: string) => {
        const target = schedules.find(item => item.id === id)
        if (target?.status === 'running') return
        await saveSchedules(schedules.filter(item => item.id !== id))
        log('已删除一条预约')
    }

    const estimate = plan
        ? `${plan.km} 公里 · 预计 ${Math.floor(plan.km * plan.pace / 60)} 分 · 时段 ${(WINDOWS[plan.routeType] ?? ['不限']).join('-')}`
        : '请检查圈数、距离和配速，例如 8:20。'

    const progress = task?.progress ?? {step: 0, total: 1}
    const barValue = active
        ? Math.min(100, Math.round(progress.step / Math.max(1, progress.total) * 100))
        : task?.state === 'succeeded' ? 100 : 0

    let stateText = '状态：空闲'
    if (!known) stateText = '状态：正在查询宿主…'
    else if (active) stateText = `状态：${LABEL[task!.state] ?? '执行中'}（${progress.step}/${progress.total}）`
    else if (task?.state === 'succeeded') stateText = '状态：上次完成 · 空闲'
    else if (task?.state === 'cancelled') stateText = '状态：上次已取消 · 空闲'
    else if (task?.state === 'failed') stateText = '状态：上次失败 · ' + (task.error ?? '')

    return <main>
        <header className="page-head">
            <h1>跑步模拟器</h1>
            <p className="muted">选好场景与配速，点开始就能跑一段；随时可以取消，切到其他页面也不会中断。</p>
        </header>

        <section className="card">
            <div className="card-head">
                <h2>账号</h2>
                <span className="hint">只保存在本机插件存储</span>
            </div>
            <div className="grid">
                <label>userid
                    <input value={creds.userid} maxLength={12} inputMode="numeric" autoComplete="off" spellCheck={false}
                           onChange={event => setCreds(current => ({...current, userid: event.target.value.trim()}))}/>
                </label>
                <label>token
                    <input value={creds.token} maxLength={40} type="password" autoComplete="off" spellCheck={false}
                           onChange={event => setCreds(current => ({...current, token: event.target.value.trim()}))}/>
                </label>
            </div>
            <div className="actions">
                <button className="secondary" type="button" onClick={() => void saveCreds()}>保存账号</button>
                <button className="secondary" type="button" onClick={openCodeDialog}>
                    {codeReady ? '重新输入验证码' : '输入验证码'}
                </button>
            </div>
            <p className="muted">
                {codeReady ? '验证码已保存。' : '尚未输入验证码，需要输入两次才能开始。'}
            </p>
        </section>

        <section className="card">
            <div className="card-head">
                <h2>模拟</h2>
                <span className="hint">按标准跑道几何生成轨迹</span>
            </div>
            <div className="grid">
                <label>场景
                    <select value={kind} onChange={event => setKind(event.target.value)}>
                        <option>早操</option>
                        <option>课外活动</option>
                        <option>夜跑</option>
                        <option>自由跑</option>
                    </select>
                </label>
                <label>圈数
                    <input type="number" min={1} max={100} value={laps}
                           onChange={event => setLaps(Number(event.target.value) || 1)}/>
                </label>
                <label>单圈距离（米）
                    <input type="number" min={1} max={10000} value={meters}
                           onChange={event => setMeters(Number(event.target.value) || 1)}/>
                </label>
                <label>配速（分:秒 / 公里）
                    <input value={pace} maxLength={5} onChange={event => setPace(event.target.value)}/>
                </label>
            </div>
            <p className="estimate">{estimate}</p>
            <div className="actions">
                <button type="button" disabled={!ready || !known || active} onClick={() => void startRun()}>开始模拟
                </button>
                <button className="secondary" type="button" disabled={!active}
                        onClick={() => void cancelRun()}>取消模拟
                </button>
            </div>
        </section>

        <section className="card">
            <div className="card-head">
                <h2>预约</h2>
                <span className="hint">仅在应用运行时生效</span>
            </div>
            <div className="seg" role="tablist">
                {SCHEDULABLE.map(entry => (
                    <button key={entry.kind} type="button"
                            className={`seg-item${schedKind === entry.kind ? ' is-active' : ''}`}
                            onClick={() => setSchedKind(entry.kind)}>
                        <span>{entry.label}</span>
                        <em>{entry.window}</em>
                    </button>
                ))}
            </div>
            <div className="grid">
                <label>日期
                    <input type="date" value={schedDate} onChange={event => setSchedDate(event.target.value)}/>
                </label>
                <label>开始时间
                    <input type="time" value={schedTime} onChange={event => setSchedTime(event.target.value)}/>
                </label>
            </div>
            <div className="actions">
                <button type="button" disabled={!ready || !known}
                        onClick={() => void addSchedule()}>加入预约
                </button>
            </div>
            <ul className="sched-list">
                {schedules.length === 0 && <li className="sched-empty">还没有预约</li>}
                {[...schedules].sort((left, right) => left.at - right.at).map(item => (
                    <li className="sched-item" key={item.id}>
                        <span className={`sched-kind is-${item.routeType}`}>{item.kind}</span>
                        <span className="sched-when">
                            {scheduleText(item)}
                            {countdown(item) && <em>{countdown(item)}</em>}
                        </span>
                        <span className={`pill is-${item.status}`}>{STATUS[item.status] ?? item.status}</span>
                        <button className="sched-del" type="button" disabled={item.status === 'running'}
                                onClick={() => void removeSchedule(item.id)}>删除
                        </button>
                    </li>
                ))}
            </ul>
        </section>

        <section className="card status">
            <div className="status-head">
                <p>{stateText}</p>
            </div>
            <progress max={100} value={barValue}/>
            <pre ref={logRef}>{lines.length ? lines.join('\n') : '等待开始'}</pre>
        </section>

        {codeOpen && <div className="modal-mask" role="dialog" aria-modal="true" aria-labelledby="code-title">
            <div className="modal">
                <h2 id="code-title">输入验证码</h2>
                <p className="muted">请输入验证码，并重复输入一次确认；两次一致才会保存在本机。</p>
                <label>验证码
                    <input type="password" value={codeValue} autoFocus autoComplete="off" spellCheck={false}
                           onChange={event => {
                               setCodeValue(event.target.value)
                               setCodeError('')
                           }}/>
                </label>
                <label>再次输入验证码
                    <input type="password" value={codeAgain} autoComplete="off" spellCheck={false}
                           onChange={event => {
                               setCodeAgain(event.target.value)
                               setCodeError('')
                           }}/>
                </label>
                {codeError && <p className="modal-error">{codeError}</p>}
                <div className="actions">
                    <button type="button" onClick={() => void submitCode()}>确认</button>
                    <button className="secondary" type="button" onClick={() => {
                        setCodeOpen(false)
                        setCodeError('')
                    }}>取消
                    </button>
                </div>
            </div>
        </div>}
    </main>
}
