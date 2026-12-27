import { spawn } from 'node:child_process'
import { say } from './say.ts'

// The invisible topmost owner keeps the dialog in front of the browser.
const SCRIPT = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen' }
$owner.Show(); $owner.Activate()
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Multiselect = $true
$d.Title = $env:SKLEYKA_TITLE
$d.Filter = $env:SKLEYKA_FILTER
if ($d.ShowDialog($owner) -eq 'OK') { $d.FileNames | ForEach-Object { [Console]::WriteLine($_) } }
$owner.Dispose()
`
let open = false

/** Shows the Windows file dialog and returns full paths, which a browser never gives. */
export function pickFiles(signal?: AbortSignal): Promise<string[]> {
  if (process.platform !== 'win32') return Promise.reject(Object.assign(new Error('Окно выбора файлов есть только в Windows.'), { status: 501 }))
  if (open) return Promise.reject(Object.assign(new Error('Окно выбора файлов уже открыто.'), { status: 409 }))
  open = true
  return new Promise<string[]>((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], signal,
      env: {
        ...process.env, SKLEYKA_TITLE: say('Добавить файлы в Splyka', 'Add files to Splyka'),
        SKLEYKA_FILTER: `${say('Видео, звук и картинки', 'Video, sound and pictures')}|*.mp4;*.mov;*.mkv;*.avi;*.webm;*.m4v;*.wmv;*.mts;*.mp3;*.wav;*.m4a;*.aac;*.flac;*.ogg;*.opus;*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif;*.tif;*.tiff;*.avif|${say('Все файлы', 'All files')}|*.*`,
      },
    })
    let out = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', d => (out += d))
    child.on('error', error => (signal?.aborted ? resolve([]) : reject(error)))
    child.on('close', () => resolve(out.replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean)))
  }).finally(() => (open = false))
}
