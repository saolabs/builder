#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const {
    PRESETS,
    CONTEXT_MODES,
    resolveAllApps,
    resolveAppTarget,
    initConfig,
    addContext,
    addApp,
    setAppTarget,
    scaffoldContextDirs,
    formatResolvedTable,
} = require('./apps');

function takeFlag(args, flag) {
    const out = [];
    let val;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === flag) {
            if (i + 1 >= args.length) throw new Error(`${flag} requires a value`);
            val = args[i + 1];
            i++;
        } else if (args[i].startsWith(flag + '=')) {
            val = args[i].slice(flag.length + 1);
        } else {
            out.push(args[i]);
        }
    }
    return { val, rest: out };
}

function takeBool(args, flag) {
    return { present: args.includes(flag), rest: args.filter(a => a !== flag) };
}

function readJson(file) {
    if (!fs.existsSync(file)) return {};
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

function printHelp() {
    console.log(`Saola multi-platform & multi-app configuration CLI

Usage:
  sao-config init [--preset ${PRESETS.join('|')}] [--name <title>] [--id <bundleId>] [--api-url <url>] [--force] [--config sao.config.json]
  sao-config add-context <name> [--mode standalone|theme|admin-theme] [--theme <theme>] [--extends <ctx>] [--views <path>] [--router history|hash] [--guard <name>] [--fallback-layout <layout>] [--mkdir] [--force]
  sao-config add-app <name> [--title <name>] [--id <bundleId>] [--context <ctx>] [--api-url <url>] [--web <ctx>] [--desktop <ctx|true|false>] [--mobile <ctx|true|false>] [--ios <ctx>] [--android <ctx>] [--desktop-engine tauri|electron|native] [--mobile-engine tauri|swiftui|compose] [--force]
  sao-config set-target <app> <target> [--context <ctx>] [--engine <engine>] [--mode ssr|spa] [--id <bundleId>] [--api-url <url>] [--out-dir <dir>] [--platform-dir <dir>] [--disable]
  sao-config show [app[:target]] [--json] [--config sao.config.json]`);
}

function parseBoolOrString(val) {
    if (val === undefined) return undefined;
    if (val === 'true') return true;
    if (val === 'false') return false;
    return val;
}

function runConfigCli(argv = process.argv.slice(2), cwd = process.cwd()) {
    if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
        printHelp();
        return;
    }
    const [cmd, ...rawArgs] = argv;
    let r = takeFlag(rawArgs, '--config');
    const configPath = path.resolve(cwd, r.val || 'sao.config.json');
    const args = r.rest;

    if (cmd === 'show') {
        const jsonFlag = takeBool(args, '--json');
        const spec = jsonFlag.rest[0];
        const cfg = readJson(configPath);
        const result = spec ? [resolveAppTarget(cfg, spec)] : resolveAllApps(cfg);
        if (jsonFlag.present) console.log(JSON.stringify(spec ? result[0] : result, null, 2));
        else console.log(formatResolvedTable(result));
        return;
    }

    if (cmd === 'init') {
        const fPreset = takeFlag(args, '--preset');
        const fName = takeFlag(fPreset.rest, '--name');
        const fId = takeFlag(fName.rest, '--id');
        const fApi = takeFlag(fId.rest, '--api-url');
        const fForce = takeBool(fApi.rest, '--force');
        const updated = initConfig(readJson(configPath), {
            preset: fPreset.val || 'default',
            name: fName.val,
            id: fId.val,
            apiUrl: fApi.val,
            force: fForce.present,
        });
        writeJson(configPath, updated);
        console.log(`Updated ${path.relative(cwd, configPath)} (preset: ${fPreset.val || 'default'}). Edit \`name\`, \`id\`, and \`apiUrl\` as needed:\n`);
        console.log(formatResolvedTable(resolveAllApps(updated)));
        return;
    }

    if (cmd === 'add-context') {
        const fExt = takeFlag(args, '--extends');
        const fViews = takeFlag(fExt.rest, '--views');
        const fMode = takeFlag(fViews.rest, '--mode');
        const fTheme = takeFlag(fMode.rest, '--theme');
        const fRouter = takeFlag(fTheme.rest, '--router');
        const fGuard = takeFlag(fRouter.rest, '--guard');
        const fFallback = takeFlag(fGuard.rest, '--fallback-layout');
        const fMkdir = takeBool(fFallback.rest, '--mkdir');
        const fForce = takeBool(fMkdir.rest, '--force');
        const name = fForce.rest[0];
        if (!name) throw new Error('add-context requires <name>');
        const updated = addContext(readJson(configPath), name, {
            extendsCtx: fExt.val,
            views: fViews.val,
            mode: fMode.val,
            theme: fTheme.val,
            routerMode: fRouter.val,
            guard: fGuard.val,
            fallbackLayout: fFallback.val,
            force: fForce.present,
        });
        writeJson(configPath, updated);
        if (fMkdir.present) {
            scaffoldContextDirs(cwd, updated, name, { fs, path });
        }
        console.log(`Added context "${name}" (${updated.contexts[name].mode}) in ${path.relative(cwd, configPath)}.`);
        return;
    }

    if (cmd === 'add-app') {
        const fTitle = takeFlag(args, '--title');
        const fId = takeFlag(fTitle.rest, '--id');
        const fCtx = takeFlag(fId.rest, '--context');
        const fApi = takeFlag(fCtx.rest, '--api-url');
        const fWeb = takeFlag(fApi.rest, '--web');
        const fDesktop = takeFlag(fWeb.rest, '--desktop');
        const fMobile = takeFlag(fDesktop.rest, '--mobile');
        const fIos = takeFlag(fMobile.rest, '--ios');
        const fAndroid = takeFlag(fIos.rest, '--android');
        const fDEng = takeFlag(fAndroid.rest, '--desktop-engine');
        const fMEng = takeFlag(fDEng.rest, '--mobile-engine');
        const fGuard = takeFlag(fMEng.rest, '--guard');
        const fForce = takeBool(fGuard.rest, '--force');
        const name = fForce.rest[0];
        if (!name) throw new Error('add-app requires <name>');
        const updated = addApp(readJson(configPath), name, {
            title: fTitle.val,
            id: fId.val,
            context: fCtx.val,
            apiUrl: fApi.val,
            web: parseBoolOrString(fWeb.val),
            desktop: parseBoolOrString(fDesktop.val),
            mobile: parseBoolOrString(fMobile.val),
            ios: parseBoolOrString(fIos.val),
            android: parseBoolOrString(fAndroid.val),
            desktopEngine: fDEng.val,
            mobileEngine: fMEng.val,
            guard: fGuard.val,
            force: fForce.present,
        });
        writeJson(configPath, updated);
        console.log(`Added app "${name}" in ${path.relative(cwd, configPath)}:\n`);
        console.log(formatResolvedTable(resolveAllApps(updated)));
        return;
    }

    if (cmd === 'set-target') {
        const fCtx = takeFlag(args, '--context');
        const fEng = takeFlag(fCtx.rest, '--engine');
        const fMode = takeFlag(fEng.rest, '--mode');
        const fId = takeFlag(fMode.rest, '--id');
        const fApi = takeFlag(fId.rest, '--api-url');
        const fOut = takeFlag(fApi.rest, '--out-dir');
        const fPlat = takeFlag(fOut.rest, '--platform-dir');
        const fDisable = takeBool(fPlat.rest, '--disable');
        const [appName, targetName] = fDisable.rest;
        if (!appName || !targetName) throw new Error('set-target requires <app> <target>');
        const updated = setAppTarget(readJson(configPath), appName, targetName, {
            context: fCtx.val,
            engine: fEng.val,
            mode: fMode.val,
            id: fId.val,
            apiUrl: fApi.val,
            outDir: fOut.val,
            platformDir: fPlat.val,
            disable: fDisable.present,
        });
        writeJson(configPath, updated);
        console.log(`Updated target "${appName}:${targetName}" in ${path.relative(cwd, configPath)}:\n`);
        console.log(formatResolvedTable(resolveAllApps(updated)));
        return;
    }

    throw new Error(`Unknown command "${cmd}". Run sao-config --help`);
}

if (require.main === module) {
    try {
        runConfigCli();
    } catch (error) {
        console.error(`sao-config error: ${error.message}`);
        process.exitCode = 1;
    }
}

module.exports = { runConfigCli };
