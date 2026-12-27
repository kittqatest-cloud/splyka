import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { paths, root } from './paths.ts'

const run = promisify(execFile)
const NAME = 'Splyka Editor.lnk'
/** Which copy of the program the shortcut opens: after a move of the folder it has to be made again. */
const note = join(paths.data, 'shortcut')

/** The packaged program starts through launch.ts with its own node.exe, the source through start.cmd: each opens its own projects. */
export function target(packaged = !!process.env.SPLYKA_HOME) {
  const home = packaged ? join(root, '..') : root
  return packaged
    ? { path: process.execPath, args: '--use-system-ca app\\server\\launch.ts', folder: home, icon: join(home, 'splyka.ico') }
    : { path: join(home, 'start.cmd'), args: '', folder: home, icon: join(home, 'brand', 'splyka.ico') }
}

// Shell.Application and not WScript.Shell: the older one fails on folders whose names are not in the code page of Windows.
// The shortcut is finished in the temp folder first, so that a failure leaves nothing broken on the desktop.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$file = Join-Path $env:SPLYKA_TEMP $env:SPLYKA_PART
[IO.File]::WriteAllBytes($file, [byte[]]@())
$link = (New-Object -ComObject Shell.Application).Namespace($env:SPLYKA_TEMP).ParseName($env:SPLYKA_PART).GetLink
$link.Path = $env:SPLYKA_PATH
$link.Arguments = $env:SPLYKA_ARGS
$link.WorkingDirectory = $env:SPLYKA_FOLDER
$link.ShowCommand = 7
$link.SetIconLocation($env:SPLYKA_ICON, 0)
$link.Save()
Move-Item -LiteralPath $file -Destination $env:SPLYKA_LINK -Force
`
const powershell = (script: string, env: Record<string, string> = {}) =>
  run('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 30_000, env: { ...process.env, ...env } })

/** The desktop may be in OneDrive, only Windows knows. Asked once. */
let desktop: Promise<string> | undefined
const findDesktop = () => (desktop ??= powershell("[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('Desktop')")
  .then(r => r.stdout.replace(/^\ufeff/, '').trim()))

export async function hasShortcut() {
  if (process.platform !== 'win32' || (await readFile(note, 'utf8').catch(() => '')) !== root) return false
  return existsSync(join(await findDesktop(), NAME))
}

export async function makeShortcut({ path, args, folder, icon } = target(), desktop = findDesktop()) {
  try {
    const link = join(await desktop, NAME)
    await powershell(SCRIPT, { SPLYKA_TEMP: paths.temp, SPLYKA_PART: `${randomUUID()}.lnk`, SPLYKA_LINK: link, SPLYKA_PATH: path, SPLYKA_ARGS: args, SPLYKA_FOLDER: folder, SPLYKA_ICON: icon })
    // An antivirus may take the file away without an error.
    if (!existsSync(link)) throw new Error('the file is not on the desktop')
  } catch (error) {
    console.error('shortcut failed', (error as Error).message)
    throw Object.assign(new Error('Не удалось создать ярлык: Windows или антивирус не разрешили.'), { status: 409 })
  }
  await writeFile(note, root)
}
