// Builds the Windows installer and a zip that works without installation: node installer/build.ts [path to ISCC.exe of Inno Setup 7]
// The program is started by the official signed node.exe: antivirus programs block an unsigned launcher of our own.
// Needs a finished `npm run build`. The results are in release/.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
// Short, because the paths of some packages are long.
const stage = process.env.SPLYKA_STAGE ?? join(root, 'build')
const app = join(stage, 'app')
const run = (file: string, args: string[], cwd = root) => execFileSync(file, args, { cwd, stdio: 'inherit' })

rmSync(stage, { recursive: true, force: true })
mkdirSync(app, { recursive: true })
if (!existsSync(join(root, 'dist', 'index.html'))) throw new Error('Run npm run build first')
for (const name of ['dist', 'server', 'shared', 'package.json', 'package-lock.json']) cpSync(join(root, name), join(app, name), { recursive: true })

// Only what the server needs, and only for 64-bit Windows.
run(process.execPath, [join(process.execPath, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'ci', '--omit=dev', '--no-fund', '--no-audit'], app)
const modules = join(app, 'node_modules')
const runtime = join(modules, 'onnxruntime-node', 'bin', 'napi-v6')
for (const os of readdirSync(runtime)) if (os !== 'win32') rmSync(join(runtime, os), { recursive: true })
rmSync(join(runtime, 'win32', 'arm64'), { recursive: true, force: true })
for (const name of ['onnxruntime-web', '@types']) rmSync(join(modules, name), { recursive: true, force: true })
const transformers = join(modules, '@huggingface', 'transformers')
for (const name of ['src', 'types']) rmSync(join(transformers, name), { recursive: true, force: true })
for (const file of readdirSync(join(transformers, 'dist'))) if (!file.startsWith('transformers.node')) rmSync(join(transformers, 'dist', file), { recursive: true })
for (const file of readdirSync(app, { recursive: true }) as string[]) if (/node_modules.*\.(map|d\.ts|d\.mts|d\.cts)$/.test(file)) rmSync(join(app, file))

// The Visual C++ runtime next to the library that needs it: a fresh Windows does not have it.
for (const name of ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_atomic_wait.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'])
  cpSync(join(process.env.SystemRoot!, 'System32', name), join(runtime, 'win32', 'x64', name))

cpSync(process.execPath, join(stage, 'node.exe'))
cpSync(join(root, 'README.md'), join(stage, 'README.md'))
cpSync(join(root, 'brand', 'splyka.ico'), join(stage, 'splyka.ico'))

const compiler = process.argv[2] ?? join(root, 'tools', 'inno', 'ISCC.exe')
const out = join(root, 'release')
run(compiler, ['/Qp', `/DVersion=${version}`, `/DStage=${stage}`, `/DOut=${out}`, join(import.meta.dirname, 'splyka.iss')])

cpSync(join(import.meta.dirname, 'Splyka.cmd'), join(stage, 'Splyka.cmd'))
run(join(process.env.SystemRoot!, 'System32', 'tar.exe'), ['-a', '-cf', join(out, `Splyka-${version}.zip`), '-C', stage, ...readdirSync(stage)])
console.log('built', out)
