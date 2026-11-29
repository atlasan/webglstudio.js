import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareEditor } from './editor-check.mjs';

const chromium = process.env.WGL_CHROMIUM || 'chromium';
const classicPath = process.env.WGL_CLASSIC;
const pipelines = classicPath ? ['bundled', 'classic'] : ['bundled'];

const legacyScript = 'js/extra/litegraph.js';
const editor = fileURLToPath(new URL('../../editor/', import.meta.url));
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const classic = classicPath ? await readFile(classicPath) : null;
const exportedFiles = new Map();
const sceneRan = `window.player?.scene?.findNodeComponents(LS.Components.GraphComponent)[0]?.graph
    ?.findNodesByType('basic/watch')[0]?.getInputData(0) === 42`;
const contentTypes = {
    '.js': 'text/javascript', '.json': 'application/json', '.html': 'text/html',
    '.css': 'text/css', '.xml': 'application/xml', '.png': 'image/png',
};
const alternateSceneServer = createServer((request, response) => {
    response.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': request.headers.origin,
        'Access-Control-Allow-Credentials': 'true',
    }).end('{"object_class":"Scene","root":{"name":"redirect fixture"}}');
});
await new Promise((resolve) => alternateSceneServer.listen(0, '127.0.0.1', resolve));
const alternateSceneOrigin = `http://127.0.0.1:${alternateSceneServer.address().port}`;
const server = createServer(async (request, response) => {
    const [, pipeline, ...parts] = new URL(request.url, 'http://localhost').pathname.split('/');
    const filename = parts.join('/');
    if (pipelines.includes(pipeline) && filename === 'fixtures/redirect-local.json') {
        response.writeHead(302, { Location: 'legacy-scene.json' }).end();
        return;
    }
    if (pipelines.includes(pipeline) && filename === 'fixtures/redirect-alternate.json') {
        response.writeHead(302, { Location: `${alternateSceneOrigin}/scene.json` }).end();
        return;
    }

    if (pipeline.endsWith('-export')) {
        const files = exportedFiles.get(pipeline);
        const content = files && Object.hasOwn(files, filename) ? files[filename] : null;
        if (typeof content !== 'string') {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, { 'Content-Type': contentTypes[extname(filename)] ?? 'application/octet-stream' });
        response.end(content);
        return;
    }
    const fixture = filename.startsWith('fixtures/');
    const root = fixture ? fixtures : editor;
    const path = resolve(root, fixture ? filename.slice('fixtures/'.length) : filename);
    if (!pipelines.includes(pipeline) || !path.startsWith(resolve(root) + sep)) {
        response.writeHead(404).end();
        return;
    }
    try {
        const content = pipeline === 'classic' && filename === legacyScript ? classic : await readFile(path);
        response.writeHead(200, { 'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream' });
        response.end(content);
    } catch {
        response.writeHead(404).end();
    }
});
await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'wgl-litegraph-'));
const chrome = spawn(chromium, [
    '--headless', '--disable-dev-shm-usage', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--remote-debugging-pipe', '--no-first-run', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });

const [commands, messages] = chrome.stdio.slice(3);
const pending = new Map();
const pageErrors = new Map();
let nextId = 0;
let buffer = '';
let stderr = '';
chrome.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
messages.setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\0'); end !== -1; end = buffer.indexOf('\0')) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (message.id) {
            pending.get(message.id)?.(message);
        } else if (message.method === 'Runtime.exceptionThrown') {
            const error = message.params.exceptionDetails;
            pageErrors.get(message.sessionId)?.push(error.exception?.description ?? error.text);
        }
    }
});

let failPending;
const closed = new Promise((resolve) => { failPending = resolve; });
chrome.on('error', (error) => failPending(error));
chrome.on('exit', (code) => failPending(new Error(`Chromium exited (${code})\n${stderr}`)));
commands.on('error', failPending);

async function call(method, params = {}, sessionId) {
    const id = ++nextId;
    const reply = new Promise((resolve) => pending.set(id, resolve));
    commands.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    const timeout = new AbortController();
    try {
        const result = await Promise.race([
            reply,
            closed,
            delay(15000, new Error(`Chromium did not respond to ${method}\n${stderr}`), { signal: timeout.signal }),
        ]);
        if (result instanceof Error) throw result;
        if (result.error) throw new Error(`${method}: ${result.error.message}`);
        return result.result;
    } finally {
        timeout.abort();
        pending.delete(id);
    }
}

