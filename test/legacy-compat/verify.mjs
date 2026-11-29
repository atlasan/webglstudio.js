import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { prepareEditor } from './editor-check.mjs';
import { checkLegacyEvents, checkLegacyLighting, checkMaterialGraph, checkPlanarReflection, checkShaderFX, checkSkyboxShader, checkStandaloneShader, checkStockShaderFX, sampleCoverage, sampleMaterialSurface, sampleViewportCenter } from './material-check.mjs';
import { checkGraphShadow, sampleAnimatedShadow, summarizeShadow } from './shadow-check.mjs';
import { checkDepthEffects, checkTextureOperation } from './texture-check.mjs';

const legacyShaderCases = {
    'shader-distance-fog': ['legacy-distance-fog', 'fog'],
    'shader-point-particles': ['legacy-point-particles', 'points'],
    'shader-irradiance': ['legacy-probe-light', 'probe'],
    'shader-shadow-variants': ['legacy-shadow-variants', 'shadows'],
    'shader-picking-marker': ['legacy-picking-marker', 'picking'],
    'shader-stock-flat': ['stock-flat', 'stock-flat'],
    'shader-stock-textured': ['stock-textured', 'stock-textured'],
    'shader-stock-fake-light': ['stock-fake-light', 'stock-fake-light'],
};
const suites = { code: checkCode, shader: checkShader, 'shader-code': checkShaderCode, 'shader-fx': checkShaderCodeFX, 'shader-stock-fx': checkStockFX, 'shader-skybox': checkSkybox, 'shader-lighting': checkLighting, 'shader-planar': checkPlanar, 'shader-planar-graph': checkPlanarGraph, texture: checkTexture, 'texture-depth-effects': checkDepthEffectSuite, integration: checkIntegration, material: checkPortableMaterial,
    ...Object.fromEntries(Object.entries(legacyShaderCases).map(([suite, [name, kind]]) =>
        [suite, ({base}) => checkLegacyEventSuite(base, name, kind)])) };
const depthEffectNames = ['tilt-shift-signals', 'depth-edge-upscale'];
const textureFixtures = {
    rawCode: 'raw-shader-texture.frag',
    lutCode: 'invert-red-lut.frag',
    outlineGraph: 'green-screen-outline.GRAPH.json',
    exposureGraph: 'automatic-exposure.GRAPH.json',
    downsampleGraph: 'downsample-ramp.GRAPH.json',
    uploadGraph: 'texture-upload.GRAPH.json',
    curveGraph: 'texture-curves.GRAPH.json',
    effectsGraph: 'lens-and-paint.GRAPH.json',
    inkGraph: 'ink-filter.GRAPH.json',
    noiseGraph: 'seeded-noise.GRAPH.json',
    cubeGraph: 'cubemap-compass.GRAPH.json',
    depthGraph: 'depth-focus.GRAPH.json',
    glowGraph: 'emissive-glow.GRAPH.json',
    encodeGraph: 'texture-encode.GRAPH.json',
    bannerGraph: 'studio-banner.GRAPH.json',
    retroGraph: 'retro-lens.GRAPH.json',
    filmGraph: 'film-lab.GRAPH.json',
    apertureGraph: 'night-aperture.GRAPH.json',
    canvasGraph: 'signal-canvas.GRAPH.json',
    signGraph: 'service-sign.GRAPH.json',
    signCode: 'signboard.js',
    viewportGraph: 'signal-overlay.GRAPH.json',
    cameraGraph: 'camera-feed.GRAPH.json',
    webcamDriver: 'camera-test-driver.js',
    histogramGraph: 'exposure-histogram.GRAPH.json',
    motionGraph: 'camera-tracking.GRAPH.json',
    reprojectionGraph: 'depth-parallax.GRAPH.json',
    occlusionGraph: 'recessed-panel.GRAPH.json',
    volumetricGraph: 'hangar-light.GRAPH.json',
    fxStackGraph: 'film-grade-stack.GRAPH.json',
    minMaxGraph: 'calibration-swatches.GRAPH.json',
};
const materialExamples = [
    { name: 'legacy-material.GRAPH.json', label: 'Authored material graph' },
    { key: 'uvHeatTint', name: 'uv-heat-tint.GRAPH.json', label: 'UV heat tint', gradient: true },
    { key: 'paintedTiles', name: 'painted-tiles.GRAPH.json', label: 'Painted tiles', texture: 'fixtures/painted-tiles.png' },
    { key: 'ridgedCeramic', name: 'ridged-ceramic.GRAPH.json', label: 'Ridged ceramic', texture: 'fixtures/ceramic-ridges-normal.png', lit: true },
    { key: 'copperFinish', name: 'copper-finish.GRAPH.json', label: 'Copper Finish', pbr: true },
    { key: 'proceduralGlaze', name: 'procedural-glaze.GRAPH.json', label: 'Procedural Glaze', procedural: true },
    { key: 'geometryTint', name: 'geometry-tint.GRAPH.json', label: 'Geometry Tint', attributes: true },
    { key: 'screenPrintedEnamel', name: 'screen-printed-enamel.GRAPH.json', label: 'Screen-Printed Enamel', utilities: true },
];
const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        runtime: { type: 'string' }, classic: { type: 'string' }, chromium: { type: 'string' },
        suite: { type: 'string', multiple: true }, report: { type: 'string' },
        'tuned-painted-tiles': { type: 'string' },
        'planar-graph': { type: 'string' },
        'material-case': { type: 'string' },
        help: { type: 'boolean' }, list: { type: 'boolean' },
    },
});
if (values.help || values.list) {
    console.log(`Usage: node test/legacy-compat/verify.mjs [--runtime bundled|classic|all] [--suite ${Object.keys(suites).join('|')}] [--classic path] [--chromium path] [--report file]
Default: the bundled baseline suites. Providing a classic build selects both runtimes unless --runtime is set.
Repeat --suite to select several suites. --report saves per-runtime results and fixture and artifact hashes.
Pass --tuned-painted-tiles FILE to include nunuStudio’s tuned Painted Tiles export in the shader suite.
Pass --planar-graph FILE to verify a nunuStudio Planar Reflection export with --suite shader-planar-graph.
Pass --material-case FILE to verify an exported graph using a JSON manifest (see README.md).
Legacy invocation: node test/legacy-compat/verify.mjs <litegraph.classic.js> [chromium executable]`);
    process.exit(0);
}
const [classicPath = values.classic, chromium = values.chromium ?? process.env.WGL_CHROMIUM ?? 'chromium'] = positionals;
const runtime = values.runtime ?? (classicPath ? 'all' : 'bundled');
assert.ok(['bundled', 'classic', 'all'].includes(runtime), `Unknown runtime: ${runtime}`);
assert.ok(positionals.length <= 2, 'Expected at most two positional arguments');
assert.ok(runtime === 'bundled' || classicPath, 'Provide the classic build with --classic');
const selected = [...new Set(values.suite ?? (values['material-case'] ? ['material'] : ['code', 'shader', 'texture', 'integration']))];
for (const suite of selected) assert.ok(Object.hasOwn(suites, suite), `Unknown suite: ${suite}`);
assert.equal(selected.includes('material'), Boolean(values['material-case']),
    'Pass --material-case FILE and include material when explicitly selecting suites');
const pipelines = runtime === 'all' ? ['bundled', 'classic'] : [runtime];

