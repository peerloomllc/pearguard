const fs = require('fs')
const path = require('path')
const { autoUpdater } = require('electron-updater')
const { app, dialog, shell } = require('electron')
const { execFile, spawn } = require('child_process')
const { verifyUpdate } = require('./update-verify')
const { t } = require('../i18n')

const RELEASES = 'https://github.com/peerloomllc/pearguard/releases'

// Check on startup, then every 6h. Same cadence Electron's own apps use; long
// enough that an idle child PC isn't constantly hitting GitHub, short enough
// that a critical fix lands within the same school day a release ships.
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

// The checksum and its signature are assets of the same release. Put beside the file, where
// the check looks for them.
async function fetchSidecars(file, version) {
  for (const ext of ['.sha256', '.sha256.sig']) {
    const url = `${RELEASES}/download/v${version}/${path.basename(file)}${ext}`
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
    fs.writeFileSync(file + ext, await res.text())
  }
}

// 'deb' or 'rpm' for an installed package (written by electron-builder), else null.
function packageType() {
  try { return fs.readFileSync(path.join(process.resourcesPath, 'package-type'), 'utf8').trim() } catch (_e) { return null }
}

// The helper checks the file again as root, then installs it.
function installPackage(file) {
  return new Promise((resolve, reject) => {
    execFile('pkexec', [path.join(process.resourcesPath, 'updater-helper.sh'), file], (err, _out, stderr) => {
      if (err) reject(new Error(String(stderr).trim() || err.message))
      else resolve()
    })
  })
}

// Starts PearGuard again once this process is gone. app.relaunch() would start it without
// the right to gain privileges. On Ubuntu the sandbox needs that right and stops the app.
function restart() {
  spawn('/bin/sh', ['-c', 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec "$@"',
    String(process.pid), process.execPath, ...process.argv.slice(1)], { detached: true, stdio: 'ignore' }).unref()
  app.quit()
}

function initAutoUpdater({ getMainWindow }) {
  // Dev runs report the unbumped desktop/package.json version (0.1.0) and
  // would always claim an update is available. Only run in packaged builds.
  if (!app.isPackaged) return

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false

  let downloading = false
  let prompting = false

  autoUpdater.on('update-available', async (info) => {
    if (downloading || prompting) return
    prompting = true
    try {
      const win = getMainWindow()
      const parentWin = win && !win.isDestroyed() ? win : undefined
      const { response } = await dialog.showMessageBox(parentWin, {
        type: 'info',
        title: t('PearGuard update available'),
        message: t('PearGuard {version} is available.', { version: info.version }),
        detail: t('You\'re currently on {version}. PearGuard will close briefly to install the update.', { version: app.getVersion() }),
        buttons: [t('Update now'), t('Later')],
        defaultId: 0,
        cancelId: 1,
      })
      if (response === 0) {
        downloading = true
        autoUpdater.downloadUpdate().catch((e) => {
          downloading = false
          console.warn('[updater] downloadUpdate failed:', e.message)
        })
      }
    } finally {
      prompting = false
    }
  })

  autoUpdater.on('update-downloaded', async ({ downloadedFile, version }) => {
    try {
      await fetchSidecars(downloadedFile, version)
      await verifyUpdate(downloadedFile, { installed: app.getVersion() })
    } catch (e) {
      downloading = false
      console.warn('[updater] update not verified:', e.message)
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: t('PearGuard update'),
        message: t('This update could not be verified, so it was not installed. You can get it from the download page.'),
        buttons: [t('Open download page'), t('Close')],
        defaultId: 0,
        cancelId: 1,
      })
      if (response === 0) shell.openExternal(RELEASES)
      return
    }
    if (packageType()) {
      try {
        await installPackage(downloadedFile)
      } catch (e) {
        downloading = false
        console.warn('[updater] install failed:', e.message)
        return
      }
      restart()
      return
    }
    // On Windows PearGuard keeps running while the administrator prompt is open. The installer
    // stops it and its watchdog, and starts the new version.
    if (process.platform === 'win32') autoUpdater.install(true /* isSilent */, true /* isForceRunAfter */)
    else autoUpdater.quitAndInstall(true, true)
  })

  autoUpdater.on('error', (e) => {
    downloading = false
    console.warn('[updater] error:', e.message)
  })

  autoUpdater.on('checking-for-update', () => console.log('[updater] checking for update'))
  autoUpdater.on('update-not-available', () => console.log('[updater] no update available'))

  autoUpdater.checkForUpdates().catch((e) => console.warn('[updater] initial check failed:', e.message))
  const timer = setInterval(() => {
    autoUpdater.checkForUpdates().catch((e) => console.warn('[updater] periodic check failed:', e.message))
  }, CHECK_INTERVAL_MS)
  if (typeof timer.unref === 'function') timer.unref()
}

module.exports = { initAutoUpdater }
