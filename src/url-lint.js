const fs = require('node:fs');
const path = require('node:path');

/**
 * Rule: a view never writes an internal path. Links, forms and navigation go through href('<route name>', params) so a changed
 * prefix, a translated slug or another host/origin (dist builds) is a routing change, not a view change.
 * Marker `sao-allow-url` on the same line opts that line out (a deliberate fixed path, e.g. a mailto-like or file download).
 * Regex-based: it catches the common literal forms, not every way of building a string.
 */
const RULES = [
    // <a href="/x">, <form action='/x'>, <Component href="/x"> — a single leading slash, no {{ }} (href() output) in the value.
    { re: /(?<![.\w-])(?:href|action)\s*=\s*(["'])\/(?!\/)[^"']*\1/g, why: 'literal internal path in href/action' },
    // navigate('/x'), App.Router.navigate("/x"), router.push('/x'), go('/x')
    { re: /\b(?:navigate|push|replace)\(\s*(["'`])\/(?!\/)/g, why: 'literal internal path in navigate()' },
    // location.href = '/x', location.assign('/x')
    { re: /\blocation(?:\.href\s*=|\.assign\()\s*(["'`])\/(?!\/)/g, why: 'literal internal path assigned to location' },
];

function* saoFiles(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* saoFiles(full);
        else if (entry.name.endsWith('.sao')) yield full;
    }
}

function lintSource(text, file = '') {
    const found = [];
    text.split('\n').forEach((line, i) => {
        if (line.includes('sao-allow-url')) return;
        for (const { re, why } of RULES) {
            re.lastIndex = 0;
            if (re.test(line)) found.push({ file, line: i + 1, why, text: line.trim().slice(0, 120) });
        }
    });
    return found;
}

function lintViews(root) {
    if (!fs.existsSync(root)) return [];
    return [...saoFiles(root)].flatMap(file => lintSource(fs.readFileSync(file, 'utf8'), file));
}

function assertNoLiteralUrls(root, projectRoot = root) {
    const found = lintViews(root);
    if (!found.length) return;
    const list = found.map(f => `  ${path.relative(projectRoot, f.file)}:${f.line}  ${f.why}\n      ${f.text}`).join('\n');
    throw new Error(`Views must link through href('route.name'), never a literal path (docs/URL_AND_ROUTE_RULES.md):\n${list}`);
}

module.exports = { lintSource, lintViews, assertNoLiteralUrls };