const legacyScript = 'js/extra/litegraph.js';
const editor = fileURLToPath(new URL('../../editor/', import.meta.url));
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const classic = pipelines.includes('classic') ? await readFile(classicPath) : null;
const bundled = await readFile(join(editor, legacyScript));
const artifacts = { bundled, classic };
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exportedFiles = new Map();
let fileServerRequests = 0;
const tunedTiles = {
    name: 'painted-tiles-tuned.GRAPH.json', label: 'Painted tiles',
    texture: 'fixtures/painted-tiles.png', tuned: true,
};
const tunedTilesBytes = values['tuned-painted-tiles'] ? await readFile(values['tuned-painted-tiles']) : null;
const planarGraphBytes = values['planar-graph'] ? await readFile(values['planar-graph']) : null;
const portableCase = values['material-case'] ? await loadPortableCase(values['material-case']) : null;
const sceneRan = `window.player?.scene?.findNodeComponents(LS.Components.GraphComponent)[0]?.graph
    ?.findNodesByType('basic/watch')[0]?.getInputData(0) === 42`;
const contentTypes = {
    '.js': 'text/javascript', '.json': 'application/json', '.html': 'text/html',
    '.css': 'text/css', '.xml': 'application/xml', '.glsl': 'text/plain', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
};
const server = createServer(async (request, response) => {
    const [, pipeline, ...parts] = new URL(request.url, 'http://localhost').pathname.split('/');
    const filename = parts.join('/');
    if (pipeline.endsWith('-export')) {
        const files = exportedFiles.get(pipeline);
        const content = files && Object.hasOwn(files, filename) ? files[filename] : null;
        if (content === null) {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, { 'Content-Type': contentTypes[extname(filename)] ?? 'application/octet-stream' });
        response.end(typeof content === 'string' ? content : Buffer.from(content.base64, 'base64'));
        return;
    }
    // Keep the static fixtures isolated from any backend installed in the checkout.
    if (filename.startsWith('fileserver/')) {
        fileServerRequests++;
        response.writeHead(404).end();
        return;
    }
    const fixture = filename.startsWith('fixtures/');
    const caseSuffix = '-material-case';
    const isPortable = portableCase && pipeline.endsWith(caseSuffix);
    const runtimeName = isPortable ? pipeline.slice(0, -caseSuffix.length) : pipeline;
    const root = fixture ? fixtures : editor;
    const path = resolve(root, fixture ? filename.slice('fixtures/'.length) : filename);
    if (!pipelines.includes(runtimeName) || !path.startsWith(resolve(root) + sep)) {
        response.writeHead(404).end();
        return;
    }
    try {
        let content;
        if (isPortable && portableCase.files.has(filename)) content = portableCase.files.get(filename);
        else if (filename === legacyScript) content = artifacts[runtimeName];
        else if (tunedTilesBytes && filename === 'fixtures/' + tunedTiles.name) content = tunedTilesBytes;
        else if (planarGraphBytes && filename === 'fixtures/planar-reflection.GRAPH.json') content = planarGraphBytes;
        else content = await readFile(path);
        response.writeHead(200, { 'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream' });
        response.end(content);
    } catch {
        response.writeHead(404).end();
    }
});

async function loadPortableCase(manifestPath) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    assert.ok(manifest && typeof manifest === 'object' && !Array.isArray(manifest), 'The material case must be a JSON object');
    const directory = dirname(resolve(manifestPath));
    const {graph, textures = {}, view, transform, instances, viewport, viewportChecks = [],
        sample, frames = [], initial, edited, edit, edits} = manifest;
    assert.ok(typeof graph === 'string' && graph.length > 0, 'Provide the path of a graph export');
    assert.ok(textures && typeof textures === 'object' && !Array.isArray(textures), 'textures must map graph resource names to files');
    const isPixel = (pixel) => Array.isArray(pixel) && pixel.length === 4 &&
        pixel.every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255);
    const isPair = (samples) => Array.isArray(samples) && samples.length === 2 && samples.every(isPixel);
    const isTimed = (frame) => frame && Number.isFinite(frame.time) && frame.time >= 0 &&
        Number.isFinite(frame.random) && frame.random >= 0 && frame.random < 1;
    const isCoverageFrame = (frame) => isTimed(frame) &&
        Number.isInteger(frame.covered) && frame.covered >= 0 && frame.covered <= 64 &&
        Array.isArray(frame.match) && frame.match.length === 2 && isPixel([0, ...frame.match, 255]);
    const isShadowFrame = (frame) => isTimed(frame) && Array.isArray(frame.shadow) && frame.shadow.length === 4 &&
        (frame.sceneTime === undefined || (Number.isFinite(frame.sceneTime) && frame.sceneTime > 0)) &&
        frame.shadow.every(value => typeof value === 'boolean') && frame.shadow.includes(false) &&
        Array.isArray(frame.color) && frame.color.length === 4 &&
        frame.color.every(value => Number.isInteger(value) && value >= -255 && value <= 255);
    const coverage = sample === 'coverage';
    const shadow = sample === 'shadow';
    const isFrame = coverage ? isCoverageFrame : isShadowFrame;
    assert.ok(sample === undefined || coverage || shadow, 'sample must be coverage or shadow when provided');
    assert.ok(Array.isArray(frames) && (frames.length === 0 || ((coverage || shadow) && frames.every(isFrame))),
        'frames must contain valid samples of the requested type');
    assert.ok(view === undefined || view === 'front', 'view must be front when provided');
    const isViewport = (rect) => Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite) &&
        rect[0] >= 0 && rect[1] >= 0 && rect[2] > 0 && rect[3] > 0 && rect[0] + rect[2] <= 1 && rect[1] + rect[3] <= 1;
    assert.ok(viewport === undefined || (!sample && isPixel(initial) && isViewport(viewport)),
        'viewport must be a normalized rectangle for a single surface pixel');
    assert.ok(Array.isArray(viewportChecks) && (viewportChecks.length === 0 ||
        (viewport && viewportChecks.every(check => isViewport(check?.rect) && isPixel(check?.pixel)))),
        'viewportChecks require a primary viewport and a rectangle and pixel for each check');
    const isVec3 = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
    const isTransform = (data) => isVec3(data?.position) && isVec3(data?.scale) && data.scale.every(value => value !== 0);
    assert.ok(transform === undefined || (!shadow && isTransform(transform)),
        'transform must provide position and nonzero scale vectors for a surface case');
    assert.ok(instances === undefined || (!sample && view === 'front' && Array.isArray(instances) && instances.length >= 2 &&
        instances.every(instance => isTransform(instance) && isPixel(instance.pixel))),
        'instances must provide at least two transforms and RGBA pixels for a front surface case');
    assert.ok(coverage || shadow ? isFrame(initial) : isPixel(initial) || isPair(initial),
        'initial must match the requested sample format');
    const isSample = coverage || shadow ? isFrame : isPair(initial) ? isPair : isPixel;
    assert.ok(edits === undefined || (edit === undefined && edited === undefined), 'Use either edit and edited or an edits list');
    const steps = edits === undefined ? [{...edit, pixels: edited}] : edits;
    assert.ok(Array.isArray(steps) && steps.length > 0, 'edits must contain at least one step');
    for (const step of steps) {
        const uniformEdit = typeof step?.uniform === 'string' && step.uniform.length > 0;
        const nodeId = step?.node;
        const nodeEdit = (Number.isInteger(nodeId) || (typeof nodeId === 'string' && nodeId.length > 0)) &&
            typeof step.property === 'string' && step.property.length > 0;
        assert.ok(uniformEdit !== nodeEdit && Object.hasOwn(step, 'value'), 'Provide one uniform or node property edit with a value');
        assert.ok(isSample(step.pixels), 'Each edited sample must use the same format as initial');
    }
    const bytes = await readFile(resolve(directory, graph));
    const parsed = JSON.parse(bytes);
    assert.ok(parsed.object_class === 'GraphCode' && parsed.type === 2, 'graph must be a material GraphCode export');
    const name = 'portable-material.GRAPH.json';
    const files = new Map([[`fixtures/${name}`, bytes]]);
    for (const [resource, source] of Object.entries(textures)) {
        assert.match(resource, /^(?:[\w-]+\/)*[\w.-]+\.(?:png|jpe?g|gif|webp)$/i, `Invalid texture resource path ${resource}`);
        assert.ok(typeof source === 'string' && source.length > 0, `Provide a source file for ${resource}`);
        files.set(resource, await readFile(resolve(directory, source)));
    }
    return {files, example: {name, label: parsed.extra?.label, portable: {
        view, transform, instances, viewport, viewportChecks, sample, frames, initial, edited: steps.at(-1).pixels, edit,
        edits: steps, textures: Object.keys(textures)
    }}};
}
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
        const result = await verify({ evaluate, waitFor, cdp });
        assert.deepEqual(errors, [], url);
        return result;
    } finally {
        pageErrors.delete(sessionId);
        await call('Target.closeTarget', { targetId });
    }
}

