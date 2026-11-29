const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chmod, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { after, before, test } = require('node:test');
const Mitsuba = require('../../serverapps/mitsuba/mitsuba.js');

const originalPath = process.env.PATH;
let workspace;

before(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'wgl-mitsuba-test-'));
    Mitsuba.temp_folder = join(workspace, 'temp');
    Mitsuba.start();

    for (const name of ['mitsuba', 'mtsutil', 'unzip']) {
        const executable = join(workspace, name);
        await writeFile(executable, `#!${process.execPath}
const command = require('node:path').basename(process.argv[1]);
const fs = require('node:fs');
const behavior = fs.readFileSync('behavior', 'utf8');
if (behavior === command) setInterval(() => {}, 1000);
else if (behavior === 'fail-tone' && command === 'mtsutil') process.exitCode = 3;
else fs.writeFileSync(command + '.ran', '');
`);
        await chmod(executable, 0o755);
    }
    process.env.PATH = workspace;
});

after(async () => {
    process.env.PATH = originalPath;
    await rm(workspace, { recursive: true, force: true });
});

async function joinClient(t, behavior) {
    const messages = [];
    const client = Mitsuba.onClientJoin({
        connected: true,
        remoteAddress: 'loopback test',
        send: (message) => messages.push(JSON.parse(message)),
    });
    t.after(() => Mitsuba.onClientLeave(client));
    await writeFile(join(client.folder, 'behavior'), behavior);
    return { client, messages };
}

async function waitFor(predicate) {
    for (let i = 0; i < 200; i++) {
        const value = predicate();
        if (value) return value;
        await delay(10);
    }
    assert.fail('Timed out waiting for the Mitsuba worker');
}

for (const command of ['unzip', 'mitsuba', 'mtsutil']) {
    test(`disconnect during ${command} kills the child and clears the client folder`, async (t) => {
        const { client, messages } = await joinClient(t, command);
        if (command === 'unzip') {
            client.onMessage({ action: 'startbin', filename: 'assets.zip' });
            client.onBinary(Buffer.from('fixture'));
            client.onMessage({ action: 'endbin', unzip: true, size: 7 });
        } else {
            client.onMessage({ action: 'renderFrame' });
        }
        const child = await waitFor(() => client.all_processes.find((process) => process.spawnfile === command));
        const closed = once(child, 'close');
        const sent = messages.length;
        Mitsuba.onClientLeave(client);
        assert.deepEqual(await closed, [null, 'SIGTERM']);
        assert.equal(client.all_processes.length, 0);
        assert.equal(existsSync(client.folder), false);
        assert.equal(Mitsuba.clients_by_id[client.id], undefined);
        assert.equal(messages.length, sent);
        assert.equal(messages.some(({ action }) => action === 'frame_ready'), false);
    });
}

test('disconnect while an upload is pending cancels the render retry', async (t) => {
    const { client } = await joinClient(t, 'none');
    client.onMessage({ action: 'startbin', filename: 'mesh.obj' });
    client.onMessage({ action: 'renderFrame' });
    assert.ok(client.render_timer);
    Mitsuba.onClientLeave(client);
    assert.equal(client.render_timer, null);
    assert.equal(client.all_processes.length, 0);
    assert.equal(existsSync(client.folder), false);
});

test('tone mapping failure reports an error and no frame', async (t) => {
    const { client, messages } = await joinClient(t, 'fail-tone');
    client.onMessage({ action: 'renderFrame' });
    const message = await waitFor(() => messages.find(({ action }) => action === 'error_mitsuba'));
    assert.equal(message.code, 3);
    assert.equal(messages.some(({ action }) => action === 'frame_ready'), false);
});

test('missing renderer reports a spawn error and leaves the worker idle', async (t) => {
    const { client, messages } = await joinClient(t, 'none');
    const savedPath = process.env.PATH;
    try {
        process.env.PATH = client.folder;
        client.onMessage({ action: 'renderFrame' });
        const message = await waitFor(() => messages.find(({ action }) => action === 'error_mitsuba'));
        assert.equal(message.code, 'ENOENT');
        assert.equal(client.all_processes.length, 0);
        assert.equal(client.mitsuba_process, null);
    } finally {
        process.env.PATH = savedPath;
    }
});

test('a replacement render stays active after the first renderer closes', async (t) => {
    const { client, messages } = await joinClient(t, 'mitsuba');
    client.onMessage({ action: 'renderFrame' });
    const first = client.mitsuba_process;
    const closed = once(first, 'close');
    await writeFile(join(client.folder, 'behavior'), 'none');
    client.onMessage({ action: 'renderFrame' });
    assert.notEqual(client.mitsuba_process, first);
    await closed;
    await waitFor(() => messages.find(({ action }) => action === 'frame_ready'));
    assert.equal(await readFile(join(client.folder, 'mtsutil.ran'), 'utf8'), '');
    assert.equal(messages.filter(({ action }) => action === 'frame_ready').length, 1);
});
