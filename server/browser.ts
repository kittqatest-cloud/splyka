import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Chrome or Edge on this computer. Windows always has Edge. */
export function findBrowser() {
  const places = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(p => p !== undefined)
  return ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'].flatMap(file => places.map(p => join(p, file))).find(existsSync)
}
