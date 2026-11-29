const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');

test('Mitsuba starts on loopback by default', { timeout: 10_000 }, async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'wgl-mitsuba-listener-'));
    const env = { ...process.env };
    delete env.MITSUBA_BIND_ADDRESS;

    const entry = resolve(__dirname, '../../serverapps/mitsuba/main.js');
    const child = spawn(process.execPath, [entry, '-p', '0'], {
        cwd, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const closed = once(child, 'close');
    t.after(async () => {
        child.kill();
        await closed;
        await rm(cwd, { recursive: true, force: true });
    });

    let output = '';
    child.stderr.on('data', (chunk) => { output += chunk; });
    const address = await Promise.race([
        new Promise((resolveAddress) => {
            let stdout = '';
            const readAddress = (chunk) => {
                stdout += chunk;
                const match = stdout.match(/Server listening on (\S+) port (\d+)/);
                if (!match) return;
                child.stdout.off('data', readAddress);
                child.stdout.resume();
                resolveAddress({ host: match[1], port: Number(match[2]) });
            };
            child.stdout.on('data', readAddress);
        }),
        closed.then(([code]) => assert.fail(`Mitsuba exited early (${code}): ${output}`)),
    ]);

    assert.equal(address.host, '127.0.0.1');
    assert.ok(address.port > 0);
    const response = await fetch(`http://127.0.0.1:${address.port}/`, { signal: AbortSignal.timeout(3000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { server: 'mitsuba', num_clients: 0 });
});