async function readPlayerColors(evaluate) {
    return evaluate(`(() => {
        player._ondraw(true);
        const cube = new Uint8Array(4);
        const background = new Uint8Array(4);
        gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, cube);
        gl.readPixels(5, 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, background);
        return { cube: Array.from(cube), background: Array.from(background) };
    })()`);
}

async function exportPlayer(evaluate, resources = '[]') {
    return evaluate(`(async () => {
        const download = LiteGUI.downloadFile;
        try {
            const blob = await new Promise((resolve) => {
                LiteGUI.downloadFile = (_, data) => resolve(data);
                ExportModule.exportToZIP(${resources}, true, {});
            });
            const zip = await JSZip.loadAsync(blob);
            const entries = Object.values(zip.files).filter((file) => !file.dir);
            return Object.fromEntries(await Promise.all(entries.map(async (file) => {
                const content = /\.(?:js|html|json|css|xml|txt)$/i.test(file.name) ? await file.async('string') :
                    { base64: await file.async('base64') };
                return [file.name, content];
            })));
        } finally {
            LiteGUI.downloadFile = download;
        }
    })()`);
}

async function withEditor(base, verify) {
    return withPage(`${base}/index.html`, async (page) => {
        await page.waitFor('window.CORE?._modules_initialized && !!window.ShadersModule?.graphcanvas');
        return verify(page);
    });
}

async function checkRuntime(evaluate) {
    assert.equal(await evaluate('!!window.LiteGraph && LGraph === LiteGraph.LGraph && LGraphCanvas === LiteGraph.LGraphCanvas'), true,
        'WebGLStudio must use the selected LiteGraph constructors');
}

async function checkCode({ base }) {
    return withEditor(base, async ({ evaluate, cdp }) => {
        await checkRuntime(evaluate);
        assert.equal(await evaluate(`(${prepareEditor})()`), true);
        for (const key of [{ key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 }, { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }]) {
            for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, ...key });
        }
        return evaluate('verifyGraphKeyboard()');
    });
}

async function checkShader(target) {
    const [legacy, ...additionalExamples] = materialExamples;
    const pixels = await checkShaderExample(target, legacy);
    for (const example of additionalExamples) {
        pixels[example.key] = await checkShaderExample(target, example);
    }
    if (tunedTilesBytes) {
        pixels.tunedPaintedTiles = await checkShaderExample(target, tunedTiles);
        assert.deepEqual(pixels.tunedPaintedTiles.initial, pixels.paintedTiles.edited);
        assert.deepEqual(pixels.tunedPaintedTiles.reopened, pixels.paintedTiles.edited);
    }
    pixels.perforatedScreen = await withEditor(target.base, ({ evaluate }) => evaluate(`(${checkGraphShadow})()`));
    for (const shadow of Object.values(pixels.perforatedScreen)) {
        assert.deepEqual(shadow.first, shadow.initial, 'The first frame must bind the newly generated shadow map');
        assert.ok(shadow.initial[1] > shadow.initial[2] + 20, JSON.stringify(shadow));
        assert.equal(shadow.initialUniform, 0.5);
        assert.ok(shadow.edited[2] > shadow.edited[3] + 20, JSON.stringify(shadow));
        assert.deepEqual(shadow.reopened, shadow.edited);
        assert.equal(shadow.materialOverride, 0.75);
        assert.equal(shadow.graphDefault, 0.5);
    }
    pixels.animatedScreen = await withEditor(target.base, ({ evaluate }) =>
        evaluate(`(${checkGraphShadow})(true, ${sampleAnimatedShadow})`));
    const animation = pixels.animatedScreen;
    for (const stage of [animation.first, animation.randomLow]) {
        assert.ok(stage.shadow[1] - stage.shadow[2] > 20, JSON.stringify(stage));
        assert.deepEqual(stage.color.map(value => value > 30), [false, false, true, true]);
    }
    for (const stage of [animation.timeChanged, animation.randomHigh, animation.edited, animation.reopened]) {
        assert.ok(stage.shadow[2] - stage.shadow[3] > 20, JSON.stringify(stage));
        assert.deepEqual(stage.color.map(value => value > 30), [false, false, false, true]);
    }
    assert.deepEqual(animation.reopened, animation.edited);
    assert.equal(animation.materialOverride, 0.75);
    assert.equal(animation.graphDefault, 0.5);
    pixels.canvasWeave = await checkShaderCode(target);
    pixels.duotoneFX = await checkShaderCodeFX(target);
    pixels.skybox = await checkSkybox(target);
    pixels.legacyLighting = await checkLighting(target);
    pixels.planarFoil = await checkPlanar(target);
    pixels.planarGraph = await checkPlanarGraph(target);
    return pixels;
}

async function checkPlanar({ base }) {
    return withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        const pixels = await evaluate(`(${checkPlanarReflection})()`);
        assert.deepEqual(pixels, {environment: [0, 0, 0, 255], initial: [32, 191, 128, 255], moved: [0, 0, 0, 255],
            edited: [48, 111, 72, 255], reopened: [48, 111, 72, 255]}, JSON.stringify(pixels));
        return pixels;
    });
}

async function checkPlanarGraph({ base }) {
    return withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        const pixels = await evaluate(`(${checkPlanarReflection})(true)`);
        const fallback = [64, 32, 16, 255];
        assert.deepEqual(pixels, {environment: fallback, initial: [32, 191, 128, 255],
            moved: [0, 0, 0, 255], edited: fallback, reopened: fallback}, JSON.stringify(pixels));
        return pixels;
    });
}

async function checkLegacyEventSuite(base, name, kind) {
    return withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        const samples = await evaluate(`(${checkLegacyEvents})(${JSON.stringify(name)}, ${JSON.stringify(kind)})`);
        const {initial, edited, reopened} = samples;
        assert.ok(edited.pixels[0][0] < initial.pixels[0][0] - (kind.startsWith("stock-") ? 8 : 20), JSON.stringify(samples));
        if (kind === 'points') {
            assert.deepEqual(initial.pixels[1], initial.pixels[0]);
            assert.deepEqual(initial.pixels[2], [0, 0, 0, 255]);
        }
        if (kind === 'fog') {
            assert.ok(initial.pixels[0][1] > 110, JSON.stringify(samples));
            assert.ok(initial.curves[0][1] > initial.pixels[0][1], JSON.stringify(samples));
            assert.ok(initial.curves[1][1] < initial.pixels[0][1], JSON.stringify(samples));
        }
        if (kind === 'probe') assert.ok(initial.pixels[0][1] > initial.pixels[0][0], JSON.stringify(samples));
        if (kind === 'shadows') {
            assert.equal(initial.pixels[0][0], 128, JSON.stringify(samples));
            assert.ok(initial.softEdge && edited.softEdge, JSON.stringify(samples));
        }
        if (kind === 'picking') {
            assert.deepEqual(initial.picked, [false, false, true, true], JSON.stringify(samples));
            assert.deepEqual(edited.picked, [false, true, true, true], JSON.stringify(samples));
        }
        assert.deepEqual(reopened, edited);
        return samples;
    });
}

