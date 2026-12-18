/**
 * Multi-platform & multi-app configuration resolver and JSON mutators for `sao.config.json`.
 *
 * Inheritance rules (locked):
 *   - Context: macos/windows/linux -> desktop -> app.context -> ("app" if declared, else "web")
 *              ios/android         -> mobile  -> app.context -> ("app" if declared, else "web")
 *              web                 -> "web"
 *   - Engine:  desktop & mobile both default to "tauri"; web defaults to "ssr" (unless dist/mode = "spa")
 */
const PRESETS = ['default', 'unified', 'split-mobile', 'per-platform', 'multi-app'];
const KNOWN_TARGETS = ['web', 'desktop', 'macos', 'windows', 'linux', 'mobile', 'ios', 'android'];
const KNOWN_ENGINES = ['ssr', 'spa', 'tauri', 'electron', 'swiftui', 'compose', 'native'];
const CONTEXT_MODES = ['standalone', 'theme', 'admin-theme', 'package'];

const DEFAULT_BEARER_ENDPOINTS = {
    session: '/api/auth/session',
    login: '/api/auth/token',
    logout: '/api/auth/logout',
    refresh: '/api/auth/refresh',
};

function expandEnvTemplate(value, env = process.env) {
    if (typeof value !== 'string') return value;
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, key, fallback) => {
        const hit = env[key];
        if (hit !== undefined && hit !== '') return hit;
        if (fallback === undefined) return '';
        return expandEnvTemplate(fallback, env);
    });
}

function targetGroup(targetName) {
    if (targetName === 'web') return 'web';
    if (['desktop', 'macos', 'windows', 'linux'].includes(targetName)) return 'desktop';
    if (['mobile', 'ios', 'android'].includes(targetName)) return 'mobile';
    return null;
}

function normalizeTargetSpec(spec) {
    if (spec === undefined || spec === null || spec === false) return { enabled: false };
    if (spec === true) return { enabled: true };
    if (typeof spec === 'string') return { enabled: true, context: spec };
    if (typeof spec === 'object' && !Array.isArray(spec)) {
        return { enabled: spec.enabled !== false, ...spec };
    }
    throw new Error(`Invalid target specification: ${JSON.stringify(spec)}`);
}

function mergeAuth(...layers) {
    const out = {};
    for (const layer of layers) {
        if (!layer || typeof layer !== 'object') continue;
        if (layer.mode !== undefined) out.mode = layer.mode;
        if (layer.guard !== undefined) out.guard = layer.guard;
        if (layer.apiUrl !== undefined) out.apiUrl = layer.apiUrl;
        if (layer.endpoints && typeof layer.endpoints === 'object') {
            out.endpoints = { ...(out.endpoints || {}), ...layer.endpoints };
        }
        if (layer.options && typeof layer.options === 'object') {
            out.options = { ...(out.options || {}), ...layer.options };
        }
    }
    return out;
}

function defaultFolders(config, appName, multiApp, targetName, engine) {
    const platformsRoot = config.paths?.platforms || 'platforms';
    const buildRoot = config.paths?.build || 'build';
    const prefixPlatform = multiApp ? `${platformsRoot}/${appName}` : platformsRoot;
    const prefixBuild = multiApp ? `${buildRoot}/${appName}` : buildRoot;

    if (engine === 'swiftui') {
        const dir = `${prefixPlatform}/apple`;
        return { platformDir: dir, outDir: `${dir}/generated` };
    }
    if (engine === 'compose') {
        const dir = `${prefixPlatform}/android`;
        return { platformDir: dir, outDir: `${dir}/generated` };
    }
    if (engine === 'native') {
        const dir = `${prefixPlatform}/desktop-native`;
        return { platformDir: dir, outDir: `${dir}/generated` };
    }
    if (engine === 'electron') {
        return { platformDir: `${prefixPlatform}/electron`, outDir: `${prefixBuild}/electron` };
    }
    if (engine === 'tauri') {
        return { platformDir: `${prefixPlatform}/tauri`, outDir: `${prefixBuild}/tauri` };
    }
    if (targetName === 'web') {
        return {
            platformDir: `${platformsRoot}/web`,
            outDir: multiApp ? `${buildRoot}/${appName}` : buildRoot,
        };
    }
    return {
        platformDir: `${prefixPlatform}/${targetName}`,
        outDir: `${prefixBuild}/${targetName}`,
    };
}

