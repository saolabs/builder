#!/usr/bin/env node
/**
 * Production assets of a server-rendered Laravel for Rust app: views become client modules and Jinja
 * templates, then one Vite bundle per context at public/saola/<context>/<context>.{js,css}.
 */
const fs = require('node:fs');
const path = require('node:path');
const ConfigManager = require('./config-manager');
const Compiler = require('./index');
const { discoverContextCss, viteAliases, loadVite } = require('./dist');

async function buildWeb(projectRoot, context = 'web', { minify = true } = {}, dependencies = {}) {
    const { config } = ConfigManager.loadConfig(projectRoot);
    if (!config.contexts?.[context]) throw new Error(`Unknown context: ${context}`);
    const compiler = dependencies.compiler || new Compiler();
    if (!compiler.resolveRustCompiler(projectRoot)) throw new Error('sao-web builds Laravel for Rust apps (Cargo.toml); a PHP app uses the @saolabs/builder/vite plugin');
    // Server Rust chỉ nạp template trong resources/views, dù `paths.bladeView` của bản dist trỏ nơi khác.
    config.paths = { ...config.paths, bladeView: 'resources/views' };
    const css = discoverContextCss(projectRoot, config, context);
    const { viteBuild, plugins } = dependencies.viteBuild
        ? { viteBuild: dependencies.viteBuild, plugins: [] }
        : await loadVite(projectRoot, css.length);
    await compiler.buildContext(config, projectRoot, context);
    const entry = path.resolve(projectRoot, config.paths.compiled, `app.${context}.js`);
    if (!fs.existsSync(entry)) throw new Error(`Missing compiled entry: ${path.relative(projectRoot, entry)}`);

    const temporary = fs.mkdtempSync(path.join(projectRoot, '.saola-web-'));
    const outDir = path.join(projectRoot, 'public/saola', context);
    try {
        const input = path.join(temporary, `${context}.js`);
        const imports = [...css.map(file => path.resolve(projectRoot, file)), entry];
        fs.writeFileSync(input, imports.map(file => `import ${JSON.stringify(file)};\n`).join(''));
        await viteBuild({
            configFile: false, root: projectRoot, publicDir: false, base: `/saola/${context}/`, logLevel: 'warn', plugins,
            resolve: { alias: viteAliases(projectRoot, config, context) },
            build: {
                outDir, emptyOutDir: true, minify, cssCodeSplit: false,
                rollupOptions: {
                    input: { [context]: input },
                    output: {
                        entryFileNames: '[name].js',
                        chunkFileNames: 'chunks/[name]-[hash].js',
                        assetFileNames: asset => (asset.names?.[0] || asset.name || '').endsWith('.css') ? `${context}.css` : 'assets/[name]-[hash][extname]',
                    },
                },
            },
        });
    } finally {
        fs.rmSync(temporary, { recursive: true, force: true });
    }
    return outDir;
}

async function main(args) {
    const context = args.find(arg => !arg.startsWith('--')) || 'web';
    const outDir = await buildWeb(process.cwd(), context, { minify: !args.includes('--dev') });
    console.log(`Saola web: ${path.relative(process.cwd(), outDir)}`);
}

if (require.main === module) {
    main(process.argv.slice(2)).catch(error => {
        console.error(`Saola web failed: ${error.message}`);
        process.exit(1);
    });
}

module.exports = { buildWeb };
