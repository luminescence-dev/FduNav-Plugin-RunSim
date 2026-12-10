const L = 84.39
const R = 36.5
export const PER = 2 * L + 2 * Math.PI * R
const METERS_PER_DEG = 111320
const SEGMENT_POINTS = 20

interface RawPoint {
    x: number
    y: number
    t: number
    s: number
}

export interface TrackPage {
    path: string
    due: number
    body: {
        distance: number
        duration: number
        pace: string
        points: string
        is_abnormal: number
        check_points: string
    }
}

export interface BuiltPlan {
    start: {
        route_id: number
        route_type: number
        system: string
        device: string
        lng: string
        lat: string
    }
    pages: TrackPage[]
    distance: number
    duration: number
}

export interface BuildPlanOptions {
    laps: number
    meters: number
    paceSeconds: number
    jitter?: number
    centerLat?: number
    centerLng?: number
    routeId?: number
    routeType?: number
    device?: string
    system?: string
    abnormal?: number
    checkPoints?: string
    variation?: boolean
    startAt?: number
}

function position(s: number): [number, number] {
    let d = ((s % PER) + PER) % PER
    if (d < L) return [-L / 2 + d, -R]
    d -= L
    if (d < Math.PI * R) {
        const a = -Math.PI / 2 + d / R
        return [L / 2 + R * Math.cos(a), R * Math.sin(a)]
    }
    d -= Math.PI * R
    if (d < L) return [L / 2 - d, R]
    d -= L
    const a = Math.PI / 2 + d / R
    return [-L / 2 + R * Math.cos(a), R * Math.sin(a)]
}

function simplify(points: RawPoint[], tolerance: number): RawPoint[] {
    if (points.length <= 2) return points
    const keep = new Uint8Array(points.length)
    keep[0] = 1
    keep[points.length - 1] = 1
    const stack: Array<[number, number]> = [[0, points.length - 1]]
    while (stack.length) {
        const [from, to] = stack.pop()!
        if (to - from < 2) continue
        const ax = points[from].x
        const ay = points[from].y
        const bx = points[to].x
        const by = points[to].y
        const dx = bx - ax
        const dy = by - ay
        const len2 = dx * dx + dy * dy
        let best = -1
        let bestIndex = -1
        for (let i = from + 1; i < to; i += 1) {
            const px = points[i].x
            const py = points[i].y
            const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
            const dist = Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if (dist > best) {
                best = dist
                bestIndex = i
            }
        }
        if (best > tolerance && bestIndex > 0) {
            keep[bestIndex] = 1
            stack.push([from, bestIndex], [bestIndex, to])
        }
    }
    return points.filter((_, index) => keep[index] === 1)
}

export function paceText(seconds: number): string {
    return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
}

export function parsePace(text: string): number {
    const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(text).trim())
    return match ? Number(match[1]) * 60 + Number(match[2]) : 0
}

export function buildPlan({
                              laps,
                              meters,
                              paceSeconds,
                              jitter = 1.2,
                              centerLat = 31.291809,
                              centerLng = 121.502804,
                              routeId = 28,
                              routeType = 1,
                              device = 'FduNav|Desktop',
                              system = 'FduNav Desktop',
                              abnormal = 0,
                              checkPoints = '[]',
                              variation = true,
                              startAt = Date.now()
                          }: BuildPlanOptions): BuiltPlan {
    const baseSpeed = 1000 / paceSeconds
    const total = laps * meters
    const overall = variation ? 1 + (Math.random() * 2 - 1) * 0.03 : 1
    const lapFactors = Array.from({length: Math.max(1, laps)}, () => variation ? 1 + (Math.random() * 2 - 1) * 0.02 : 1)
    const pauseAt = total * (0.3 + Math.random() * 0.5)
    const pauseSeconds = variation ? Math.round(8 + Math.random() * 17) : 0

    const raw: RawPoint[] = []
    let covered = 0
    let elapsed = 0
    let paused = false

    const point = (s: number, at: number): RawPoint => {
        const [x, y] = position(s)
        const angle = Math.random() * Math.PI * 2
        const radius = Math.random() * jitter
        return {x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius, t: at, s}
    }

    raw.push(point(0, startAt))
    while (covered < total) {
        if (variation && !paused && covered >= pauseAt) {
            elapsed += pauseSeconds
            paused = true
            raw.push(point(covered, startAt + elapsed * 1000))
        }
        const lapIndex = Math.min(lapFactors.length - 1, Math.floor(covered / meters))
        const speed = Math.max(0.3, baseSpeed * overall * lapFactors[lapIndex])
        covered = Math.min(total, covered + speed)
        elapsed += 1
        raw.push(point(covered, startAt + elapsed * 1000))
    }

    const points = simplify(raw, 3)
    const lngScale = METERS_PER_DEG * Math.cos(centerLat * Math.PI / 180)
    const toPoint = (p: RawPoint) => ({
        lng: (centerLng + p.x / lngScale).toFixed(6),
        lat: (centerLat + p.y / METERS_PER_DEG).toFixed(6),
        t: Math.round(p.t)
    })
    const cuts = [1 / 3, 2 / 3, 1].map(f => Math.max(1, Math.min(points.length, Math.round(points.length * f))))
    const pages = cuts.map((cut, index): TrackPage => {
        const slice = points.slice(0, cut)
        const last = slice[slice.length - 1]
        const segments: Array<Array<{ lng: string; lat: string; t: number }>> = []
        for (let i = 0; i < slice.length; i += SEGMENT_POINTS) {
            segments.push(slice.slice(i, i + SEGMENT_POINTS).map(toPoint))
        }
        const distance = Math.round(last.s)
        const duration = Math.max(1, Math.round((last.t - startAt) / 1000))
        const isLast = index === cuts.length - 1
        return {
            path: isLast ? '/v2/run/finish' : '/v2/run/sync',
            due: last.t,
            body: {
                distance,
                duration,
                pace: paceText(Math.round(duration / Math.max(0.001, distance / 1000))),
                points: JSON.stringify(segments),
                is_abnormal: abnormal,
                check_points: checkPoints
            }
        }
    })
    return {
        start: {
            route_id: routeId,
            route_type: routeType,
            system,
            device,
            lng: centerLng.toFixed(6),
            lat: centerLat.toFixed(6)
        },
        pages,
        distance: Math.round(total),
        duration: Math.round(elapsed)
    }
}

export const WINDOWS: Record<number, [string, string]> = {
    1: ['06:30', '07:20'],
    2: ['15:20', '16:45'],
    3: ['18:30', '21:30']
}