function ensureApps(config) {
    if (config.apps && Object.keys(config.apps).length > 0) {
        return config.apps;
    }
    const defaultCtx = config.dist?.defaultContext || (config.contexts?.web ? 'web' : Object.keys(config.contexts || {})[0]) || 'web';
    const fallbackAppCtx = config.contexts?.app ? 'app' : defaultCtx;
    const apiUrl = config.defaults?.apiUrl || config.contexts?.[defaultCtx]?.dist?.apiUrl;
    return {
        main: {
            name: config.contexts?.[defaultCtx]?.name || 'Saola App',
            id: 'org.saolabs.app',
            context: fallbackAppCtx,
            ...(apiUrl ? { apiUrl } : {}),
            targets: {
                web: { context: defaultCtx, engine: 'ssr' },
                desktop: true,
                mobile: true,
            },
        },
    };
}

function resolveTarget(config, appName, targetName, env = process.env) {
    if (!KNOWN_TARGETS.includes(targetName)) {
        throw new Error(`Unknown target "${targetName}". Known targets: ${KNOWN_TARGETS.join(', ')}`);
    }
    const apps = ensureApps(config);
    const app = apps[appName];
    if (!app) {
        throw new Error(`Unknown app "${appName}". Known apps: ${Object.keys(apps).join(', ')}`);
    }
    const targets = app.targets || {};
    const group = targetGroup(targetName);
    const parentName = group !== targetName ? group : null;

    const direct = normalizeTargetSpec(targets[targetName]);
    const parent = parentName ? normalizeTargetSpec(targets[parentName]) : { enabled: false };
    const enabled = targets[targetName] !== undefined ? direct.enabled : parent.enabled;
    if (!enabled) return null;

    const multiApp = Object.keys(apps).length > 1;
    const defaultAppContext = app.context || (config.contexts?.app ? 'app' : (config.contexts?.web ? 'web' : Object.keys(config.contexts || {})[0]));
    const context = direct.context
        || (parentName && parent.context)
        || (targetName === 'web' ? (config.contexts?.web ? 'web' : defaultAppContext) : defaultAppContext);

    if (!context || !config.contexts?.[context]) {
        throw new Error(`${appName}:${targetName} resolves to missing context "${context}"`);
    }

    const defaults = config.defaults || {};
    const groupDefaultEngine = group === 'web'
        ? 'ssr'
        : (defaults[group]?.engine || 'tauri');
    const explicitMode = direct.mode || (parentName && parent.mode);
    const engine = direct.engine
        || (parentName && parent.engine)
        || (targetName === 'web' && explicitMode ? explicitMode : groupDefaultEngine);

    if (!KNOWN_ENGINES.includes(engine)) {
        throw new Error(`${appName}:${targetName} uses unknown engine "${engine}". Known engines: ${KNOWN_ENGINES.join(', ')}`);
    }
    if (engine === 'native' && group !== 'desktop') {
        throw new Error(`${appName}:${targetName}: engine "native" is for desktop targets (use swiftui or compose on mobile)`);
    }

    const folders = defaultFolders(config, appName, multiApp, targetName, engine);
    const ctxCfg = config.contexts[context] || {};
    const rawApiUrl = direct.apiUrl || (parentName && parent.apiUrl) || app.apiUrl || ctxCfg.dist?.apiUrl || defaults.apiUrl || '';
    const apiUrl = rawApiUrl ? expandEnvTemplate(rawApiUrl, env).replace(/\/+$/, '') : '';
    const id = direct.id || (parentName && parent.id) || app.id;
    if (!id || typeof id !== 'string') {
        throw new Error(`App "${appName}" is missing a reverse-domain bundle id`);
    }

    const isServerRendered = targetName === 'web' && engine === 'ssr';
    const mergedAuth = isServerRendered
        ? mergeAuth(
            ctxCfg.auth,
            app.auth,
            parentName ? parent.auth : undefined,
            direct.auth,
            { mode: direct.auth?.mode || (parentName && parent.auth?.mode) || app.auth?.mode || ctxCfg.auth?.mode || 'cookie' },
        )
        : mergeAuth(
            defaults.auth,
            ctxCfg.auth,
            ctxCfg.dist?.auth,
            app.auth,
            parentName ? parent.auth : undefined,
            direct.auth,
        );
    if (isServerRendered) {
        delete mergedAuth.endpoints;
    } else if (mergedAuth.mode !== 'cookie') {
        mergedAuth.mode = 'bearer';
    }

    return {
        app: appName,
        target: targetName,
        name: app.name || appName,
        id,
        context,
        engine,
        mode: explicitMode || (engine === 'ssr' ? 'ssr' : 'spa'),
        apiUrl,
        platformDir: direct.platformDir || (parentName && parent.platformDir) || folders.platformDir,
        outDir: direct.outDir || (parentName && parent.outDir) || folders.outDir,
        auth: mergedAuth,
    };
}