async function checkLighting({ base }) {
    return withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        const pixels = await evaluate(`(${checkLegacyLighting})()`);
        assert.ok(pixels.initial[0] > 40 && pixels.edited[0] < pixels.initial[0] - 15, JSON.stringify(pixels));
        assert.deepEqual(pixels.reopened, pixels.edited, JSON.stringify(pixels));
        assert.deepEqual(pixels.shadow.blocked, [12, 24, 24, 255], JSON.stringify(pixels));
        assert.deepEqual(pixels.shadow.moved, pixels.edited, JSON.stringify(pixels));
        assert.deepEqual(pixels.shadow.reopened, pixels.shadow.moved, JSON.stringify(pixels));
        assert.deepEqual(pixels.stencil, {initial: pixels.shadow.blocked, shifted: pixels.edited,
            cut: pixels.edited, reopened: pixels.edited, restored: pixels.shadow.blocked}, JSON.stringify(pixels));
        assert.deepEqual(pixels.directShadow, {initial: [32, 32, 32, 255], disabled: [191, 191, 191, 255],
            edited: [64, 64, 64, 255], offset: [191, 191, 191, 255], reopened: [64, 64, 64, 255]}, JSON.stringify(pixels));
        return pixels;
    });
}

async function checkSkybox({ base }) {
    return withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        const pixels = await evaluate(`(${checkSkyboxShader})()`);
        assert.deepEqual(pixels.initial, [64, 64, 64, 255]);
        assert.deepEqual(pixels.edited, [112, 64, 64, 255]);
        assert.deepEqual(pixels.reopened, pixels.edited);
        return pixels;
    });
}

async function checkStockFX({ base }) {
    return withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        const samples = await evaluate(`(${checkStockShaderFX})()`);
        assert.deepEqual(samples.initial, Array(2).fill([64, 128, 191, 255]));
        assert.deepEqual(samples.edited, Array(2).fill([191, 128, 64, 255]));
        assert.deepEqual(samples.reopened, samples.edited);
        return samples;
    });
}

async function checkShaderCodeFX({ base }) {
    return withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        const pixels = await evaluate(`(${checkShaderFX})()`);
        assert.notDeepEqual(pixels.edited, pixels.initial);
        assert.deepEqual(pixels.reopened, pixels.edited);
        assert.deepEqual(pixels.surface.initial, [204, 51, 102, 255]);
        assert.deepEqual(pixels.surface.edited, [64, 51, 102, 255]);
        assert.deepEqual(pixels.surface.reopened, pixels.surface.edited);
        return pixels;
    });
}

async function checkShaderCode({ base, pipeline }) {
    const name = 'canvas-weave.glsl';
    const texture = 'fixtures/painted-tiles.png';
    const deployment = `${pipeline}-shader-code-export`;
    let pixels;
    await withEditor(base, async ({ evaluate, waitFor }) => {
        await checkRuntime(evaluate);
        const templates = await evaluate(`["flat", "textured", "fake_light"].map((name) => {
            const resource = new LS.ShaderCode();
            resource.code = LS.ShaderCode.examples[name];
            return [name, resource.getShader("color") instanceof GL.Shader];
        })`);
        assert.deepEqual(templates, [['flat', true], ['textured', true], ['fake_light', true]]);
        pixels = await evaluate(`(${checkStandaloneShader})(${sampleMaterialSurface})`);
        assert.deepEqual(pixels.initial.map(([red, , , alpha]) => [red, alpha]), [[56, 255], [56, 255]]);
        assert.notDeepEqual(pixels.initial[0].slice(1, 3), pixels.initial[1].slice(1, 3));
        assert.deepEqual(pixels.edited, pixels.initial.map(([, ...channels]) => [189, ...channels]));
        assert.deepEqual(pixels.reopened, pixels.edited);
        await waitFor('typeof JSZip === "function"');
        const files = await exportPlayer(evaluate, 'LS.GlobalScene.getResources([], true, true, true)');
        assert.equal(files[`fixtures/${name}`]?.base64, (await readFile(join(fixtures, name))).toString('base64'));
        assert.equal(files[texture]?.base64, (await readFile(join(fixtures, 'painted-tiles.png'))).toString('base64'));
        exportedFiles.set(deployment, files);
    });
    await withPage(`${origin}/${deployment}/index.html`, async ({ evaluate, waitFor }) => {
        await waitFor(sceneRan);
        await checkRuntime(evaluate);
        await waitFor(`Boolean(player.scene.getNode('Legacy graph fixture')?.material?.getShaderCode() && LS.RM.textures[${JSON.stringify(texture)}])`);
        pixels.exported = await evaluate(`(() => {player._ondraw(true); return (${sampleMaterialSurface})();})()`);
        assert.deepEqual(pixels.exported, pixels.reopened);
    });
    return pixels;
}

async function checkPortableMaterial(target) {
    return checkShaderExample({...target, base: target.base + '-material-case'}, portableCase.example);
}

async function checkShaderExample({ base, pipeline, artifact }, example) {
    const { name, gradient, texture, utilities, portable } = example;
    const shadow = portable?.sample === 'shadow';
    const textures = portable ? portable.textures : texture ? [texture] : [];
    const deployment = `${pipeline}-${name}-export`;
    let pixels;
    await withEditor(base, async ({ evaluate, waitFor }) => {
        await checkRuntime(evaluate);
        pixels = await evaluate(shadow
            ? `(${checkGraphShadow})(true, ${sampleAnimatedShadow}, ${JSON.stringify(example)}, ${summarizeShadow})`
            : `(${checkMaterialGraph})(${JSON.stringify(example)}, ${sampleCoverage}, ${sampleViewportCenter})`);
        await waitFor('typeof JSZip === "function"');
        const files = await exportPlayer(evaluate, 'LS.GlobalScene.getResources([], true, true, true)');
        assert.ok(files[name], 'Export omitted the scene material graph');
        for (const asset of textures) {
            const source = portable ? portableCase.files.get(asset) : await readFile(join(fixtures, asset.slice('fixtures/'.length)));
            assert.equal(files[asset]?.base64, source.toString('base64'), `Export must preserve the bytes for ${asset}`);
        }
        const scene = JSON.parse(files['scene.json']);
        const material = scene.root.children.find((node) => node.name === 'Legacy graph fixture').material;
        assert.equal(material.material_class, 'GraphMaterial', `Exported material: ${JSON.stringify(material)}`);
        assert.equal(material.filename, name);
        assert.equal(files[legacyScript] === artifact.toString(), true, 'Shader export picked a different LiteGraph bundle');
        exportedFiles.set(deployment, files);
    });
    await withPage(`${origin}/${deployment}/index.html`, async ({ evaluate, waitFor }) => {
        await waitFor(shadow ? "Boolean(window.player?.scene?.getNode('Legacy graph fixture')?.material?.graphcode)" : sceneRan);
        for (const asset of textures) {
            const key = JSON.stringify(asset);
            await waitFor(`Boolean(LS.RM.textures[${key}] && !LS.RM.isLoading(${key}))`);
        }
        await checkRuntime(evaluate);
        const binding = await evaluate(`(() => {
            const material = player.scene.getNode('Legacy graph fixture').material;
            return { material: material.constructor.name, filename: material.filename, type: material.graphcode?.type,
                resources: Object.keys(LS.RM.resources), allowBaseFiles: LS.RM.allow_base_files, path: LS.RM.path };
        })()`);
        assert.equal(binding.type, 2, `The exported player did not rebind the scene shader graph: ${JSON.stringify(binding)}`);
        if (shadow) {
            pixels.exported = await evaluate(`(${summarizeShadow})((${sampleAnimatedShadow})(
                player.scene, ${JSON.stringify(portable.edited)}, () => {
                    player.scene.requestFrame();
                    player._ondraw(true);
                }))`);
            assert.deepEqual(pixels.exported, pixels.reopened, 'Offline playback changed the shadow or surface samples');
        } else if (portable?.viewport) {
            const playerSample = await evaluate(`(() => {
                player.scene.requestFrame();
                player._ondraw(true);
                const camera = player.scene.root.getComponent(LS.Camera);
                return {pixel: (${sampleViewportCenter})(${JSON.stringify(portable.viewport)}),
                    viewport: Array.from(camera.viewport), active: Array.from(camera._last_viewport_in_pixels)};
            })()`);
            assert.deepEqual(playerSample.viewport, portable.viewport, 'Offline playback did not retain the camera viewport');
            pixels.exported = playerSample.pixel;
            assert.deepEqual(pixels.exported, pixels.reopened,
                `Offline viewport ${playerSample.active} rendered ${pixels.exported} instead of ${pixels.reopened}`);
        } else if (utilities || portable?.sample === 'coverage') {
            const frame = portable ? portable.edited : {time: 500, random: 0.375, match: [64, 96]};
            const {covered, green, blue} = await evaluate(
                `(${sampleCoverage})(${JSON.stringify(frame)}, () => player._ondraw(true))`);
            pixels.exported = portable ? {covered, green, blue} : {covered};
            assert.equal(covered, pixels.reopened.covered, 'Offline playback changed cutout coverage');
        } else if (gradient || texture || Array.isArray(portable?.initial[0])) {
            pixels.exported = await evaluate(`(() => {
                player._ondraw(true);
                return [-0.09, 0.09].map((offset) => {
                    const pixel = new Uint8Array(4);
                    const x = (gl.drawingBufferWidth >> 1) + Math.round(offset * gl.drawingBufferHeight);
                    gl.readPixels(x, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                    return Array.from(pixel);
                });
            })()`);
            assert.ok(pixels.reopened.flat().every((value, i) => Math.abs(value - pixels.exported.flat()[i]) <= 3),
                `The exported player should keep the surface colors: ${pixels.exported} vs ${pixels.reopened}`);
        } else {
            const { cube } = await readPlayerColors(evaluate);
            assert.deepEqual(cube, pixels.reopened, 'The exported player should render the reopened graph color');
            pixels.exported = cube;
        }
    });
    return pixels;
}

