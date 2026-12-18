const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
    expandEnvTemplate,
    resolveTarget,
    resolveAllApps,
    resolveAppTarget,
    distRouter,
    validateUniqueAppIds,
    initConfig,
    addContext,
    addApp,
    setAppTarget,
} = require('../src/apps');
const { runConfigCli } = require('../src/config-cli');
const ConfigManager = require('../src/config-manager');

describe('Multi-platform and multi-app configuration', () => {
    it('forces the hash router for Electron, which has no index.html fallback', () => {
        assert.equal(distRouter({ mode: 'history' }, 'electron').mode, 'hash');
        assert.equal(distRouter({ mode: 'history' }, 'tauri').mode, 'history');
        assert.equal(distRouter(undefined, 'tauri').mode, 'hash');
    });

    it('expands ${VAR} and ${VAR:-fallback} templates', () => {
        const env = { API: 'https://api.example.com', EMPTY: '' };
        assert.equal(expandEnvTemplate('${API:-http://127.0.0.1:8000}', env), 'https://api.example.com');
        assert.equal(expandEnvTemplate('${EMPTY:-http://127.0.0.1:8000}', env), 'http://127.0.0.1:8000');
        assert.equal(expandEnvTemplate('${MISSING:-fallback}', env), 'fallback');
        assert.equal(expandEnvTemplate('${MISSING}', env), '');
    });

    it('defaults desktop and mobile both to tauri and app context to app', () => {
        const cfg = initConfig({}, { preset: 'default', name: 'My App', id: 'com.acme.app', apiUrl: 'https://api.acme.com' });
        ConfigManager.validateConfig(cfg);
        assert.equal(cfg.defaults.desktop.engine, 'tauri');
        assert.equal(cfg.defaults.mobile.engine, 'tauri');
        assert.ok(cfg.contexts.web);
        assert.ok(cfg.contexts.app);

        const web = resolveTarget(cfg, 'main', 'web');
        const desktop = resolveTarget(cfg, 'main', 'desktop');
        const mobile = resolveTarget(cfg, 'main', 'mobile');
        const ios = resolveTarget(cfg, 'main', 'ios');

        assert.equal(web.context, 'web');
        assert.equal(web.engine, 'ssr');
        assert.equal(web.auth.mode, 'cookie');

        assert.equal(desktop.context, 'app');
        assert.equal(desktop.engine, 'tauri');
        assert.equal(desktop.platformDir, 'platforms/tauri');
        assert.equal(desktop.outDir, 'build/tauri');
        assert.equal(desktop.auth.mode, 'bearer');

        assert.equal(mobile.context, 'app');
        assert.equal(mobile.engine, 'tauri');
        assert.equal(ios.context, 'app');
        assert.equal(ios.engine, 'tauri');
    });

    it('supports unified, split-mobile, per-platform, and multi-app presets with inheritance', () => {
        const unified = initConfig({}, { preset: 'unified', id: 'com.acme.uni' });
        assert.equal(resolveTarget(unified, 'main', 'desktop').context, 'web');
        assert.equal(resolveTarget(unified, 'main', 'mobile').context, 'web');

        const split = initConfig({}, { preset: 'split-mobile', id: 'com.acme.split' });
        assert.equal(resolveTarget(split, 'main', 'desktop').context, 'app');
        assert.equal(resolveTarget(split, 'main', 'mobile').context, 'mobile');
        assert.equal(resolveTarget(split, 'main', 'ios').context, 'mobile');
        assert.equal(resolveTarget(split, 'main', 'ios').engine, 'tauri');

        const perPlat = initConfig({}, { preset: 'per-platform', id: 'com.acme.plat' });
        assert.equal(resolveTarget(perPlat, 'main', 'desktop').context, 'desktop');
        assert.equal(resolveTarget(perPlat, 'main', 'ios').context, 'ios');
        assert.equal(resolveTarget(perPlat, 'main', 'android').context, 'android');

        const multi = initConfig({}, { preset: 'multi-app', name: 'Acme', id: 'com.acme' });
        const userDesktop = resolveTarget(multi, 'user', 'desktop');
        const adminMobile = resolveTarget(multi, 'admin', 'mobile');
        const adminIos = resolveTarget(multi, 'admin', 'ios');

        assert.equal(userDesktop.id, 'com.acme');
        assert.equal(userDesktop.platformDir, 'platforms/user/tauri');
        assert.equal(userDesktop.outDir, 'build/user/tauri');

        assert.equal(adminMobile.id, 'com.acme.admin');
        assert.equal(adminMobile.context, 'admin_mobile');
        assert.equal(adminMobile.engine, 'tauri');
        assert.equal(adminMobile.platformDir, 'platforms/admin/tauri');
        assert.equal(adminMobile.outDir, 'build/admin/tauri');
        assert.equal(adminMobile.auth.guard, 'admin');

        assert.equal(adminIos.context, 'admin_mobile');
        assert.equal(adminIos.engine, 'tauri');
    });

    it('rejects duplicate bundle ids across distinct apps and synthesizes backward-compatible main app', () => {
        const legacy = {
            paths: { resources: 'resources/saola', saoView: 'resources/saola', bladeView: 'b', compiled: 'c' },
            contexts: { web: { name: 'Web', app: [], views: { web: 'web/views' }, blade: { web: 'web' }, compiled: {}, dist: { apiUrl: 'http://127.0.0.1:8031' } } },
            dist: { defaultContext: 'web' },
        };
        const resolved = resolveAllApps(legacy);
        assert.equal(resolved.length, 3);
        assert.equal(resolved[1].target, 'desktop');
        assert.equal(resolved[1].engine, 'tauri');
        assert.equal(resolved[1].apiUrl, 'http://127.0.0.1:8031');

        assert.throws(() => {
            const bad = initConfig({}, { preset: 'multi-app', id: 'com.dup' });
            bad.apps.admin.id = 'com.dup';
            validateUniqueAppIds(bad);
        }, /Duplicate app bundle id/);
    });

    it('mutates config via pure helpers and CLI while preserving custom fields', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sao-config-cli-'));
        try {
            const configFile = path.join(dir, 'sao.config.json');
            fs.writeFileSync(configFile, JSON.stringify({ customFlag: 42 }, null, 2));

            runConfigCli(['init', '--preset', 'default', '--name', 'Demo', '--id', 'com.demo.app'], dir);
            runConfigCli(['add-context', 'admin', '--guard', 'admin', '--router', 'hash', '--mkdir'], dir);
            runConfigCli(['add-context', 'store', '--mode', 'theme', '--theme', 'aurora', '--mkdir'], dir);
            runConfigCli(['add-context', 'portal', '--mode', 'admin-theme', '--theme', 'clean', '--mkdir'], dir);
            runConfigCli(['add-app', 'admin', '--title', 'Demo Admin', '--id', 'com.demo.admin', '--context', 'admin', '--web', 'admin'], dir);
            runConfigCli(['set-target', 'admin', 'ios', '--engine', 'swiftui', '--out-dir', 'platforms/admin/ios/gen'], dir);

            const written = JSON.parse(fs.readFileSync(configFile, 'utf8'));
            assert.equal(written.customFlag, 42);
            assert.equal(written.contexts.admin.mode, 'standalone');
            assert.ok(fs.existsSync(path.join(dir, 'resources/saola/admin/app')));
            assert.ok(fs.existsSync(path.join(dir, 'resources/saola/admin/assets/css')));
            assert.ok(fs.existsSync(path.join(dir, 'resources/saola/admin/views/components')));
            assert.equal(written.contexts.store.mode, 'theme');
            assert.ok(fs.existsSync(path.join(dir, 'resources/saola/store/themes/aurora/assets/css')));
            assert.ok(fs.existsSync(path.join(dir, 'resources/saola/store/themes/aurora/lang')));
            assert.equal(written.contexts.portal.mode, 'package');
            assert.ok(fs.existsSync(path.join(dir, 'resources/saola/portal/themes/clean/theme.manifest.json')));

            const adminIos = resolveAppTarget(written, 'admin:ios');
            assert.equal(adminIos.context, 'admin');
            assert.equal(adminIos.engine, 'swiftui');
            assert.equal(adminIos.outDir, 'platforms/admin/ios/gen');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('auto-discovers context and theme CSS without manual dist.assets config', () => {
        const { validateContext } = require('../src/dist');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sao-css-autodiscover-'));
        try {
            fs.mkdirSync(path.join(dir, 'resources/saola/app/assets/css'), { recursive: true });
            fs.mkdirSync(path.join(dir, 'resources/saola/web/themes/default/assets/css'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'resources/saola/app/assets/css/app.css'), 'body{}');
            fs.writeFileSync(path.join(dir, 'resources/saola/web/themes/default/assets/css/app.css'), 'main{}');

            const source = {
                paths: { saoView: 'resources/saola', compiled: 'platforms/web/generated/js' },
                contexts: {
                    app: { mode: 'standalone', views: { app: 'app/views' } },
                    web: { mode: 'theme', theme: 'default', views: { web: 'web/themes/default/views' } },
                },
            };
            const distCfg = {
                outDir: 'build',
                contexts: {
                    app: { router: { routes: [{ path: '/', component: 'app.todo' }] } },
                    web: { router: { routes: [{ path: '/', component: 'web.todo' }] } },
                },
            };
            const appRes = validateContext(distCfg, source, 'app', dir);
            const webRes = validateContext(distCfg, source, 'web', dir);
            assert.deepEqual(appRes.sourceStyles, [path.resolve(dir, 'resources/saola/app/assets/css/app.css')]);
            assert.deepEqual(webRes.sourceStyles, [path.resolve(dir, 'resources/saola/web/themes/default/assets/css/app.css')]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('handles addContext, addApp, and setAppTarget edge cases safely', () => {
        let cfg = initConfig({}, { preset: 'default', id: 'com.acme.app' });
        cfg = addContext(cfg, 'tablet', { extendsCtx: 'app' });
        assert.equal(cfg.contexts.tablet.extends, 'app');
        cfg = addApp(cfg, 'staff', { id: 'com.acme.staff', context: 'tablet', mobileEngine: 'compose' });
        assert.equal(resolveTarget(cfg, 'staff', 'mobile').engine, 'compose');
        cfg = setAppTarget(cfg, 'staff', 'desktop', { engine: 'electron' });
        assert.equal(resolveTarget(cfg, 'staff', 'desktop').engine, 'electron');
        assert.equal(resolveTarget(cfg, 'staff', 'desktop').platformDir, 'platforms/staff/electron');
    });
});