function validateUniqueAppIds(config) {
    const apps = ensureApps(config);
    const seen = new Map();
    for (const [appName, app] of Object.entries(apps)) {
        if (!app.id) continue;
        const owner = seen.get(app.id);
        if (owner && owner !== appName) {
            throw new Error(`Duplicate app bundle id "${app.id}" shared by "${owner}" and "${appName}". Each app must have its own permanent id.`);
        }
        seen.set(app.id, appName);
    }
}

function resolveAllApps(config, env = process.env) {
    validateUniqueAppIds(config);
    const apps = ensureApps(config);
    const list = [];
    for (const appName of Object.keys(apps)) {
        const declaredTargets = Object.keys(apps[appName].targets || {});
        for (const targetName of declaredTargets) {
            const resolved = resolveTarget(config, appName, targetName, env);
            if (resolved) list.push(resolved);
        }
    }
    return list;
}

/** Router of a packaged build: `hash` by default. Electron serves `app://…/index.html` with no fallback, so only `hash` works there. */
function distRouter(router, engine) {
    return engine === 'electron' ? { ...router, mode: 'hash' } : { mode: 'hash', ...router };
}

function resolveAppTarget(config, spec, env = process.env) {
    validateUniqueAppIds(config);
    const apps = ensureApps(config);
    const [appPart, targetPart] = String(spec || '').split(':', 2);
    const appName = appPart || (apps.main ? 'main' : Object.keys(apps)[0]);
    const app = apps[appName];
    if (!app) {
        throw new Error(`Unknown app "${appName}". Known apps: ${Object.keys(apps).join(', ')}`);
    }
    const candidate = targetPart || (app.targets?.desktop !== undefined ? 'desktop' : Object.keys(app.targets || {})[0]);
    if (!candidate) {
        throw new Error(`App "${appName}" has no targets configured`);
    }
    const resolved = resolveTarget(config, appName, candidate, env);
    if (!resolved) {
        throw new Error(`Target "${appName}:${candidate}" is disabled`);
    }
    return resolved;
}

function resolveContextMode(name, { mode, theme } = {}) {
    if (mode !== undefined) {
        if (!CONTEXT_MODES.includes(mode)) {
            throw new Error(`Unknown context mode "${mode}". Choose one of: ${CONTEXT_MODES.join(', ')}`);
        }
        return mode === 'admin-theme' ? 'package' : mode;
    }
    if (theme) return 'theme';
    return 'standalone';
}