async function checkDepthEffectSuite({ base }) {
    const graphs = Object.fromEntries(await Promise.all(depthEffectNames.map(async (name) =>
        [name, JSON.parse(await readFile(join(fixtures, name + '.GRAPH.json'), 'utf8'))])));
    const samples = await withEditor(base, async ({ evaluate }) => {
        await checkRuntime(evaluate);
        return evaluate(`(${checkDepthEffects})(${JSON.stringify(graphs)})`);
    });
    const dof = samples['tilt-shift-signals'];
    const contrast = ({pixels}, offset) => Math.abs(pixels[offset][0] - pixels[offset + 1][0]);
    assert.deepEqual(dof.initial.size, [64, 16]);
    assert.ok(contrast(dof.initial, 0) > contrast(dof.initial, 2) + 60, JSON.stringify(dof));
    assert.ok(contrast(dof.edited, 2) > contrast(dof.edited, 0) + 60, JSON.stringify(dof));
    assert.ok(dof.edited.pixels.every((pixel) => pixel[3] === 191), JSON.stringify(dof));
    const upscale = samples['depth-edge-upscale'];
    assert.deepEqual(upscale.initial.size, [32, 8]);
    assert.deepEqual(upscale.initial.pixels[3], [220, 40, 20, 100]);
    assert.deepEqual(upscale.initial.pixels[4], [20, 80, 220, 200]);
    assert.ok(upscale.edited.pixels[3][0] < 190 && upscale.edited.pixels[3][2] > 40, JSON.stringify(upscale));
    for (const effect of Object.values(samples)) {
        assert.deepEqual(effect.reopened, effect.edited);
        assert.equal(effect.passedThrough, true);
    }
    return samples;
}

