import {storageCall} from './bridge'

const CODE_ENTRY = 'verifyCode'

export async function readVerifyCode(): Promise<string> {
    try {
        const saved = await storageCall<string | null>('get', CODE_ENTRY)
        if (typeof saved === 'string' && saved.trim()) return saved.trim()
    } catch {
    }
    return ''
}

export async function writeVerifyCode(value: string): Promise<void> {
    const text = value.trim()
    if (!text) throw new Error('验证码为空')
    await storageCall('set', {key: CODE_ENTRY, value: text})
}
