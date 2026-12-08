const { app, BrowserWindow, ipcMain, net, protocol, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The built site (`sao-dist` output). `app://saola` is a real origin, so the API can allow-list it for CORS
// (a page opened from file:// has the origin `null`, which no API should trust).
const DIST = path.resolve(process.env.SAOLA_DIST || path.join(__dirname, 'dist'));
const ORIGIN = 'app://saola';

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Tokens live in userData, encrypted with the operating system's keychain (safeStorage). Keys are Saola's only.
const vault = () => path.join(app.getPath('userData'), 'saola-secure.json');
const read = () => { try { return JSON.parse(fs.readFileSync(vault(), 'utf8')); } catch { return {}; } };
const write = data => fs.writeFileSync(vault(), JSON.stringify(data), { mode: 0o600 });
const checked = (event, key) => {
    const from = new URL(event.senderFrame.url); // URL.origin is "null" for a custom scheme: compare the parts
    if (from.protocol !== 'app:' || from.host !== 'saola') throw new Error('forbidden');
    if (typeof key !== 'string' || !key.startsWith('saola.') || key.length > 64) throw new Error('invalid key');
};

ipcMain.handle('saola:secure-get', (event, key) => {
    checked(event, key);
    const value = read()[key];
    return value ? safeStorage.decryptString(Buffer.from(value, 'base64')) : null;
});
ipcMain.handle('saola:secure-set', (event, key, value) => {
    checked(event, key);
    if (!safeStorage.isEncryptionAvailable()) throw new Error('encryption unavailable');
    write({ ...read(), [key]: safeStorage.encryptString(String(value)).toString('base64') });
});
ipcMain.handle('saola:secure-delete', (event, key) => {
    checked(event, key);
    const { [key]: _gone, ...rest } = read();
    write(rest);
});

app.whenReady().then(() => {
    protocol.handle('app', request => {
        const { pathname } = new URL(request.url);
        const file = path.join(DIST, path.normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
        if (!file.startsWith(DIST + path.sep)) return new Response('', { status: 403 });
        return net.fetch(pathToFileURL(file).toString());
    });
    const window = new BrowserWindow({
        width: 1100, height: 760,
        webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    window.loadURL(`${ORIGIN}/index.html`);
});

app.on('window-all-closed', () => app.quit());