async function checkTexture({ base, pipeline }) {
    const data = Object.fromEntries(await Promise.all(Object.entries(textureFixtures).map(async ([key, filename]) => {
        const content = await readFile(join(fixtures, filename), 'utf8');
        return [key, filename.endsWith('.json') ? JSON.parse(content) : content];
    })));
    const evidence = await withEditor(base, ({ evaluate }) =>
        evaluate(`(${checkTextureOperation})(${JSON.stringify(data)})`));
    const { transform, warpedChannels, grading, keyedOutline, automaticExposure, downsample, upload, curves, lensAndPaint, ink, noise, cubemap, depth, glow, encode, banner, retroLens, filmLab, nightAperture, signalCanvas, serviceSign, signalOverlay, cameraFeed, exposureHistogram, cameraTracking, depthParallax, recessedPanel, hangarLight, filmGradeStack, calibrationSwatches, ...operation } = evidence;
    assert.deepEqual(operation, {
        blended: [[42, 100, 126, 255], [137, 189, 9, 255]],
        passedThrough: true,
        edited: [[122, 128, 46, 128], [35, 128, 108, 128]],
    });
    assert.deepEqual(transform.initial.sizes, [[64, 32], [32, 32], [32, 32]]);
    assert.deepEqual(transform.flipped.sizes, [[16, 16], [16, 8], [16, 8]]);
    assert.equal(transform.initial.mipmaps, false);
    assert.equal(transform.flipped.mipmaps, true);
    assert.deepEqual(transform.initial.pixels, [[53, 102, 155, 255], [151, 223, 24, 255]]);
    assert.deepEqual(transform.flipped.pixels, [[127, 192, 72, 255], [42, 68, 203, 255]]);
    assert.deepEqual(warpedChannels.initial, {
        size: [64, 32], pixels: [[144, 91, 42, 191], [10, 209, 137, 191]], allocations: [true, true, true, false],
    });
    assert.deepEqual(warpedChannels.clamped, {
        size: [64, 32], pixels: [[64, 79, 95, 64], [37, 118, 164, 64]], allocations: [true, true, true, false],
    });
    assert.deepEqual(warpedChannels.repeated, {
        size: [64, 32], pixels: [[64, 79, 95, 64], [194, 16, 13, 64]], allocations: [true, true, true, false],
    });
    assert.deepEqual(grading.initial.size, [64, 32]);
    assert.deepEqual(grading.edited.size, grading.initial.size);
    for (const [i, [r, g, b, a]] of grading.initial.pixels.entries()) {
        const expected = [(255 - r) / 2, g / 2, b / 2, a];
        assert.ok(grading.edited.pixels[i].every((channel, j) => Math.abs(channel - expected[j]) <= 1),
            `Unexpected LUT and tone result ${JSON.stringify(grading)}`);
    }
    assert.deepEqual(keyedOutline.initial, { size: [64, 32], pixels: [[255, 255, 128, 255], [255, 255, 128, 0]] });
    assert.deepEqual(keyedOutline.edited.size, keyedOutline.initial.size);
    assert.deepEqual(keyedOutline.reopened, keyedOutline.edited);
    for (const [r, g, b, a] of keyedOutline.edited.pixels) {
        assert.ok(r > 30 && r < 100 && r === g && b === 0 && a > 90 && a < 165,
            `Unexpected keyed outline pixel ${[r, g, b, a]}`);
    }
    assert.ok(keyedOutline.edited.pixels[0][3] > keyedOutline.edited.pixels[1][3]);
    const { initial, held, advanced, heldAgain, settled } = automaticExposure.frames;
    assert.deepEqual(initial.strip, [204, 0, 0, 0]);
    assert.ok(Math.abs(initial.lum - 0.8) < 0.00001 && initial.rgba[3] === 1);
    assert.ok(Math.abs(held.lum - 0.2) < 0.00001);
    assert.deepEqual(held.strip, initial.strip);
    assert.deepEqual(held.color, initial.color);
    assert.ok(Math.abs(advanced.strip[0] - 89) <= 1);
    assert.deepEqual(advanced.strip.slice(1), [204, 0, 0]);
    assert.deepEqual(heldAgain, advanced);
    assert.ok(settled.color[0] < advanced.color[0] && settled.color[3] === 191);
    assert.ok(automaticExposure.reopened[0] < initial.color[0] && automaticExposure.reopened[3] === 191);
    assert.ok(downsample.bypass && downsample.samplerPreserved);
    assert.deepEqual(downsample.initial.size, [32, 8]);
    assert.deepEqual(downsample.edited.size, [8, 2]);
    assert.deepEqual(downsample.thin.size, [1, 1]);
    assert.deepEqual(downsample.reopened, downsample.edited);
    assert.ok(!downsample.initial.mipmaps && downsample.edited.mipmaps);
    for (const stage of [downsample.initial, downsample.edited, downsample.thin]) {
        assert.ok(stage.pixels.every(([, , b, a]) => b === 64 && a === 191));
    }
    assert.deepEqual(upload.initial.size, [2, 2]);
    assert.deepEqual(upload.initial.pixels, [[16, 0, 255, 255], [224, 0, 255, 128]]);
    assert.deepEqual(upload.edited.pixels, [[40, 12, 255, 255], [232, 44, 255, 128]]);
    assert.deepEqual(upload.reopened, upload.edited);
    assert.ok(upload.invalidCleared);
    assert.ok(curves.initial[0][0] < 50 && curves.initial[1][0] > 160);
    assert.ok(curves.edited[0][0] > 175 && curves.edited[1][0] < 75);
    assert.ok(curves.edited.every(([, , b, a]) => b === 127 && a === 191));
    assert.deepEqual(curves.reopened, curves.edited);
    assert.ok(lensAndPaint.bypass, 'Disabled Lens FX and zero-radius Kuwahara should forward the input');
    assert.ok(lensAndPaint.distorted[0][0] < lensAndPaint.initial[0][0] - 1 &&
        lensAndPaint.distorted[1][0] > lensAndPaint.initial[1][0] + 8,
        `Unexpected lens distortion pixels ${JSON.stringify(lensAndPaint)}`);
    assert.notDeepEqual(lensAndPaint.painted, lensAndPaint.distorted);
    assert.ok(lensAndPaint.painted.every(([, , , a]) => a === 255));
    assert.deepEqual(lensAndPaint.reopened, lensAndPaint.painted);
    assert.ok(ink.initial[0][0] > 40 && ink.initial[0][0] < 90 && ink.initial[2][0] < ink.initial[0][0],
        `Unexpected ink edge samples ${JSON.stringify(ink.initial)}`);
    assert.deepEqual(ink.initial[1], [255, 255, 255, 255]);
    assert.ok(ink.edited[0][0] < ink.initial[0][0] - 20);
    assert.deepEqual(ink.edited[1], ink.initial[1]);
    assert.ok(ink.edited.every(([r, g, b, a]) => r === g && g === b && a === 255));
    assert.deepEqual(ink.reopened, ink.edited);
    assert.deepEqual(noise.initial.size, [64, 32]);
    assert.ok(noise.initial.pixels.every(([r, g, b, a]) => r === g && g === b && a === 255));
    assert.notDeepEqual(noise.initial.pixels[0], noise.initial.pixels[1]);
    assert.equal(noise.unchangedDraws, 0);
    assert.notDeepEqual(noise.offset.pixels, noise.initial.pixels);
    assert.notDeepEqual(noise.edited.pixels, noise.offset.pixels);
    assert.deepEqual(noise.reopened, noise.edited);
    const faces = [[30, 200, 210, 255], [32, 62, 220, 255], [230, 40, 30, 255], [40, 202, 62, 255],
        [250, 204, 40, 255], [210, 40, 170, 255]];
    assert.deepEqual(cubemap.initial, {size: [32, 16], pixels: faces});
    assert.deepEqual(cubemap.edited, {size: [32, 16], pixels: [faces[3], faces[0], faces[1], faces[2], faces[4], faces[5]]});
    assert.deepEqual(cubemap.reopened, cubemap.edited);
    assert.ok(cubemap.disconnected);
    assert.deepEqual(depth.initial, {linear: [[64, 64, 64, 255], [255, 255, 255, 255]],
        mask: [[32, 32, 32, 32], [255, 255, 255, 255]], planes: [1, 11]});
    assert.deepEqual(depth.edited, {linear: [[191, 191, 191, 255], [0, 0, 0, 255]],
        mask: [[64, 64, 64, 64], [255, 255, 255, 255]], planes: [1, 11]});
    assert.deepEqual(depth.reopened, depth.edited);
    assert.deepEqual(glow.initial.out.size, [64, 32]);
    assert.deepEqual(glow.initial.glow.size, [64, 32]);
    assert.deepEqual(glow.initial.average.size, [1, 1]);
    assert.ok(glow.initial.glow.pixels[1][0] > glow.initial.glow.pixels[2][0] && glow.initial.out.pixels[1][0] > 32);
    assert.ok(glow.initial.average.pixels[0][0] > 0 && glow.edited.out.pixels[1][1] > glow.initial.out.pixels[1][1]);
    assert.deepEqual(glow.reopened, glow.edited);
    assert.ok(glow.bypass);
    assert.deepEqual(encode.initial.pixels, [[53, 201, 81, 255], [108, 161, 141, 255]]);
    assert.ok(encode.initial.pixels.every((pixel) => pixel[3] === 255) && !encode.initial.mipmaps);
    assert.notDeepEqual(encode.edited.pixels, encode.initial.pixels);
    assert.ok(encode.edited.pixels.every((pixel) => pixel[3] === 191) && encode.edited.mipmaps);
    assert.deepEqual(encode.reopened, encode.edited);
    assert.deepEqual(encode.byName, encode.edited);
    assert.ok(encode.bypass && encode.atlasPreserved);
    assert.deepEqual(banner.initial, {pixels: [[20, 31, 54, 255], [31, 173, 92, 255]],
        size: [64, 32], name: ':studio-banner', foundByName: true, mipmaps: false});
    assert.deepEqual(banner.edited, {pixels: [[20, 31, 54, 255], [209, 76, 41, 255]],
        size: [64, 32], name: ':studio-banner-edited', foundByName: true, mipmaps: true});
    assert.deepEqual(banner.reopened, banner.edited);
    assert.notDeepEqual(retroLens.warped, retroLens.initial);
    assert.notDeepEqual(retroLens.blurred, retroLens.warped);
    assert.ok(retroLens.edited[1][0] < retroLens.blurred[1][0] / 2);
    assert.ok(retroLens.edited.every((pixel) => pixel[3] === 191));
    assert.equal(retroLens.authoredAberration, 1);
    assert.deepEqual(retroLens.reopened, retroLens.edited);
    assert.deepEqual(retroLens.safeReuse, retroLens.edited);
    assert.equal(retroLens.bypass, true);
    for (const mode of ['halftone', 'pixelate', 'lowpalette', 'grain', 'gamma']) assert.notDeepEqual(filmLab[mode], filmLab.source, mode);
    assert.ok(filmLab.halftone.every(([r, g, b, a]) => r === g && g === b && a === 191));
    assert.ok(filmLab.lowpalette.every((pixel) => pixel[3] === 153));
    assert.notDeepEqual(filmLab.grain, filmLab.nextGrain);
    assert.ok(filmLab.grain.every((pixel) => pixel[3] === 191));
    assert.ok(filmLab.gamma.every((pixel, i) => pixel[0] > filmLab.source[i][0] && pixel[3] === 191));
    assert.deepEqual(filmLab.reopened, filmLab.gamma);
    assert.deepEqual(filmLab.safeReuse, filmLab.gamma);
    assert.deepEqual(filmLab.fallback, filmLab.source);
    assert.deepEqual(filmLab.zeroGamma, filmLab.source);
    assert.equal(filmLab.authoredFrequency, 0.75);
    assert.equal(filmLab.bypass, true);
    assert.deepEqual(nightAperture.initial[0], nightAperture.maskedBlur[0]);
    assert.ok(nightAperture.initial[1][0] > nightAperture.maskedBlur[1][0] + 12);
    assert.ok(nightAperture.edited[3][0] > nightAperture.initial[3][0] + 12);
    assert.deepEqual(nightAperture.reopened, nightAperture.edited);
    assert.deepEqual(nightAperture.linkedShape, nightAperture.edited);
    assert.equal(nightAperture.authoredThreshold, 0.95);
    assert.ok(nightAperture.highPrecision && nightAperture.bypass && nightAperture.stateRestored);
    assert.deepEqual(signalCanvas.initial, [[230, 84, 58, 255], [0, 0, 0, 0], [28, 120, 188, 255]]);
    assert.deepEqual(signalCanvas.retained, [[230, 84, 58, 255], [0, 0, 0, 0], [242, 166, 75, 255]]);
    assert.deepEqual(signalCanvas.edited, [[0, 0, 0, 0], [0, 0, 0, 0], [131, 219, 120, 255]]);
    assert.deepEqual(signalCanvas.reopened, signalCanvas.edited);
    assert.ok(signalCanvas.blocked && signalCanvas.revoked);
    assert.deepEqual(serviceSign.initial, [[24, 49, 75, 255], [49, 169, 118, 255], [49, 169, 118, 255]]);
    assert.deepEqual(serviceSign.linked, [[24, 49, 75, 255], [178, 67, 56, 255], [178, 67, 56, 255]]);
    assert.deepEqual(serviceSign.edited, [[24, 49, 75, 255], [229, 180, 66, 255], [229, 180, 66, 255]]);
    assert.deepEqual(serviceSign.reopened, serviceSign.edited);
    assert.deepEqual(serviceSign.rebound, serviceSign.edited);
    assert.equal(serviceSign.reference, 'signboard.js');
    assert.ok(!serviceSign.embedded && serviceSign.blocked && serviceSign.unbound && serviceSign.revoked && serviceSign.exportedDependency);
    assert.deepEqual(signalOverlay.initial[0], [20, 31, 51, 255]);
    assert.notDeepEqual(signalOverlay.initial[1], signalOverlay.initial[0]);
    assert.deepEqual(signalOverlay.added[1], signalOverlay.initial[0]);
    assert.notDeepEqual(signalOverlay.added[2], signalOverlay.filtered[2]);
    assert.notDeepEqual(signalOverlay.edited, signalOverlay.filtered);
    assert.deepEqual(signalOverlay.reopened, signalOverlay.edited);
    assert.ok(signalOverlay.restoredState);
    assert.equal(signalOverlay.savedGamma, 1);
    for (const stage of [cameraFeed.initial, cameraFeed.live, cameraFeed.edited, cameraFeed.reopened]) {
        assert.deepEqual(stage.size, [64, 32]);
        assert.deepEqual(stage.dimensions, stage.size);
        assert.ok(stage.named);
    }
    assert.ok(cameraFeed.initial.pixels[0][0] > cameraFeed.initial.pixels[0][2]);
    assert.ok(cameraFeed.live.pixels[1][0] > cameraFeed.initial.pixels[1][0] + 50);
    assert.ok(cameraFeed.edited.pixels[0][0] < cameraFeed.edited.pixels[0][2]);
    const assertVideoPixel = (actual, expected) => {
        assert.equal(actual[3], expected[3]);
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(actual[i] - expected[i]) <= 2);
    };
    assertVideoPixel(cameraFeed.edited.pixels[1], cameraFeed.initial.pixels[1]);
    cameraFeed.reopened.pixels.forEach((pixel, i) => assertVideoPixel(pixel, cameraFeed.edited.pixels[i]));
    assert.ok(cameraFeed.idle && cameraFeed.switched && cameraFeed.stopped && cameraFeed.denied && cameraFeed.cancelled && cameraFeed.videoOnly);
    assert.deepEqual(exposureHistogram.initial.totals, [256, 256, 256]);
    assert.deepEqual(exposureHistogram.initial.size, [256, 1]);
    assert.ok(exposureHistogram.initial.bins[4][0] > 120, JSON.stringify(exposureHistogram));
    assert.equal(exposureHistogram.edited.bins[4][0], 0);
    assert.ok(exposureHistogram.edited.bins[2][0] > 120);
    assert.notDeepEqual(exposureHistogram.edited.color, exposureHistogram.initial.color);
    assert.deepEqual(exposureHistogram.reopened, exposureHistogram.edited);
    assert.ok(exposureHistogram.overlayDrawn && exposureHistogram.overlayChanged && exposureHistogram.bypass && exposureHistogram.authoredEnabled);
    assert.equal(exposureHistogram.savedScale, 0.006);
    assert.notDeepEqual(cameraTracking.moving, cameraTracking.still);
    assert.deepEqual(cameraTracking.settled, cameraTracking.still);
    assert.notDeepEqual(cameraTracking.edited, cameraTracking.moving);
    assert.notDeepEqual(cameraTracking.edited, cameraTracking.still);
    assert.ok(cameraTracking.edited[1][0] > cameraTracking.moving[1][0] + 20);
    assert.ok(cameraTracking.edited[2][2] > cameraTracking.moving[2][2] + 20);
    assert.deepEqual(cameraTracking.frozen, cameraTracking.edited);
    assert.deepEqual(cameraTracking.reopenedStill, cameraTracking.still);
    assert.deepEqual(cameraTracking.reopened, cameraTracking.edited);
    assert.deepEqual(cameraTracking.zero, cameraTracking.still);
    assert.ok(cameraTracking.bypass);
    assert.deepEqual(cameraTracking.perspectiveStill, cameraTracking.still);
    assert.notDeepEqual(cameraTracking.perspectiveMoving, cameraTracking.perspectiveStill);
    assert.deepEqual(cameraTracking.perspectiveSettled, cameraTracking.perspectiveStill);
    assert.ok(depthParallax.points.covered > 80, JSON.stringify(depthParallax));
    assert.ok(depthParallax.surface.covered > depthParallax.points.covered * 4, JSON.stringify(depthParallax));
    assert.notDeepEqual(depthParallax.surface.pixels, depthParallax.edited.pixels);
    assert.deepEqual(depthParallax.reopened, depthParallax.edited);
    assert.ok(depthParallax.grayscale.pixels.some(([r]) => r > 0));
    assert.ok(depthParallax.grayscale.pixels.every(([r,g,b]) => r === g && g === b));
    assert.ok(depthParallax.hidden);
    assert.equal(recessedPanel.initial[0], 255);
    assert.ok(recessedPanel.initial[3] < 230, JSON.stringify(recessedPanel));
    assert.ok(recessedPanel.initial[5] < recessedPanel.narrow[5], JSON.stringify(recessedPanel));
    assert.ok(recessedPanel.edited[3] < recessedPanel.narrow[3], JSON.stringify(recessedPanel));
    assert.deepEqual(recessedPanel.reopened, recessedPanel.edited);
    assert.notDeepEqual(recessedPanel.orthographic, recessedPanel.edited);
    assert.ok(recessedPanel.bypass && recessedPanel.stateRestored);
    const {initial: mist, edited: brighterMist, reopened: restoredMist, clear, spot: spotlight, bypass: mistBypass} = hangarLight;
    assert.ok(clear[1][0] > restoredMist[1][0] + 12, JSON.stringify(hangarLight));
    assert.deepEqual(clear[0], restoredMist[0]);
    assert.ok(brighterMist[0][0] > mist[0][0] + 10, JSON.stringify(hangarLight));
    assert.deepEqual(restoredMist, brighterMist);
    assert.notDeepEqual(spotlight, brighterMist);
    assert.ok(spotlight.some(([r]) => r > 23) && mistBypass, JSON.stringify(hangarLight));
    assert.notDeepEqual(filmGradeStack.initial, filmGradeStack.reordered);
    assert.notDeepEqual(filmGradeStack.reordered, filmGradeStack.edited);
    assert.deepEqual(filmGradeStack.edited, filmGradeStack.reopened);
    assert.notDeepEqual(filmGradeStack.mixed, filmGradeStack.edited);
    assert.ok(filmGradeStack.aa.every((pixel) => pixel[3] === 255));
    assert.equal(filmGradeStack.compiled.length, 24);
    assert.ok(filmGradeStack.bypass && filmGradeStack.authoredIntensity === 1 && filmGradeStack.stateRestored);
    if (pipeline === 'classic') {
        assert.ok(calibrationSwatches.supported);
        for (const [stage, width, highRed] of [['initial', 17, 246], ['edited', 9, 154]]) {
            const count = width * 5;
            const background = [36, 104, 170, 205];
            const first = [4, 200, 45, 32], last = [highRed, 18, 220, 250];
            const mean = background.map((value, i) => ((count - 2) * value + first[i] + last[i]) / count);
            const expected = [[4, 18, 45, 32], [highRed, 200, 220, 250], mean];
            const result = calibrationSwatches[stage];
            expected.forEach((vector, i) => vector.forEach((value, j) =>
                assert.ok(Math.abs(result.values[i][j] - value / 255) < 1e-6, JSON.stringify(result))));
            assert.deepEqual(result.pixels, [expected[0], mean.map(Math.round), expected[1]]);
        }
        assert.deepEqual(calibrationSwatches.reopened, calibrationSwatches.edited);
        assert.deepEqual(calibrationSwatches.singlePixel.values, Array(3).fill([1.25, -0.25, 0.5, 0.75]));
        assert.ok(calibrationSwatches.stateRestored && calibrationSwatches.disconnected);
    }
    return { ...evidence, depthEffects: await checkDepthEffectSuite({ base }) };
}

