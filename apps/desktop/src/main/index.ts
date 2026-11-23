import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { captureSelectionFromEnv, captureSelectionQuery, captureWhenSettled, withCaptureSelection } from './dev/capture'
import { HelperProcess, resolveHelperBinary, setupHelperIpc } from './helper/index'
import { setupDayIpc } from './day/index'
import { setupWebviewPopups } from './webPopups'
import { installWebSession } from './web-session'
import { setupZenCookieImport } from './zenCookies'

let helper: HelperProcess | null = null

function createWindow(options: { activate?: boolean } = {}): void {
  const win = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1100,
    minHeight: 700,
    title: 'Moki',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 20 },
    backgroundColor: '#0b0b14',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true
    }
  })

  if (!app.isPackaged) captureWhenSettled(win, () => app.quit())

  win.once('ready-to-show', () => {
    /* Dev launches must not steal focus: an agent's capture run, or a main
     * process rebuild under `pnpm dev`, reopens this window while the user
     * may be working in another app. showInactive paints it in place
     * without activating Moki. The packaged app, and a dock-icon activate
     * (an explicit "bring it to me"), still show and focus normally. */
    const activate = options.activate ?? app.isPackaged
    if (activate) win.show()
    else win.showInactive()
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  const selection = captureSelectionFromEnv()
  if (rendererUrl) {
    void win.loadURL(withCaptureSelection(rendererUrl, selection))
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      query: captureSelectionQuery(selection)
    })
  }
}

/* Single-instance gate: two Electron copies sharing persist:moki-websites
 * corrupt Notion IndexedDB with concurrent writes. The second copy quits
 * here — before any window exists and before the session is ever touched —
 * and hands off to the first via second-instance (an order-front, never a
 * new window). Everything below runs only in the lock holder, so a window
 * is never created with zero guards. */
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const first = BrowserWindow.getAllWindows()[0]
    if (!first || first.isDestroyed()) return
    if (first.isMinimized()) first.restore()
    /* A second dev launch (a rebuild, a re-run) brings the window forward
     * without activating Moki — the same rule as the first launch, so
     * neither steals focus from whatever app the user is typing in.
     * Launching the packaged app is a real "open it". */
    if (app.isPackaged) first.focus()
    else first.showInactive()
  })

  void app.whenReady().then(() => {
    helper = new HelperProcess({
      binaryPath: resolveHelperBinary(app.getAppPath(), {
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath
      })
    })
    helper.start()
    setupHelperIpc(ipcMain, shell, helper, () => BrowserWindow.getAllWindows())
    setupDayIpc(ipcMain, shell, () => BrowserWindow.getAllWindows())
    setupWebviewPopups()
    // One shared websites session for Day tile, Peek, Docs preview, future tabs.
    // Installed unconditionally: only the lock holder reaches here.
    installWebSession({
      notify: (notice) => {
        console.log(`[web-session] download blocked: ${notice.url}`)
      }
    })
    setupZenCookieImport(ipcMain)

    // Dev smoke: prove the stdio round-trip once at startup.
    if (!app.isPackaged) {
      void helper
        .call<{ ok: boolean; version: string }>('helper.ping')
        .then((result) => {
          console.log(`[helper] ping ok (version ${result.version})`)
        })
        .catch((err: unknown) => {
          console.error(`[helper] startup ping failed: ${String(err)}`)
        })
    }

    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow({ activate: true })
      }
    })
  })
}

app.on('before-quit', () => {
  helper?.dispose()
  helper = null
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