async function withPage(url, verify) {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const errors = [];
    pageErrors.set(sessionId, errors);
    const cdp = (method, params) => call(method, params, sessionId);
    const evaluate = async (expression) => {
        const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    };
    const waitFor = async (condition) => {
        const deadline = Date.now() + 12_000;
        while (Date.now() < deadline) {
            if (await evaluate(condition)) return;
            if (errors.length) throw new Error(errors.join('\n'));
            await delay(80);
        }
        throw new Error(`Timed out waiting for ${condition}`);
    };
    try {
        await cdp('Runtime.enable');
        await cdp('Page.navigate', { url });
        await verify({ evaluate, waitFor, cdp });
        assert.deepEqual(errors, [], url);
    } finally {
        pageErrors.delete(sessionId);
        await call('Target.closeTarget', { targetId });
    }
}

async function checkCameraDrag(evaluate, cdp) {
    const pointer = await evaluate(`(() => {
        document.querySelector('#intro_dialog button')?.click();
        const rect = gl.canvas.getBoundingClientRect();
        const camera = RenderModule.getLayoutCameras()[0];
        camera.lookAt([0, 5, 12], [0, 0, 0], LS.TOP);
        window.dragTestCamera = { front: Array.from(camera.getFront()), eye: Array.from(camera.getEye()) };
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...pointer, button: 'right', buttons: 2, clickCount: 1 });
    const moved = { x: pointer.x + 15, y: pointer.y };
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...moved, buttons: 2 });
    assert.deepEqual(await evaluate(`(() => {
        const camera = RenderModule.getLayoutCameras()[0];
        const turn = Math.acos(Math.clamp(vec3.dot(window.dragTestCamera.front, camera.getFront()), -1, 1)) * 180 / Math.PI;
        return { moved: turn > 0.5 && turn < 4, locked: !!document.pointerLockElement };
    })()`), { moved: true, locked: false });
    let endpoint = moved;
    for (let step = 1; step <= 5; step++) {
        endpoint = { x: moved.x + step * 18, y: moved.y + step * 10 };
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...endpoint, buttons: 2 });
    }
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...endpoint, button: 'right', buttons: 0, clickCount: 1 });
    const orbit = await evaluate(`(() => {
        const camera = RenderModule.getLayoutCameras()[0];
        const eye = camera.getEye();
        const pivot = camera.getCenter();
        return {
            pivot: vec3.length(pivot),
            radius: vec3.distance(eye, pivot),
            travel: vec3.distance(eye, window.dragTestCamera.eye)
        };
    })()`);
    assert.ok(orbit.pivot < 0.001 && Math.abs(orbit.radius - 13) < 0.001 && orbit.travel > 2,
        `Right drag should orbit the focus at a fixed distance: ${JSON.stringify(orbit)}`);

    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: endpoint.x - 53, y: endpoint.y - 24, buttons: 0 });
    assert.equal(await evaluate('vec3.length(RenderModule.getLayoutCameras()[0].getCenter()) < 0.001'), true,
        'An unpressed move must keep the focus after releasing right drag');

    assert.equal(await evaluate(`(() => {
        const camera = new LS.Camera({ eye: [0, 0, 5], center: [0, 0, 0] });
        cameraTool.orbitCamera(0, -Math.PI, camera);
        const high = camera.getEye()[1];
        cameraTool.orbitCamera(0, Math.PI, camera);
        const low = camera.getEye()[1];
        return high > 4.99 && high < 5 && low < -4.99 && low > -5 &&
            vec3.length(camera.getCenter()) < 0.001 && Math.abs(vec3.length(camera.getEye()) - 5) < 0.001;
    })()`), true, 'Orbit should stay clear of the poles and keep its focus and distance');

    assert.equal(await evaluate(`(() => {
        const camera = new LS.Camera({ eye: [0, 0, 0], center: [0, 0, -1] });
        cameraTool.rotateCamera(0, 720, camera);
        const high = camera.getFront()[1];
        cameraTool.rotateCamera(0, -720, camera);
        const low = camera.getFront()[1];
        return high > 0.99 && high < 1 && low < -0.99 && low > -1;
    })()`), true, 'Vertical dragging must stay clear of both camera poles');
}

async function checkVisiblePlayerScene(evaluate) {
    const colors = await evaluate(`(() => {
        player._ondraw(true);
        const cube = new Uint8Array(4);
        const background = new Uint8Array(4);
        gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, cube);
        gl.readPixels(5, 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, background);
        return { cube: Array.from(cube), background: Array.from(background) };
    })()`);
    assert.ok(colors.cube[2] > colors.background[2] + 20, `Expected visible cube pixels: ${JSON.stringify(colors)}`);
}


try {
    for (const pipeline of pipelines) {
        const base = `${origin}/${pipeline}`;
        const checkRuntime = async (evaluate) => {
            assert.equal(await evaluate('typeof LiteGraph.setupPlatform === "function"'), pipeline === 'classic');
        };
        await withPage(`${base}/index.html`, async ({ evaluate, waitFor, cdp }) => {
            await waitFor('window.CORE?._modules_initialized && !!window.ShadersModule?.graphcanvas');
            await checkRuntime(evaluate);
            assert.equal(await evaluate('CORE.isFileServerEnabled()'), false);
            await checkCameraDrag(evaluate, cdp);
            assert.equal(await evaluate(`(${prepareEditor})()`), true);
            for (const key of [{ key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 }, { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }]) {
                for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, ...key });
            }
            assert.deepEqual(await evaluate('verifyGraphKeyboard()'),
                { sceneUpdate: 42, externalGraph: 42, editedGraph: 57, reopenedGraph: 57, fxPixel: [255, 255, 255, 255] });
            await waitFor('typeof JSZip === "function"');
            assert.deepEqual(await evaluate(`(async () => {
                const path = 'assets/zip-smoke.obj';
                const zip = new JSZip();
                zip.file(path, 'v 0 0 0\\nv 1 0 0\\nv 0 1 0\\nf 1 2 3\\n');
                const file = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
                const imported = await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => reject(new Error('ZIP import did not finish')), 3000);
                    ImporterModule.importZIP(file, (name, resource) => {
                        clearTimeout(timeout);
                        resolve({ name, vertices: Array.from(resource.vertexBuffers.vertices.data) });
                    });
                });
                return imported;
            })()`), { name: 'assets/zip-smoke.obj', vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0] });
            const files = await evaluate(`(async () => {
                const download = LiteGUI.downloadFile;
                try {
                    const blob = await new Promise((resolve) => {
                        LiteGUI.downloadFile = (_, data) => resolve(data);
                        ExportModule.exportToZIP([], true, {});
                    });
                    const zip = await JSZip.loadAsync(blob);
                    const entries = Object.values(zip.files).filter((file) => !file.dir);
                    return Object.fromEntries(await Promise.all(entries.map(async (file) => [file.name, await file.async('string')])));
                } finally {
                    LiteGUI.downloadFile = download;
                }
            })()`);
            const expected = pipeline === 'classic' ? classic : await readFile(join(editor, legacyScript));
            assert.equal(files[legacyScript] === expected.toString(), true, 'Export chose a different LiteGraph build');
            exportedFiles.set(`${pipeline}-export`, files);
        });
        console.log(`${pipeline}: editor graph, camera orbit, inspector, ZIP import, shared WebGL canvas and FX passed`);
        await withPage(`${base}/player.html?url=fixtures/legacy-scene.json&autoplay=1`, async ({ evaluate, waitFor }) => {
            await waitFor(sceneRan);
            await checkRuntime(evaluate);
            await checkVisiblePlayerScene(evaluate);
        });
        await withPage(`${base}/player.html?url=fixtures/redirect-local.json&autoplay=1`, async ({ waitFor }) => {
            await waitFor(sceneRan);
        });
        await withPage(`${base}/player.html?url=fixtures/redirect-alternate.json&autoplay=1`, async ({ evaluate, waitFor }) => {
            await waitFor('document.body.textContent.includes("redirected outside the trusted scene origins")');
            assert.equal(await evaluate('player.scene.root.name !== "redirect fixture"'), true);
        });
        await withPage(`${base}/mobile.html`, async ({ evaluate, waitFor }) => {
            await waitFor('document.querySelector("#scene_selector .info")?.textContent === "File server is disabled."');
            await checkRuntime(evaluate);
            await evaluate('player.autoplay = true; player.loadScene("fixtures/legacy-scene.json");');
            await waitFor(sceneRan);
        });
        await withPage(`${base}-export/index.html`, async ({ evaluate, waitFor }) => {
            await waitFor(sceneRan.replace('=== 42', '=== 57'));
            await checkRuntime(evaluate);
            await checkVisiblePlayerScene(evaluate);
        });
        console.log(`${pipeline}: desktop, scene redirects, offline mobile and exported ZIP passed`);
    }
} finally {
    chrome.kill();
    await closed;
    server.close();
    alternateSceneServer.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