async function checkIntegration({ base, pipeline, artifact }) {
    await withEditor(base, async ({ evaluate, waitFor }) => {
        await checkRuntime(evaluate);
        await evaluate(`(async () => {
            const response = await fetch('fixtures/legacy-scene.json');
            if (!response.ok) throw new Error('Could not load the legacy scene');
            LS.GlobalScene.clear();
            LS.GlobalScene.configure(await response.json());
        })()`);
        await waitFor('typeof JSZip === "function"');
        const files = await exportPlayer(evaluate);
        assert.equal(files[legacyScript] === artifact.toString(), true, 'Export picked a different LiteGraph bundle');
        exportedFiles.set(`${pipeline}-export`, files);
    });

    let desktop;
    await withPage(`${base}/player.html?url=fixtures/legacy-scene.json&autoplay=1`, async ({ evaluate, waitFor }) => {
        await waitFor(sceneRan);
        await checkRuntime(evaluate);
        desktop = await readPlayerColors(evaluate);
        assert.ok(desktop.cube[2] > desktop.background[2] + 20, `Expected visible cube pixels: ${JSON.stringify(desktop)}`);
    });
    const requestsBeforeMobile = fileServerRequests;
    await withPage(`${base}/mobile.html`, async ({ evaluate, waitFor }) => {
        await waitFor('document.querySelector("#scene_selector .info")?.textContent === "File server is disabled."');
        await checkRuntime(evaluate);
        await evaluate('player.autoplay = true; player.loadScene("fixtures/legacy-scene.json");');
        await waitFor(sceneRan);
    });
    assert.equal(fileServerRequests, requestsBeforeMobile, 'Offline mobile playback must not contact the file server');
    await withPage(`${base}-export/index.html`, async ({ evaluate, waitFor }) => {
        await waitFor(sceneRan);
        await checkRuntime(evaluate);
    });
    return { desktop };
}