function defaultContextObject(name, { extendsCtx, views, mode, theme, routerMode, guard, fallbackLayout } = {}) {
    const resolvedMode = resolveContextMode(name, { mode, theme });
    const isThemed = resolvedMode === 'theme' || resolvedMode === 'package';
    const selectedTheme = isThemed ? (theme || 'default') : undefined;
    const router = routerMode || (name === 'web' ? 'history' : 'hash');
    return {
        name: name.charAt(0).toUpperCase() + name.slice(1),
        mode: resolvedMode,
        ...(selectedTheme ? { theme: selectedTheme } : {}),
        namespace: name,
        ...(extendsCtx ? { extends: extendsCtx } : {}),
        ...(fallbackLayout ? { fallbackLayout } : {}),
        app: [],
        views: { [name]: views || (isThemed ? `${name}/themes/${selectedTheme}/views` : `${name}/views`) },
        blade: { [name]: name },
        compiled: {
            views: `${name}/views`,
            app: `${name}/app`,
            registry: `${name}/registry.js`,
        },
        router: { mode: router },
        ...(guard ? { auth: { guard } } : {}),
    };
}

function ensurePathsAndDefaults(config, { apiUrl, desktopEngine = 'tauri', mobileEngine = 'tauri' } = {}) {
    config.paths = {
        resources: 'resources/saola',
        saoView: 'resources/saola',
        bladeView: 'platforms/web/generated/blade',
        compiled: 'platforms/web/generated/js',
        public: 'platforms/web/generated/public',
        platforms: 'platforms',
        build: 'build',
        runtime: 'storage/saola/dist-runtime.json',
        ...(config.paths || {}),
    };
    config.defaults = {
        apiUrl: apiUrl || config.defaults?.apiUrl || '${SAOLA_DIST_API_URL:-http://127.0.0.1:8000}',
        desktop: { engine: desktopEngine, ...(config.defaults?.desktop || {}) },
        mobile: { engine: mobileEngine, ...(config.defaults?.mobile || {}) },
        auth: config.defaults?.auth || {
            mode: 'bearer',
            endpoints: { ...DEFAULT_BEARER_ENDPOINTS },
        },
    };
    config.contexts = config.contexts || {};
}

function addContext(config, name, options = {}) {
    if (!name || !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
        throw new Error(`Invalid context name "${name}"`);
    }
    const next = structuredClone(config || {});
    ensurePathsAndDefaults(next);
    if (options.extendsCtx && !next.contexts[options.extendsCtx]) {
        throw new Error(`Parent context "${options.extendsCtx}" does not exist in config`);
    }
    if (next.contexts[name] && !options.force) {
        throw new Error(`Context "${name}" already exists (pass --force to overwrite)`);
    }
    next.contexts[name] = defaultContextObject(name, options);
    return next;
}

