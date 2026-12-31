// The system names in block-evaluator.js count only for a program that runs from a folder of
// Windows or Linux itself. Any other program follows the rules, under a name of its own.
const fs = require('fs')
const { win32 } = require('path')
const { execFileSync } = require('child_process')
const { isSystemExempt } = require('./block-evaluator')

let windowsDir = null

// The Windows folder this computer was installed with, for example C:\WINDOWS.
function getWindowsDir() {
  if (windowsDir) return windowsDir
  windowsDir = process.env.SystemRoot || 'C:\\Windows'
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion', '/v', 'SystemRoot'], { encoding: 'utf8', windowsHide: true })
      windowsDir = /REG_SZ\s+(.+?)\s*$/m.exec(out)[1]
    } catch (e) {
      console.warn('[system-programs] could not read the Windows folder:', e.message)
    }
  }
  return windowsDir
}

function inWindowsFolder(exePath, root) {
  const dir = win32.dirname(exePath).toLowerCase()
  const win = root.toLowerCase()
  if ([win, `${win}\\system32`, `${win}\\syswow64`, `${win}\\system32\\oobe`].includes(dir)) return true
  return [`${win}\\systemapps\\`, `${win}\\immersivecontrolpanel\\`, `${win.slice(0, 2)}\\program files\\windowsapps\\`]
    .some((tree) => `${dir}\\`.startsWith(tree))
}

// The path has to lead to the file that is running, also from here.
function inLinuxFolder(exePath, pid) {
  if (!/^\/(usr|bin|sbin|lib|lib64)\//.test(exePath)) return false
  try {
    const running = fs.statSync(`/proc/${pid}/exe`)
    const file = fs.statSync(exePath)
    return running.dev === file.dev && running.ino === file.ino
  } catch (_e) {
    return false
  }
}

// The path under which the rules know a program: its own path, with " (other)" behind it when
// it has a system name but is not that system program.
function rulePath(exePath, pid) {
  if (!exePath || !isSystemExempt(baseName(exePath))) return exePath || ''
  const isSystem = /^[a-z]:\\/i.test(exePath) ? inWindowsFolder(exePath, getWindowsDir()) : inLinuxFolder(exePath, pid)
  return isSystem ? exePath : `${exePath} (other)`
}

function baseName(exePath) {
  return exePath ? exePath.split(/[\\/]/).pop() : ''
}

module.exports = { rulePath, baseName, inWindowsFolder, getWindowsDir }