try {
    const { product: browser } = await call('Browser.getVersion');
    const fixtureHashes = {};
    const materialFixtures = materialExamples.flatMap(({ name, texture }) => texture ? [name, texture.slice('fixtures/'.length)] : [name]);
    for (const filename of ['legacy-logic.GRAPH.json', 'legacy-scene.json', ...Object.values(textureFixtures), ...depthEffectNames.map(name => name + '.GRAPH.json'),
        'compass-cross.png', 'encode-symbols.png', 'hex-aperture.png', 'perforated-screen.GRAPH.json', 'animated-screen.GRAPH.json',
         ...Object.values(legacyShaderCases).map(([name]) => name + '.glsl'), 'legacy-marker-utils.glsl', 'stock-template-swatch.png', 'stock-fx.glsl', 'canvas-weave.glsl', 'duotone-fx.glsl', 'legacy-skybox.glsl', 'legacy-light-and-deformers.glsl', 'shadow-stencil.glsl',
        'direct-shadow-tint.glsl', 'planar-foil.glsl', 'planar-reflection.GRAPH.json', ...materialFixtures]) {
        fixtureHashes[filename] = sha256(await readFile(join(fixtures, filename)));
    }
    if (tunedTilesBytes) fixtureHashes[tunedTiles.name] = sha256(tunedTilesBytes);
    if (planarGraphBytes) fixtureHashes['planar-reflection.GRAPH.json'] = sha256(planarGraphBytes);
    const report = { browser, renderer: 'SwiftShader', fixtures: fixtureHashes, runtimes: {} };
    if (portableCase) {
        report.materialCase = {
            ...portableCase.example.portable,
            files: Object.fromEntries(Array.from(portableCase.files, ([name, bytes]) => [name, sha256(bytes)]))
        };
    }
    for (const pipeline of pipelines) {
        const artifact = artifacts[pipeline];
        const result = { sha256: sha256(artifact), suites: {} };
        report.runtimes[pipeline] = result;
        console.log(`${pipeline} LiteGraph SHA-256: ${result.sha256}`);
        for (const name of selected) {
            try {
                const evidence = await suites[name]({ base: `${origin}/${pipeline}`, pipeline, artifact });
                result.suites[name] = { status: 'pass', evidence };
                console.log(`${pipeline} ${name}: PASS${evidence ? ' ' + JSON.stringify(evidence) : ''}`);
            } catch (error) {
                const message = error.message;
                result.suites[name] = { status: 'fail', message };
                console.error(`${pipeline} ${name}: FAIL — ${message}`);
                process.exitCode = 1;
            }
        }
    }
    if (portableCase && runtime === 'all') {
        const { bundled, classic } = report.runtimes;
        if (bundled.suites.material.status === 'pass' && classic.suites.material.status === 'pass') {
            try {
                assert.deepEqual(bundled.suites.material.evidence, classic.suites.material.evidence);
                report.materialCase.runtimeParity = 'pass';
            } catch {
                report.materialCase.runtimeParity = 'fail';
                console.error('Material rendered different samples across the LiteGraph runtimes');
                process.exitCode = 1;
            }
        }
    }
    if (values.report) await writeFile(values.report, JSON.stringify(report, null, 2) + '\n');
} finally {
    chrome.kill();
    await closed;
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
