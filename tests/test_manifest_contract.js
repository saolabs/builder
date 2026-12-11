#!/usr/bin/env node

/** Contract regression cho metadata app/theme do builder đóng dấu. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Compiler = require('../src/index');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saola-manifest-'));
let failed = 0;

function check(name, condition, detail = '') {
    if (condition) {
        console.log(`  ✅ ${name}`);
        return;
    }
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
}

(async () => {
try {
    const runtimeDir = path.join(root, 'node_modules', '@saolabs', 'client');
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.writeFileSync(path.join(runtimeDir, 'package.json'), JSON.stringify({ version: '9.8.7' }));

    const compiler = new Compiler();

    // fuseRows: chỉ bật khi client của dự án có FusedRow (≥ 1.10); theme mặc định tắt.
    {
        const probe = new Compiler();
        probe.projectRoot = root;
        const withClient = (version) => fs.writeFileSync(path.join(runtimeDir, 'package.json'), JSON.stringify({ version }));
        withClient('1.9.0'); check('fuseRows tắt với client 1.9', probe.fuseRowsEnabled() === false);
        withClient('1.10.0'); check('fuseRows bật với client 1.10', probe.fuseRowsEnabled() === true);
        withClient('2.0.1'); check('fuseRows bật với client 2.x', probe.fuseRowsEnabled() === true);
        probe.themeConfig = { slug: 'x' }; check('fuseRows tắt khi build gói theme', probe.fuseRowsEnabled() === false);
        probe.compilerOptions = { fuseRows: true }; check('compiler.fuseRows ghi đè', probe.fuseRowsEnabled() === true);
        probe.themeConfig = null; probe.compilerOptions = { fuseRows: false }; check('compiler.fuseRows=false ghi đè', probe.fuseRowsEnabled() === false);
        fs.rmSync(path.join(runtimeDir, 'package.json')); probe.compilerOptions = {};
        check('fuseRows tắt khi không thấy client', probe.fuseRowsEnabled() === false);
        withClient('9.8.7');
    }
    compiler.compilerOptions = { idMode: 'compact' };
    compiler.themeConfig = {
        slug: 'aurora',
        name: 'Aurora',
        version: '1.2.3',
        context: 'web',
        dist: 'theme-dist',
    };

    compiler.writeThemeManifest(root, {}, {});
    compiler.themeConfig = null;
    compiler.writeBuildManifest(root, { public: 'public/saola' });

    const theme = JSON.parse(fs.readFileSync(path.join(root, 'theme-dist', 'theme.json'), 'utf8'));
    const app = JSON.parse(fs.readFileSync(path.join(root, 'public', 'saola', 'saola.json'), 'utf8'));

    check('app/theme dùng cùng output contract mới', app.contract === theme.contract && app.contract === 2);
    check('app/theme dùng cùng idMode', app.idMode === 'compact' && theme.idMode === 'compact');
    check('theme giữ đúng context', theme.context === 'web');
    check('theme có revision không rỗng', typeof theme.revision === 'string' && theme.revision.length === 16);
    check('app có revision không rỗng', typeof app.revision === 'string' && app.revision.length === 16);
    check('theme ghi phiên bản builder', typeof theme.builder === 'string' && theme.builder.length > 0);
    check('app/theme ghi cùng runtime chẩn đoán', app.runtime === '9.8.7' && theme.runtime === '9.8.7');
    check('theme.json ghi viewFormat mặc định class', theme.viewFormat === 'class');

    // viewFormat: descriptor → theme.json ghi, entry main.js không còn import runtime
    {
        const d = new Compiler();
        check('viewFormat mặc định là class', d.viewFormat() === 'class');
        d.compilerOptions = { viewFormat: 'descriptor' };
        check('viewFormat nhận descriptor', d.viewFormat() === 'descriptor');
        d.compilerOptions = { viewFormat: 'abc' };
        let threw = false; try { d.viewFormat(); } catch { threw = true; }
        check('viewFormat lạ bị từ chối', threw);

        d.compilerOptions = { idMode: 'terse', viewFormat: 'descriptor' };
        d.themeConfig = { slug: 'plain', context: 'web', dist: 'plain-dist' };
        const entryRoot = path.join(root, 'entry');
        fs.mkdirSync(path.join(entryRoot, 'src'), { recursive: true });
        d.writeThemeManifest(entryRoot, {}, {});
        const plainManifest = JSON.parse(fs.readFileSync(path.join(entryRoot, 'plain-dist', 'theme.json'), 'utf8'));
        check('theme.json ghi viewFormat descriptor', plainManifest.viewFormat === 'descriptor');
        await d.generateThemeEntry({ compiled: { registry: 'registry.js' } }, entryRoot, { compiled: '.build/js', saoView: 'src' }, 'plain');
        const entry = fs.readFileSync(path.join(entryRoot, '.build', 'js', 'main.js'), 'utf8');
        check('entry theme descriptor không import @saolabs/client', !entry.includes('@saolabs/client') && !entry.includes('defineBundle'));
        check('entry theme descriptor vẫn xuất views', /export default \{[\s\S]*views: registry/.test(entry));
        d.compilerOptions = { idMode: 'terse' };
        await d.generateThemeEntry({ compiled: { registry: 'registry.js' } }, entryRoot, { compiled: '.build/js', saoView: 'src' }, 'plain');
        const legacy = fs.readFileSync(path.join(entryRoot, '.build', 'js', 'main.js'), 'utf8');
        check('entry theme class vẫn dùng defineBundle', legacy.includes("import { defineBundle } from '@saolabs/client'"));
    }

    // lang của theme: đóng gói vào dist/lang, key phải nằm dưới context, thiếu thư mục thì dọn bản cũ
    {
        const l = new Compiler();
        const langRoot = path.join(root, 'lang-theme');
        l.themeConfig = { slug: 'x', context: 'web', dist: 'dist' };
        fs.mkdirSync(path.join(langRoot, 'lang', 'vi'), { recursive: true });
        fs.writeFileSync(path.join(langRoot, 'lang', 'vi', 'theme.json'), '{"web":{"hero":"Chào"}}');
        fs.writeFileSync(path.join(langRoot, 'lang', 'vi', 'notes.txt'), 'bỏ qua');
        const dist = path.join(langRoot, 'dist');
        check('packThemeLang chép json', l.packThemeLang(langRoot, dist, 'web') === 1
            && fs.readFileSync(path.join(dist, 'lang', 'vi', 'theme.json'), 'utf8').includes('Chào'));
        check('packThemeLang bỏ tệp không phải json', !fs.existsSync(path.join(dist, 'lang', 'vi', 'notes.txt')));
        fs.writeFileSync(path.join(langRoot, 'lang', 'vi', 'theme.json'), '{"admin":{"x":"y"}}');
        let bad = false; try { l.packThemeLang(langRoot, dist, 'web'); } catch (e) { bad = /web\./.test(e.message); }
        check('key ngoài context bị từ chối', bad);
        fs.rmSync(path.join(langRoot, 'lang'), { recursive: true });
        check('không có thư mục lang thì dọn dist/lang cũ', l.packThemeLang(langRoot, dist, 'web') === 0 && !fs.existsSync(path.join(dist, 'lang')));
    }
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