function addApp(config, name, options = {}) {
    if (!name || !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
        throw new Error(`Invalid app name "${name}"`);
    }
    const next = structuredClone(config || {});
    ensurePathsAndDefaults(next, options);
    next.apps = next.apps || {};
    if (next.apps[name] && !options.force) {
        throw new Error(`App "${name}" already exists (pass --force to overwrite)`);
    }
    const fallbackId = name === 'main' ? 'com.example.app' : `com.example.${name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
    const id = options.id || fallbackId;
    const context = options.context || (next.contexts.app ? 'app' : 'web');
    const targets = {};
    if (options.web !== undefined && options.web !== false) {
        targets.web = typeof options.web === 'string' ? options.web : (next.contexts.web ? 'web' : context);
    } else if (options.web === undefined && next.contexts.web) {
        targets.web = 'web';
    }
    if (options.desktop !== false) {
        if (typeof options.desktop === 'string') targets.desktop = options.desktopEngine ? { context: options.desktop, engine: options.desktopEngine } : options.desktop;
        else if (options.desktopEngine) targets.desktop = { engine: options.desktopEngine };
        else targets.desktop = true;
    }
    if (options.mobile !== false && options.ios === undefined && options.android === undefined) {
        if (typeof options.mobile === 'string') targets.mobile = options.mobileEngine ? { context: options.mobile, engine: options.mobileEngine } : options.mobile;
        else if (options.mobileEngine) targets.mobile = { engine: options.mobileEngine };
        else targets.mobile = true;
    }
    if (options.ios !== undefined && options.ios !== false) {
        targets.ios = typeof options.ios === 'string' ? options.ios : true;
    }
    if (options.android !== undefined && options.android !== false) {
        targets.android = typeof options.android === 'string' ? options.android : true;
    }

    next.apps[name] = {
        name: options.title || (name === 'main' ? 'Saola App' : `Saola ${name.charAt(0).toUpperCase() + name.slice(1)}`),
        id,
        context,
        ...(options.apiUrl ? { apiUrl: options.apiUrl } : {}),
        ...(options.guard ? { auth: { guard: options.guard } } : {}),
        targets,
    };
    validateUniqueAppIds(next);
    return next;
}

function setAppTarget(config, appName, targetName, options = {}) {
    if (!KNOWN_TARGETS.includes(targetName)) {
        throw new Error(`Unknown target "${targetName}". Known targets: ${KNOWN_TARGETS.join(', ')}`);
    }
    const next = structuredClone(config || {});
    if (!next.apps?.[appName]) {
        throw new Error(`App "${appName}" does not exist`);
    }
    if (options.context && !next.contexts?.[options.context]) {
        throw new Error(`Context "${options.context}" does not exist`);
    }
    if (options.engine && !KNOWN_ENGINES.includes(options.engine)) {
        throw new Error(`Unknown engine "${options.engine}"`);
    }
    const targets = next.apps[appName].targets || (next.apps[appName].targets = {});
    if (options.disable) {
        targets[targetName] = false;
        return next;
    }
    const cur = typeof targets[targetName] === 'object' && targets[targetName] !== null
        ? { ...targets[targetName] }
        : (typeof targets[targetName] === 'string' ? { context: targets[targetName] } : {});

    if (options.context) cur.context = options.context;
    if (options.engine) cur.engine = options.engine;
    if (options.mode) cur.mode = options.mode;
    if (options.id) cur.id = options.id;
    if (options.apiUrl) cur.apiUrl = options.apiUrl;
    if (options.outDir) cur.outDir = options.outDir;
    if (options.platformDir) cur.platformDir = options.platformDir;

    const keys = Object.keys(cur);
    if (keys.length === 0) targets[targetName] = true;
    else if (keys.length === 1 && keys[0] === 'context') targets[targetName] = cur.context;
    else targets[targetName] = cur;

    return next;
}

function initConfig(existing = {}, options = {}) {
    const preset = options.preset || 'default';
    if (!PRESETS.includes(preset)) {
        throw new Error(`Unknown preset "${preset}". Choose one of: ${PRESETS.join(', ')}`);
    }
    const next = structuredClone(existing || {});
    ensurePathsAndDefaults(next, options);

    const ensureCtx = (ctxName, opts) => {
        if (!next.contexts[ctxName] || options.force) {
            next.contexts[ctxName] = defaultContextObject(ctxName, opts);
        }
    };

    const appTitle = options.name || next.contexts.web?.name || 'Saola App';
    const appId = options.id || 'com.example.app';

    if (preset === 'unified') {
        ensureCtx('web', {});
        next.apps = {
            main: {
                name: appTitle,
                id: appId,
                context: 'web',
                targets: { web: 'web', desktop: true, mobile: true },
            },
        };
    } else if (preset === 'default') {
        ensureCtx('web', {});
        ensureCtx('app', {});
        next.apps = {
            main: {
                name: appTitle,
                id: appId,
                context: 'app',
                targets: { web: 'web', desktop: true, mobile: true },
            },
        };
    } else if (preset === 'split-mobile') {
        ensureCtx('web', {});
        ensureCtx('app', {});
        ensureCtx('mobile', { extendsCtx: 'app', fallbackLayout: '_native.shell' });
        next.apps = {
            main: {
                name: appTitle,
                id: appId,
                context: 'app',
                targets: { web: 'web', desktop: 'app', mobile: 'mobile' },
            },
        };
    } else if (preset === 'per-platform') {
        ensureCtx('web', {});
        ensureCtx('desktop', { routerMode: 'hash' });
        ensureCtx('ios', { routerMode: 'hash', fallbackLayout: '_native.shell' });
        ensureCtx('android', { routerMode: 'hash', fallbackLayout: '_native.shell' });
        next.apps = {
            main: {
                name: appTitle,
                id: appId,
                context: 'desktop',
                targets: {
                    web: 'web',
                    desktop: 'desktop',
                    ios: 'ios',
                    android: 'android',
                },
            },
        };
    } else if (preset === 'multi-app') {
        ensureCtx('web', {});
        ensureCtx('app', {});
        ensureCtx('mobile', { extendsCtx: 'app', fallbackLayout: '_native.shell' });
        ensureCtx('admin', { routerMode: 'hash', guard: 'admin' });
        ensureCtx('admin_mobile', { extendsCtx: 'admin', routerMode: 'hash', guard: 'admin', fallbackLayout: '_native.shell' });
        next.apps = {
            user: {
                name: appTitle,
                id: appId,
                context: 'app',
                targets: { web: 'web', desktop: 'app', mobile: 'mobile' },
            },
            admin: {
                name: `${appTitle} Admin`,
                id: `${appId}.admin`,
                context: 'admin',
                auth: { guard: 'admin' },
                targets: {
                    web: { context: 'admin', mode: 'spa' },
                    desktop: 'admin',
                    mobile: 'admin_mobile',
                },
            },
        };
    }

    validateUniqueAppIds(next);
    return next;
}

function formatResolvedTable(entries) {
    if (!entries.length) return 'No enabled targets configured.';
    const headers = ['TARGET', 'CONTEXT', 'ENGINE', 'ID', 'PLATFORM_DIR', 'OUT_DIR', 'AUTH'];
    const rows = entries.map(e => [
        `${e.app}:${e.target}`,
        e.context,
        e.engine,
        e.id,
        e.platformDir,
        e.outDir,
        `${e.auth.mode || 'cookie'}${e.auth.guard ? ` (${e.auth.guard})` : ''}`,
    ]);
    const widths = headers.map((h, idx) => Math.max(h.length, ...rows.map(r => String(r[idx]).length)));
    const fmt = row => row.map((col, idx) => String(col).padEnd(widths[idx])).join('  ');
    return [fmt(headers), ...rows.map(fmt)].join('\n');
}

function scaffoldContextDirs(rootDir, config, name, { fs = require('node:fs'), path = require('node:path') } = {}) {
    const saoView = config.paths?.saoView || 'resources/saola';
    const ctx = config.contexts?.[name];
    if (!ctx) return [];
    const base = path.resolve(rootDir, saoView, name);
    const created = [];
    const makeDir = rel => {
        const target = path.join(base, rel);
        fs.mkdirSync(target, { recursive: true });
        created.push(target);
    };
    const isThemed = ctx.mode === 'theme' || ctx.mode === 'package';
    makeDir('app');
    makeDir('assets');
    if (isThemed) {
        const t = ctx.theme || 'default';
        for (const sub of ['app', 'assets/css', 'views/components', 'views/layouts', 'views/modules', 'lang']) {
            makeDir(`themes/${t}/${sub}`);
        }
        if (ctx.mode === 'package') {
            const manifest = path.join(base, `themes/${t}/theme.manifest.json`);
            if (!fs.existsSync(manifest)) {
                fs.writeFileSync(manifest, JSON.stringify({
                    contract: 1,
                    name: t,
                    view_context: `${name}.${t}`,
                    views: 'views',
                    css: 'assets/css/app.css',
                }, null, 2) + '\n');
            }
        }
    } else {
        for (const sub of ['assets/css', 'views/components', 'views/layouts', 'views/modules']) {
            makeDir(sub);
        }
    }
    return created;
}

module.exports = {
    PRESETS,
    KNOWN_TARGETS,
    KNOWN_ENGINES,
    CONTEXT_MODES,
    DEFAULT_BEARER_ENDPOINTS,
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
    scaffoldContextDirs,
    formatResolvedTable,
};
