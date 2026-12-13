const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Compiler = require('../src/index');

test('a Cargo project compiles with rust-saoc unless a PHP compiler is chosen', () => {
    const { SAOLA_COMPILER, SAOLA_PHP_COMPILER } = process.env;
    delete process.env.SAOLA_COMPILER;
    delete process.env.SAOLA_PHP_COMPILER;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saola-rust-'));
    try {
        const compiler = new Compiler();
        assert.strictEqual(compiler.resolveRustCompiler(root), null);
        fs.writeFileSync(path.join(root, 'Cargo.toml'), '');
        assert.strictEqual(compiler.resolveRustCompiler(root), 'rust-saoc');
        process.env.SAOLA_COMPILER = '/opt/rust-saoc';
        assert.strictEqual(compiler.resolveRustCompiler(root), '/opt/rust-saoc');
        fs.mkdirSync(path.join(root, 'vendor/bin'), { recursive: true });
        fs.writeFileSync(path.join(root, 'vendor/bin/saoc'), '');
        assert.strictEqual(compiler.resolveRustCompiler(root), null);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
        if (SAOLA_COMPILER === undefined) delete process.env.SAOLA_COMPILER;
        else process.env.SAOLA_COMPILER = SAOLA_COMPILER;
        if (SAOLA_PHP_COMPILER !== undefined) process.env.SAOLA_PHP_COMPILER = SAOLA_PHP_COMPILER;
    }
});
