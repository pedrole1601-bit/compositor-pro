import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session } from 'electron';
import { fileURLToPath } from 'node:url';

const port = process.env.COMPOSITOR_PORT || '47926';
const base = `http://127.0.0.1:${port}`;
let desk;
const outputs = new Map();

function createWindow(options, route) {
  const win = new BrowserWindow({
    backgroundColor: '#101116',
    show: false,
    ...options,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false,
      ...(route === '/apresentar' && { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)) }),
    },
  });
  const contents = win.webContents;
  if (route.startsWith('/espelho')) contents.setAudioMuted(true);
  const rejectForeignNavigation = (event, url) => {
    if (new URL(url).origin !== base) event.preventDefault();
  };
  contents.on('will-navigate', rejectForeignNavigation);
  contents.on('will-redirect', rejectForeignNavigation);
  contents.setWindowOpenHandler(({ url }) => {
    const destination = new URL(url);
    if (destination.origin === base) {
      if (['/projecao', '/', '/palco', '/espelho'].includes(destination.pathname)) openOutput(destination);
    }
    return { action: 'deny' };
  });
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11' || (input.key === 'Escape' && route.startsWith('/palco') && win.isFullScreen())) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
  win.once('ready-to-show', () => win.show());
  void win.loadURL(base + route).catch(error => dialog.showErrorBox('Compositor Pro', error.message));
  return win;
}

function openOutput(url) {
  const stage = url.pathname === '/palco';
  const mirror = url.pathname === '/espelho';
  const profile = url.searchParams.get('retorno') || 'principal';
  const key = stage ? `stage:${profile}` : mirror ? 'mirror' : 'projection';
  if (!/^[\w-]{1,80}$/.test(profile) || outputs.size >= 16 && !outputs.has(key)) return;
  const monitor = url.searchParams.get('monitor') || (stage ? 'window' : 'auto');
  const fullscreen = url.searchParams.get('telaCheia') !== '0' && (url.searchParams.has('telaCheia') || !stage);
  const operatorDisplay = screen.getDisplayMatching(desk.getBounds());
  const displays = screen.getAllDisplays();
  const target = monitor === 'auto' ? displays.find(display => display.id !== operatorDisplay.id) : displays.find(display => String(display.id) === monitor);
  const area = (target ?? operatorDisplay).workArea;
  const width = Math.min(960, area.width);
  const height = Math.min(stage ? 600 : 570, area.height);
  const bounds = { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height };
  const route = url.pathname + url.search;
  const useFullscreen = fullscreen && (target || monitor === 'window');
  const existing = outputs.get(key);
  if (existing && !existing.isDestroyed()) {
    const previous = new URL(existing.webContents.getURL() || base);
    if (previous.pathname + previous.search !== route) void existing.loadURL(base + route);
    existing.setFullScreen(false);
    existing.setBounds(bounds);
    if (useFullscreen) existing.setFullScreen(true);
    existing.show();
    return;
  }
  const win = createWindow(bounds, route);
  outputs.set(key, win);
  win.on('closed', () => { outputs.delete(key); });
  if (useFullscreen) win.setFullScreen(true);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (desk?.isMinimized()) desk.restore();
    desk?.focus();
  });
  app.whenReady().then(async () => {
    process.env.COMPOSITOR_DESKTOP = '1';
    process.env.COMPOSITOR_PORT = port;
    process.env.COMPOSITOR_DATA_DIR ||= app.getPath('userData');
    const server = await import('../dist/server/server/index.js');
    await server.ready;
    Menu.setApplicationMenu(null);
    ipcMain.handle('show:monitors', event => {
      if (!desk || event.sender !== desk.webContents || event.senderFrame !== desk.webContents.mainFrame ||
          event.senderFrame.url !== `${base}/apresentar`) return [];
      return screen.getAllDisplays().map((display, i) => ({
        id: String(display.id), name: `${display.label || `Monitor ${i + 1}`} · ${display.size.width} × ${display.size.height}`,
      }));
    });
    const allowed = (permission, origin) => new URL(origin || 'about:blank').origin === base &&
      ['media', 'midi', 'clipboard-sanitized-write', 'fullscreen'].includes(permission);
    session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => allowed(permission, origin));
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(allowed(permission, details.requestingUrl || contents.getURL())));
    desk = createWindow({ width: 1440, height: 940, minWidth: 680, minHeight: 540, title: 'Compositor Pro' }, '/apresentar');
    desk.on('closed', () => app.quit());
  }).catch(error => {
    dialog.showErrorBox('Não foi possível abrir o Compositor Pro', error.message);
    app.exit(1);
  });
}
