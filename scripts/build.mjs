import {copyFile, mkdir, readdir, rm} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const require = createRequire(import.meta.url)
const {build} = await import(pathToFileURL(require.resolve('vite')).href)
const {default: react} = await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)

await rm(dist, {recursive: true, force: true})
await mkdir(dist, {recursive: true})

await build({
    configFile: false,
    root,
    base: './',
    plugins: [react()],
    build: {
        outDir: dist,
        emptyOutDir: true,
        target: 'chrome130',
        rollupOptions: {
            input: {
                index: join(root, 'index.html'),
                worker: join(root, 'worker.html')
            }
        }
    }
})

await copyFile(join(root, 'plugin.json'), join(dist, 'plugin.json'))

const entries = await readdir(dist)
if (!entries.includes('plugin.json')) throw new Error('构建产物缺少 plugin.json。')
if (!entries.includes('index.html')) throw new Error('构建产物缺少 index.html。')
if (!entries.includes('worker.html')) throw new Error('构建产物缺少 worker.html。')
console.log(`Built ${entries.length} entries -> ${dist}`)
