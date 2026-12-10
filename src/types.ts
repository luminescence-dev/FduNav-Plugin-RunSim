export interface TaskSnapshot {
    taskId: string
    type: string
    state: string
    progress?: { step: number; total: number; label?: string; nextAt?: number }
    result?: unknown
    error?: string
}

export interface Credentials {
    userid: string
    token: string
}

export type ScheduleStatus = 'waiting' | 'running' | 'done' | 'missed' | 'cancelled'

export interface ScheduleItem {
    id: string
    kind: string
    routeId: number
    routeType: number
    laps: number
    meters: number
    pace: number
    at: number
    status: ScheduleStatus
    shifted?: boolean
    note?: string
    finishedAt?: number
}
