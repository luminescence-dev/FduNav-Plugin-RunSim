const S: number[] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
]
const K: number[] = Array.from({length: 64}, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0)

function rotl(x: number, c: number): number {
    return ((x << c) | (x >>> (32 - c))) >>> 0
}

export function md5(input: string): string {
    const bytes = new TextEncoder().encode(input)
    const bitLength = bytes.length * 8
    const withPad = new Uint8Array((((bytes.length + 8) >>> 6) + 1) * 64)
    withPad.set(bytes)
    withPad[bytes.length] = 0x80
    const view = new DataView(withPad.buffer)
    view.setUint32(withPad.length - 8, bitLength >>> 0, true)
    view.setUint32(withPad.length - 4, Math.floor(bitLength / 4294967296), true)

    let a0 = 0x67452301
    let b0 = 0xefcdab89
    let c0 = 0x98badcfe
    let d0 = 0x10325476

    for (let chunk = 0; chunk < withPad.length; chunk += 64) {
        const m = []
        for (let i = 0; i < 16; i++) m.push(view.getUint32(chunk + i * 4, true))
        let a = a0
        let b = b0
        let c = c0
        let d = d0
        for (let i = 0; i < 64; i++) {
            let f
            let g
            if (i < 16) {
                f = (b & c) | (~b & d)
                g = i
            } else if (i < 32) {
                f = (d & b) | (~d & c)
                g = (5 * i + 1) % 16
            } else if (i < 48) {
                f = b ^ c ^ d
                g = (3 * i + 5) % 16
            } else {
                f = c ^ (b | ~d)
                g = (7 * i) % 16
            }
            const tmp = d
            d = c
            c = b
            const sum = (a + f + K[i] + m[g]) >>> 0
            b = (b + rotl(sum, S[i])) >>> 0
            a = tmp
        }
        a0 = (a0 + a) >>> 0
        b0 = (b0 + b) >>> 0
        c0 = (c0 + c) >>> 0
        d0 = (d0 + d) >>> 0
    }

    const out = new DataView(new ArrayBuffer(16))
    out.setUint32(0, a0, true)
    out.setUint32(4, b0, true)
    out.setUint32(8, c0, true)
    out.setUint32(12, d0, true)
    return Array.from({length: 16}, (_, i) => out.getUint8(i).toString(16).padStart(2, '0')).join('')
}

export function signBody(body: Record<string, unknown>, code: string): string {
    const values: string[] = []
    for (const name of Object.keys(body).sort()) {
        if (name === 'sign' || name === 'filter') continue
        const value = body[name]
        values.push(value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
    return md5(code + values.join(','))
}
