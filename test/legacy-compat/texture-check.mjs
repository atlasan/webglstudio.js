export function checkDepthEffects(graphs) {
    const cases = [
        { name: 'tilt-shift-signals', width: 64, columns: [10, 11, 50, 51], edit: ['focus_distance', 12], bypass: ['max_blur', 0] },
        { name: 'depth-edge-upscale', width: 32, columns: [2, 14, 15, 16, 17, 19, 29], edit: ['depth_sharpness', 0], bypass: ['enabled', false] }
    ];
    return Object.fromEntries(cases.map(({ name, width, columns, edit, bypass }) => {
        const code = new LS.GraphCode(graphs[name]);
        const graph = code.graph;
        const sample = (current) => {
            current.runStep(1);
            const output = current.getNodeById(2).getOutputData(0);
            if (!output) throw new Error(name + ' did not produce a texture');
            const pixels = output.getPixels();
            return { size: [output.width, output.height], pixels: columns.map(column => {
                const offset = ((output.height >> 1) * width + column) * 4;
                return Array.from(pixels.slice(offset, offset + 4));
            }) };
        };
        const initial = sample(graph);
        graph.getNodeById(2).setProperty(...edit);
        const edited = sample(graph);
        const reopened = new LS.GraphCode(JSON.stringify(code.getData())).graph;
        const restored = sample(reopened);
        const effect = reopened.getNodeById(2);
        effect.setProperty(...bypass);
        effect.onExecute();
        const passedThrough = effect.getOutputData(0) === reopened.getNodeById(1).getOutputData(0);
        for (const current of [graph, reopened]) current.getNodeById(2).onStop();
        return [name, { initial, edited, reopened: restored, passedThrough }];
    }));
}

// Called in a real editor page against the selected LiteGraph runtime.
export async function checkTextureOperation({
    rawCode, lutCode, signCode, outlineGraph, exposureGraph, downsampleGraph, uploadGraph, curveGraph,
    effectsGraph, inkGraph, noiseGraph, cubeGraph, depthGraph, glowGraph, encodeGraph, bannerGraph, retroGraph, filmGraph, apertureGraph,
    canvasGraph, signGraph, viewportGraph, cameraGraph, webcamDriver, histogramGraph, motionGraph,
    reprojectionGraph, occlusionGraph, volumetricGraph, fxStackGraph, minMaxGraph
}) {
    const originalPath = LS.RM.path;
    LS.RM.setPath('.');
    let source;
    try {
        source = await new Promise((resolve, reject) => {
            LS.RM.load('fixtures/painted-tiles.png', null, resolve, false,
                () => reject(new Error('Could not load the source texture')));
        });
    } finally {
        LS.RM.setPath(originalPath);
    }

    const shaderOutput = new GL.Texture(source.width, source.height, { format: gl.RGBA });
    const shader = new GL.Shader(GL.Shader.SCREEN_VERTEX_SHADER, rawCode);
    const quad = GL.Mesh.getScreenQuad();
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    shaderOutput.drawTo(() => {
        source.bind(0);
        shader.uniforms({
            in_texture: 0, texSize: [source.width, source.height, 1 / source.width, 1 / source.height],
            amount: 0, u_value: 0.5, u_color: [1, 1, 1, 0.5],
        }).draw(quad);
    });

    const operation = LiteGraph.createNode('texture/operation');
    operation.graph = { getTime: () => 0 };
    operation.getInputData = (index) => [source, shaderOutput, 0.5][index];
    operation.isOutputConnected = () => true;
    let output;
    operation.setOutputData = (_, texture) => { output = texture; };
    function pixels(texture, points = [[0.25, 0.25], [0.75, 0.75]]) {
        if (!texture) throw new Error('The texture node produced no output');
        // Some drivers only expose unsigned-byte readback for renderable half-float targets.
        const readable = texture.type === gl.UNSIGNED_BYTE ? texture :
            new GL.Texture(texture.width, texture.height, { format: gl.RGBA, type: gl.UNSIGNED_BYTE });
        if (readable !== texture) texture.copyTo(readable);
        const data = readable.getPixels();
        return points.map(([u, v]) => {
            const x = Math.floor(u * texture.width);
            const y = Math.floor(v * texture.height);
            const offset = (y * texture.width + x) * 4;
            return Array.from(data.slice(offset, offset + 4));
        });
    }

    operation.properties.pixelcode = 'mix( color, colorB, color4B.a * value)';
    operation.onExecute();
    const blended = pixels(output);
    operation.properties.precision = 1;
    operation.onExecute();
    const passedThrough = output === source;
    operation.properties.precision = 2;
    operation.properties.uvcode = 'vec2(1.0 - uv.x, uv.y)';
    operation.properties.pixelcode = 'result = colorB; alpha = color4B.a;';
    operation.onExecute();
    const edited = pixels(output);

    const copy = LiteGraph.createNode('texture/copy');
    const resize = LiteGraph.createNode('texture/resize');
    const scale = LiteGraph.createNode('texture/scaleOffset');
    function run(node, inputs, slots = [0]) {
        const outputs = [];
        node.getInputData = (index) => inputs[index] ?? null;
        node.isOutputConnected = (index) => slots.includes(index);
        node.setOutputData = (index, result) => { outputs[index] = result; };
        node.onExecute();
        if (slots.some((slot) => !outputs[slot])) throw new Error(node.type + ' produced no texture');
        return outputs;
    }
    copy.setProperty('precision', 3);
    resize.setProperty('precision', 3);
    scale.setProperty('precision', 3);
    resize.setProperty('size', [32, 0]);
    function transform() {
        const [copied] = run(copy, [source]);
        const [resized] = run(resize, [copied]);
        const [transformed] = run(scale, [resized]);
        return {
            sizes: [copied, resized, transformed].map(({ width, height }) => [width, height]),
            mipmaps: copied.minFilter === gl.LINEAR_MIPMAP_LINEAR,
            pixels: pixels(transformed),
        };
    }
    const initial = transform();
    copy.setProperty('size', 16);
    copy.setProperty('generate_mipmaps', true);
    resize.setProperty('size', [0, 8]);
    scale.setProperty('scale', [-1, 1]);
    scale.setProperty('offset', [-1, 0]);
    const flipped = transform();

    const warpMap = new GL.Texture(8, 8, { format: gl.RGBA });
    warpMap.fill([1, 0.5, 0, 1], true);
    const warp = LiteGraph.createNode('texture/warp');
    const split = LiteGraph.createNode('texture/textureChannels');
    const pack = LiteGraph.createNode('texture/channelsTexture');
    function warpAndPack() {
        const [warped] = run(warp, [source, warpMap]);
        const [red, green, blue] = run(split, [warped], [0, 1, 2]);
        const [packed] = run(pack, [blue, green, red]);
        return {
            size: [packed.width, packed.height],
            pixels: pixels(packed),
            allocations: split._channels.map(Boolean),
        };
    }
    warp.setProperty('factor', 0);
    pack.setProperty('A', 0.75);
    const beforeWarp = warpAndPack();
    warp.setProperty('factor', 0.5);
    pack.setProperty('G', 0.5);
    pack.setProperty('A', 0.25);
    source.setParameter(gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    const clamped = warpAndPack();
    source.setParameter(gl.TEXTURE_WRAP_S, gl.REPEAT);
    const repeated = warpAndPack();

    const lut = new GL.Texture(512, 512, { format: gl.RGBA, filter: gl.LINEAR });
    const lutShader = new GL.Shader(GL.Shader.SCREEN_VERTEX_SHADER, lutCode);
    lut.drawTo(() => lutShader.draw(quad));
    const solid = LiteGraph.createNode('texture/color');
    const gradient = LiteGraph.createNode('texture/gradient');
    const mix = LiteGraph.createNode('texture/mix');
    const exposure = LiteGraph.createNode('texture/exposition');
    const lookup = LiteGraph.createNode('texture/LUT');
    const tone = LiteGraph.createNode('texture/tonemapping');
    solid.setProperty('color', [0.75, 0.25, 0.5, 0.5]);
    lookup.setProperty('intensity', 0);
    function grade() {
        const [tint] = run(solid, []);
        const [mask] = run(gradient, []);
        const [mixed] = run(mix, [source, tint, mask]);
        const [exposed] = run(exposure, [mixed]);
        const [corrected] = run(lookup, [exposed, lut]);
        const [final] = run(tone, [corrected]);
        return { size: [final.width, final.height], pixels: pixels(final) };
    }
    const beforeGrading = grade();
    lookup.setProperty('intensity', 1);
    tone.setProperty('scale', 0.5);

    function renderOutline(graph) {
        graph.runStep(1, true);
        const result = graph.getNodeById(4).getInputData(0);
        if (!result) throw new Error('The keyed outline graph produced no texture');
        return { size: [result.width, result.height], pixels: pixels(result) };
    }
    const graph = new LGraph();
    graph.configure(outlineGraph);
    const beforeOutline = renderOutline(graph);
    graph.getNodeById(2).setProperty('scale', [1, 0]);
    graph.getNodeById(2).setProperty('iterations', 2);
    graph.getNodeById(6).setProperty('factor', 0.75);
    graph.getNodeById(6).setProperty('threshold', true);
    const softenedOutline = renderOutline(graph);
    const reopened = new LGraph();
    reopened.configure(JSON.parse(JSON.stringify(graph.serialize())));

    const exposureGraphInstance = new LGraph();
    exposureGraphInstance.configure(exposureGraph);
    function meterFrame(graph) {
        graph.runStep(1, true);
        const read = (id) => graph.getNodeById(id).getInputData(0);
        const rgba = Array.from(read(11));
        const strip = Array.from(read(10).getPixels().filter((_, i) => i % 4 === 0));
        return { lum: read(9), rgba, strip, color: pixels(read(4))[0] };
    }
    const meter = { initial: meterFrame(exposureGraphInstance) };
    exposureGraphInstance.getNodeById(1).setProperty('color', [0.2, 0.2, 0.2, 1]);
    for (const frame of ['held', 'advanced', 'heldAgain', 'settled']) {
        meter[frame] = meterFrame(exposureGraphInstance);
    }
    exposureGraphInstance.getNodeById(1).setProperty('color', [0.8, 0.8, 0.8, 1]);
    exposureGraphInstance.getNodeById(5).setProperty('high_quality', true);
    exposureGraphInstance.getNodeById(6).setProperty('factor', 0.25);
    exposureGraphInstance.getNodeById(7).setProperty('samples', 1);
    const reopenedMeter = new LGraph();
    reopenedMeter.configure(JSON.parse(JSON.stringify(exposureGraphInstance.serialize())));

    function sampleGraphTexture(graph) {
        graph.runStep(1, true);
        const texture = graph.getNodeById(4).getInputData(0);
        return { size: [texture.width, texture.height], pixels: pixels(texture),
            mipmaps: texture.minFilter === gl.LINEAR_MIPMAP_LINEAR };
    }
    const resampler = new LGraph();
    resampler.configure(downsampleGraph);
    const downsample = resampler.getNodeById(2);
    const readSource = () => resampler.getNodeById(1).getOutputData(0);
    downsample.setProperty('iterations', 0);
    resampler.runStep(1, true);
    const bypass = resampler.getNodeById(4).getInputData(0) === readSource();
    const originalMagFilter = readSource().magFilter;
    downsample.setProperty('iterations', 1);
    const beforeDownsample = sampleGraphTexture(resampler);
    const samplerPreserved = readSource().magFilter === originalMagFilter;
    downsample.setProperty('iterations', 3);
    downsample.setProperty('generate_mipmaps', true);
    const afterDownsample = sampleGraphTexture(resampler);
    const reopenedDownsample = new LGraph();
    reopenedDownsample.configure(JSON.parse(JSON.stringify(resampler.serialize())));
    const restoredDownsample = sampleGraphTexture(reopenedDownsample);
    reopenedDownsample.getNodeById(1).setProperty('width', 9);
    reopenedDownsample.getNodeById(1).setProperty('height', 3);
    reopenedDownsample.getNodeById(2).setProperty('iterations', 9);
    const thin = sampleGraphTexture(reopenedDownsample);

    const uploader = new LGraph();
    uploader.configure(uploadGraph);
    await uploader.getNodeById(6).img.decode();
    const beforeUpload = sampleGraphTexture(uploader);
    uploader.getNodeById(1).setProperty('value', '[40,12,90,120,20,100,160,30,110,232,44,120]');
    uploader.getNodeById(5).setProperty('channels', 3);
    uploader.getNodeById(2).setProperty('pixelcode', 'result = vec3(color.r, color.g, colorB.b); alpha = color4B.a;');
    const editedUpload = sampleGraphTexture(uploader);
    const reopenedUpload = new LGraph();
    reopenedUpload.configure(JSON.parse(JSON.stringify(uploader.serialize())));
    await reopenedUpload.getNodeById(6).img.decode();
    const restoredUpload = sampleGraphTexture(reopenedUpload);
    reopenedUpload.getNodeById(5).setProperty('width', 3);
    reopenedUpload.runStep(1, true);
    const invalidCleared = reopenedUpload.getNodeById(2).getInputData(0) === null;
    const curves = new LGraph();
    curves.configure(curveGraph);
    const initialCurve = sampleGraphTexture(curves).pixels;
    curves.getNodeById(2).setProperty('split_channels', true);
    const editedCurve = sampleGraphTexture(curves).pixels;
    const reopenedCurves = new LGraph();
    reopenedCurves.configure(JSON.parse(JSON.stringify(curves.serialize())));
    const reopenedCurve = sampleGraphTexture(reopenedCurves).pixels;
    const effects = new LGraph();
    effects.configure(effectsGraph);
    const initialEffect = sampleGraphTexture(effects).pixels;
    effects.getNodeById(5).setProperty('factor', 3);
    const distorted = sampleGraphTexture(effects).pixels;
    effects.getNodeById(2).setProperty('intensity', 0.75);
    const painted = sampleGraphTexture(effects).pixels;
    const reopenedEffects = new LGraph();
    reopenedEffects.configure(JSON.parse(JSON.stringify(effects.serialize())));
    const renderedEffects = sampleGraphTexture(reopenedEffects).pixels;
    reopenedEffects.getNodeById(5).setProperty('enabled', false);
    reopenedEffects.getNodeById(2).setProperty('radius', 0);
    reopenedEffects.runStep(1, true);
    const bypassEffects = reopenedEffects.getNodeById(4).getInputData(0) === reopenedEffects.getNodeById(1).getOutputData(0);
    function sampleInk(graph) {
        graph.runStep(1, true);
        const texture = graph.getNodeById(4).getInputData(0);
        const offset = (16 * texture.width + 31) * 4;
        return [...pixels(texture), Array.from(texture.getPixels().slice(offset, offset + 4))];
    }
    const inkFilter = new LGraph();
    inkFilter.configure(inkGraph);
    const initialInk = sampleInk(inkFilter);
    inkFilter.getNodeById(2).setProperty('epsilon', 45);
    inkFilter.getNodeById(2).setProperty('phi', 0.08);
    const editedInk = sampleInk(inkFilter);
    const reopenedInk = new LGraph();
    reopenedInk.configure(JSON.parse(JSON.stringify(inkFilter.serialize())));

    const noise = new LGraph();
    noise.configure(noiseGraph);
    const initialNoise = sampleGraphTexture(noise);
    const outputNoise = noise.getNodeById(4).getInputData(0);
    const draw = outputNoise.drawTo;
    let unchangedDraws = 0;
    outputNoise.drawTo = function (...args) {
        unchangedDraws++;
        return draw.apply(this, args);
    };
    try { noise.runStep(1, true); }
    finally { delete outputNoise.drawTo; }
    noise.getNodeById(2).setProperty('offset', [12, 3]);
    const offsetNoise = sampleGraphTexture(noise);
    noise.getNodeById(1).setProperty('value', 4);
    const editedNoise = sampleGraphTexture(noise);
    const reopenedNoise = new LGraph();
    reopenedNoise.configure(JSON.parse(JSON.stringify(noise.serialize())));

    const cross = new Image();
    cross.src = 'fixtures/compass-cross.png';
    await cross.decode();
    const cubemap = GL.Texture.cubemapFromImage(cross, {is_cross: 1, format: gl.RGBA, filter: gl.LINEAR});
    LS.RM.registerResource('compass-cross', cubemap);
    function sampleProjection(graph) {
        graph.runStep(1, true);
        const texture = graph.getNodeById(4).getInputData(0);
        const data = texture.getPixels();
        const points = [[0.02, 0.5], [0.25, 0.5], [0.5, 0.5], [0.75, 0.5], [0.5, 0.9], [0.5, 0.1]];
        return { size: [texture.width, texture.height], pixels: points.map(([u, v]) => {
            const offset = (Math.floor(v * texture.height) * texture.width + Math.floor(u * texture.width)) * 4;
            return Array.from(data.slice(offset, offset + 4));
        }) };
    }
    const projection = new LGraph();
    projection.configure(cubeGraph);
    const initialProjection = sampleProjection(projection);
    projection.getNodeById(5).setProperty('value', Math.PI / 2);
    const editedProjection = sampleProjection(projection);
    const reloadedProjection = new LGraph();
    reloadedProjection.configure(JSON.parse(JSON.stringify(projection.serialize())));
    const reopenedProjection = sampleProjection(reloadedProjection);
    reloadedProjection.getNodeById(1).setProperty('name', '');
    reloadedProjection.runStep(1, true);
    const disconnected = reloadedProjection.getNodeById(4).getInputData(0) === null;

    const depth = new GL.Texture(64, 32, {format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, filter: gl.NEAREST});
    const depthFbo = new GL.FBO([new GL.Texture(64, 32)], depth);
    const oldScissor = gl.getParameter(gl.SCISSOR_BOX);
    const wasScissored = gl.isEnabled(gl.SCISSOR_TEST);
    const oldClearDepth = gl.getParameter(gl.DEPTH_CLEAR_VALUE);
    const oldMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    depthFbo.bind();
    try {
        gl.depthMask(true);
        gl.disable(gl.SCISSOR_TEST);
        gl.clearDepth(1);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(24, 8, 16, 16);
        gl.clearDepth(11 / 14);
        gl.clear(gl.DEPTH_BUFFER_BIT);
    } finally {
        gl.clearDepth(oldClearDepth);
        gl.depthMask(oldMask);
        gl.scissor(...oldScissor);
        if (!wasScissored) gl.disable(gl.SCISSOR_TEST);
        depthFbo.unbind();
    }
    depth.near_far_planes = [1, 11];
    LS.RM.registerResource('camera-depth-fixture', depth);
    function sampleDepth(graph) {
        graph.runStep(1, true);
        function sample(id) {
            const texture = graph.getNodeById(id).getInputData(0);
            const data = texture.getPixels();
            return [32, 3].map((x) => {
                const index = (16 * texture.width + x) * 4;
                return Array.from(data.slice(index, index + 4));
            });
        }
        return {linear: sample(4), mask: sample(6), planes: Array.from(graph.getNodeById(4).getInputData(0).near_far_planes)};
    }
    const depthFocus = new LGraph();
    depthFocus.configure(depthGraph);
    const initialDepth = sampleDepth(depthFocus);
    depthFocus.getNodeById(2).setProperty('invert', true);
    depthFocus.getNodeById(5).setProperty('only_depth', true);
    const editedDepth = sampleDepth(depthFocus);
    const reopenedDepth = new LGraph();
    reopenedDepth.configure(JSON.parse(JSON.stringify(depthFocus.serialize())));

    function sampleGlow(graph) {
        graph.runStep(1, true);
        function sample(id, points) {
            const texture = graph.getNodeById(id).getInputData(0);
            const data = texture.getPixels();
            return {size: [texture.width, texture.height], pixels: points.map(([x, y]) => {
                const offset = (y * texture.width + x) * 4;
                return Array.from(data.slice(offset, offset + 4));
            })};
        }
        const points = [[32, 16], [20, 16], [3, 5]];
        return {out: sample(4, points), glow: sample(6, points), average: sample(7, [[0, 0]])};
    }
    const glow = new LGraph();
    glow.configure(glowGraph);
    const initialGlow = sampleGlow(glow);
    glow.getNodeById(2).setProperty('intensity', 1.2);
    glow.getNodeById(2).setProperty('dirt_factor', 0.8);
    glow.getNodeById(2).setProperty('iterations', 4);
    const editedGlow = sampleGlow(glow);
    const reopenedGlow = new LGraph();
    reopenedGlow.configure(JSON.parse(JSON.stringify(glow.serialize())));
    const restoredGlow = sampleGlow(reopenedGlow);
    reopenedGlow.getNodeById(2).setProperty('enabled', false);
    reopenedGlow.runStep(1, true);
    const bypassGlow = reopenedGlow.getNodeById(4).getInputData(0) === reopenedGlow.getNodeById(1).getOutputData(0) &&
        reopenedGlow.getNodeById(6).getInputData(0) === null && reopenedGlow.getNodeById(7).getInputData(0) === null;

    const symbols = new Image();
    symbols.src = 'fixtures/encode-symbols.png';
    await symbols.decode();
    const atlas = GL.Texture.fromImage(symbols, {format: gl.RGBA, filter: gl.LINEAR, wrap: gl.REPEAT});
    LS.RM.registerResource('encode-symbols', atlas);
    const atlasSampling = () => {
        atlas.bind(0);
        const values = [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER, gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]
            .map((parameter) => gl.getTexParameter(gl.TEXTURE_2D, parameter));
        atlas.unbind(0);
        return values;
    };
    const expectedAtlas = atlasSampling();
    function sampleEncode(graph) {
        graph.runStep(1, true);
        const texture = graph.getNodeById(4).getInputData(0);
        return {pixels: pixels(texture), mipmaps: texture.minFilter === gl.NEAREST_MIPMAP_NEAREST};
    }
    const encode = new LGraph();
    encode.configure(encodeGraph);
    const initialEncode = sampleEncode(encode);
    const node = encode.getNodeById(2);
    node.setProperty('filter', true);
    node.setProperty('invert', true);
    node.setProperty('colorize', true);
    node.setProperty('brightness', 1.5);
    node.setProperty('generate_mipmaps', true);
    const editedEncode = sampleEncode(encode);
    const reopenedEncode = new LGraph();
    reopenedEncode.configure(JSON.parse(JSON.stringify(encode.serialize())));
    const restoredEncode = sampleEncode(reopenedEncode);
    reopenedEncode.getNodeById(2).disconnectInput(1);
    const byName = sampleEncode(reopenedEncode);
    reopenedEncode.getNodeById(2).setProperty('enabled', false);
    reopenedEncode.runStep(1, true);
    const bypassEncode = reopenedEncode.getNodeById(4).getInputData(0) === reopenedEncode.getNodeById(1).getOutputData(0);

    const banner = new LGraph();
    banner.configure(bannerGraph);
    function sampleBanner(graph) {
        graph.runStep(2, true);
        const save = graph.getNodeById(5);
        const published = LS.RM.textures[save.properties.name];
        const output = graph.getNodeById(4).getInputData(0);
        return {pixels: pixels(output), size: [output.width, output.height], name: save.properties.name,
            foundByName: !!published && graph.getNodeById(2).getInputData(0) === published,
            mipmaps: published?.minFilter === gl.LINEAR_MIPMAP_LINEAR};
    }
    const initialBanner = sampleBanner(banner);
    const renamedBanner = ':studio-banner-edited';
    banner.getNodeById(1).setProperty('code', banner.getNodeById(1).properties.code.replace('0.12, 0.68, 0.36', '0.82, 0.30, 0.16'));
    banner.getNodeById(5).setProperty('name', renamedBanner);
    banner.getNodeById(5).setProperty('generate_mipmaps', true);
    banner.getNodeById(6).setProperty('name', renamedBanner);
    const editedBanner = sampleBanner(banner);
    const reopenedBanner = new LGraph();
    reopenedBanner.configure(JSON.parse(JSON.stringify(banner.serialize())));
    LS.RM.unregisterResource(renamedBanner);
    const restoredBanner = sampleBanner(reopenedBanner);
    LS.RM.unregisterResource(initialBanner.name);
    LS.RM.unregisterResource(renamedBanner);

    const retro = new LGraph();
    retro.configure(retroGraph);
    function sampleRetro(graph) {
        graph.runStep(1, true);
        return pixels(graph.getNodeById(4).getInputData(0), [[0.08, 0.17], [0.51, 0.48], [0.78, 0.72]]);
    }
    const initialRetro = sampleRetro(retro);
    const optics = retro.getNodeById(5);
    const vignette = retro.getNodeById(2);
    retro.getNodeById(8).setProperty('value', 24);
    optics.setProperty('distortion', 1.25);
    const warpedRetro = sampleRetro(retro);
    optics.setProperty('blur', 4);
    const blurredRetro = sampleRetro(retro);
    vignette.setProperty('invert', true);
    vignette.setProperty('intensity', 0.85);
    const editedRetro = sampleRetro(retro);
    const reopenedRetro = new LGraph();
    reopenedRetro.configure(JSON.parse(JSON.stringify(retro.serialize())));
    const restoredRetro = sampleRetro(reopenedRetro);
    const authoredAberration = reopenedRetro.getNodeById(5).properties.aberration;
    reopenedRetro.getNodeById(5).setProperty('precision', 5);
    reopenedRetro.getNodeById(2).setProperty('precision', 5);
    const safeReuseRetro = sampleRetro(reopenedRetro);
    reopenedRetro.getNodeById(5).setProperty('precision', 1);
    reopenedRetro.getNodeById(2).setProperty('precision', 1);
    reopenedRetro.runStep(1, true);
    const bypassRetro = reopenedRetro.getNodeById(4).getInputData(0) === reopenedRetro.getNodeById(7).getOutputData(0);

    const film = new LGraph();
    film.configure(filmGraph);
    const effect = film.getNodeById(2);
    const filmPoints = [[0.11, 0.14], [0.37, 0.6], [0.82, 0.34]];
    function sampleFilm(graph) {
        graph.runStep(1, true);
        return pixels(graph.getNodeById(4).getInputData(0), filmPoints);
    }
    const halftone = sampleFilm(film);
    const filmSource = pixels(film.getNodeById(1).getOutputData(0), filmPoints);
    effect.setProperty('fx', 'pixelate');
    effect.setProperty('value1', 6);
    film.getNodeById(5).setProperty('value', 5);
    const pixelate = sampleFilm(film);
    effect.setProperty('fx', 'lowpalette');
    effect.setProperty('value1', 5);
    const lowpalette = sampleFilm(film);
    effect.setProperty('fx', 'noise');
    effect.setProperty('value1', 0.2);
    const sampleGrain = (offset, initialize) => {
        const previousRandom = Math.random;
        let draws = initialize ? 512 * 512 * 4 : 0;
        let seed = 17;
        Math.random = () => draws-- > 0 ? ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) : offset;
        try {
            effect.onExecute();
            return pixels(film.getNodeById(4).getInputData(0), filmPoints);
        } finally { Math.random = previousRandom; }
    };
    const previousGrain = LGraphTexture._noise_texture;
    LGraphTexture._noise_texture = null;
    let grain, nextGrain;
    try {
        grain = sampleGrain(0.25, true);
        nextGrain = sampleGrain(0.57, false);
    } finally {
        LGraphTexture._noise_texture?.delete();
        LGraphTexture._noise_texture = previousGrain;
    }
    effect.setProperty('fx', 'gamma');
    effect.setProperty('value1', 2.2);
    const gamma = sampleFilm(film);
    const reopenedFilm = new LGraph();
    reopenedFilm.configure(JSON.parse(JSON.stringify(film.serialize())));
    const restoredFilm = sampleFilm(reopenedFilm);
    const reopenedEffect = reopenedFilm.getNodeById(2);
    const authoredFrequency = reopenedEffect.properties.value2;
    reopenedEffect.setProperty('precision', 5);
    const safeReuseFilm = sampleFilm(reopenedFilm);
    reopenedEffect.setProperty('fx', 'constructor');
    const fallbackFilm = sampleFilm(reopenedFilm);
    reopenedEffect.setProperty('fx', 'gamma');
    reopenedEffect.setProperty('value1', 0);
    const zeroGamma = sampleFilm(reopenedFilm);
    reopenedEffect.setProperty('precision', 1);
    reopenedFilm.runStep(1, true);
    const bypassFilm = reopenedFilm.getNodeById(4).getInputData(0) === reopenedFilm.getNodeById(1).getOutputData(0);

    const aperture = new Image();
    aperture.src = 'fixtures/hex-aperture.png';
    await aperture.decode();
    LS.RM.registerResource('hex-aperture', GL.Texture.fromImage(aperture, {format: gl.RGBA, filter: gl.LINEAR}));
    const night = new LGraph();
    night.configure(apertureGraph);
    const bokeh = night.getNodeById(2);
    const nightPoints = [[0.20, 0.51], [0.62, 0.51], [0.83, 0.56], [0.70, 0.47]];
    function sampleNight(graph) {
        graph.runStep(1, true);
        return pixels(graph.getNodeById(4).getInputData(0), nightPoints);
    }
    bokeh.setProperty('alpha', 0);
    const maskedBlur = sampleNight(night);
    bokeh.setProperty('alpha', 0.14);
    const initialBokeh = sampleNight(night);
    bokeh.setProperty('size', 9);
    bokeh.setProperty('alpha', 0.22);
    night.getNodeById(7).setProperty('value', 0.75);
    const editedBokeh = sampleNight(night);
    const reopenedNight = new LGraph();
    reopenedNight.configure(JSON.parse(JSON.stringify(night.serialize())));
    const restoredBokeh = sampleNight(reopenedNight);
    const reopenedBokeh = reopenedNight.getNodeById(2);
    const authoredThreshold = reopenedBokeh.properties.threshold;
    gl.enable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ZERO);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_REVERSE_SUBTRACT);
    reopenedBokeh.onExecute();
    const stateRestored = gl.isEnabled(gl.BLEND) && gl.isEnabled(gl.DEPTH_TEST) &&
        gl.getParameter(gl.BLEND_SRC_RGB) === gl.SRC_ALPHA && gl.getParameter(gl.BLEND_DST_RGB) === gl.ONE_MINUS_SRC_ALPHA &&
        gl.getParameter(gl.BLEND_SRC_ALPHA) === gl.ONE && gl.getParameter(gl.BLEND_DST_ALPHA) === gl.ZERO &&
        gl.getParameter(gl.BLEND_EQUATION_ALPHA) === gl.FUNC_REVERSE_SUBTRACT;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.blendEquation(gl.FUNC_ADD);
    reopenedBokeh.addInput('Shape', 'Texture');
    reopenedNight.getNodeById(8).connect(0, reopenedBokeh, 4);
    reopenedBokeh.setProperty('shape', '');
    const linkedShape = sampleNight(reopenedNight);
    reopenedBokeh.setProperty('high_precision', true);
    reopenedNight.runStep(1, true);
    const highPrecision = reopenedNight.getNodeById(4).getInputData(0).type !== gl.UNSIGNED_BYTE;
    reopenedBokeh.disconnectInput(4);
    reopenedNight.runStep(1, true);
    const bypassBokeh = reopenedNight.getNodeById(4).getInputData(0) === reopenedNight.getNodeById(1).getOutputData(0);
    LS.RM.unregisterResource('hex-aperture');

    const signal = new LGraph();
    const signalPoints = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75]];
    function sampleSignal(graph) {
        graph.runStep(1, true);
        return pixels(graph.getNodeById(4).getInputData(0), signalPoints);
    }
    const previousScripts = LiteGraph.allow_scripts;
    let signalCanvas;
    try {
        LiteGraph.allow_scripts = false;
        signal.configure(canvasGraph);
        signal.runStep(1, true);
        const blocked = signal.getNodeById(4).getInputData(0) == null;
        LiteGraph.allow_scripts = true;
        const initial = sampleSignal(signal);
        const node = signal.getNodeById(2);
        signal.getNodeById(5).setProperty('value', 2);
        node.setProperty('clear', false);
        const retained = sampleSignal(signal);
        node.setProperty('clear', true);
        node.setProperty('code', node.properties.code.replace('#f2a64b', '#83db78'));
        const edited = sampleSignal(signal);
        const reopenedGraph = new LGraph();
        reopenedGraph.configure(JSON.parse(JSON.stringify(signal.serialize())));
        const reopened = sampleSignal(reopenedGraph);
        LiteGraph.allow_scripts = false;
        reopenedGraph.runStep(1, true);
        const revoked = reopenedGraph.getNodeById(4).getInputData(0) == null;
        signalCanvas = {initial, retained, edited, reopened, blocked, revoked};
    } finally { LiteGraph.allow_scripts = previousScripts; }

    const sign = new LGraph();
    const asset = new LS.Resource();
    asset.data = signCode;
    LS.RM.registerResource('signboard.js', asset);
    let serviceSign;
    try {
        LiteGraph.allow_scripts = false;
        sign.configure(signGraph);
        sign.runStep(1, true);
        const blocked = sign.getNodeById(4).getInputData(0) == null;
        LiteGraph.allow_scripts = true;
        const initial = sampleSignal(sign);
        sign.getNodeById(5).setProperty('value', 1);
        const linked = sampleSignal(sign);
        asset.data = asset.data.replace('#b24338', '#e5b442');
        const edited = sampleSignal(sign);
        const dependencies = {};
        sign.getNodeById(2).getResources(dependencies);
        const saved = JSON.parse(JSON.stringify(sign.serialize()));
        const savedAsset = new LS.Resource();
        savedAsset.data = asset.getDataToStore();
        LS.RM.unregisterResource('signboard.js');
        LS.RM.registerResource('signboard.js', savedAsset);
        const reopenedGraph = new LGraph();
        reopenedGraph.configure(saved);
        const reopened = sampleSignal(reopenedGraph);
        const reference = saved.nodes.find(({id}) => id === 2).properties;
        reopenedGraph.getNodeById(2).setProperty('filename', '');
        reopenedGraph.runStep(1, true);
        const unbound = reopenedGraph.getNodeById(4).getInputData(0) == null;
        reopenedGraph.getNodeById(2).setProperty('filename', 'signboard.js');
        const rebound = sampleSignal(reopenedGraph);
        LiteGraph.allow_scripts = false;
        reopenedGraph.runStep(1, true);
        const revoked = reopenedGraph.getNodeById(4).getInputData(0) == null;
        serviceSign = {initial, linked, edited, reopened, rebound, blocked, unbound, revoked, reference: reference.filename,
            embedded: 'code' in reference, exportedDependency: dependencies['signboard.js'] === true};
    } finally {
        LiteGraph.allow_scripts = previousScripts;
        LS.RM.unregisterResource('signboard.js');
    }

    const overlay = new LGraph();
    overlay.configure(viewportGraph);
    const framebuffer = new GL.Texture(64, 48, {format: gl.RGBA});
    const overlayPoints = [[0.08, 0.08], [0.20, 0.40], [0.35, 0.45], [0.47, 0.48], [0.50, 0.48], [0.66, 0.34]];
    let restoredState = true;
    const sampleOverlay = (graph) => {
        graph.getNodeById(2).onExecute();
        graph.getNodeById(5).onExecute();
        framebuffer.drawTo(() => {
            gl.disable(gl.BLEND);
            gl.disable(gl.DEPTH_TEST);
            gl.clearColor(0.08, 0.12, 0.2, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            graph.getNodeById(4).onExecute();
            const source = graph.getNodeById(2).getOutputData(0);
            source.bind(0);
            restoredState &&= gl.viewport_data[2] === 64 && gl.viewport_data[3] === 48 && !gl.isEnabled(gl.BLEND) &&
                !gl.isEnabled(gl.DEPTH_TEST) && gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER) === gl.LINEAR;
        });
        return pixels(framebuffer, overlayPoints);
    };
    const initialOverlay = sampleOverlay(overlay);
    const view = overlay.getNodeById(4);
    view.setProperty('viewport', [0.25, 0.25, 0.5, 0.5]);
    view.setProperty('additive', true);
    overlay.getNodeById(5).setProperty('value', 2);
    const addedOverlay = sampleOverlay(overlay);
    view.setProperty('disable_alpha', true);
    view.setProperty('filter', true);
    const filteredOverlay = sampleOverlay(overlay);
    view.setProperty('antialiasing', true);
    const editedOverlay = sampleOverlay(overlay);
    const revivedOverlay = new LGraph();
    revivedOverlay.configure(JSON.parse(JSON.stringify(overlay.serialize())));
    const reopenedOverlay = sampleOverlay(revivedOverlay);
    const signalOverlay = {initial: initialOverlay, added: addedOverlay, filtered: filteredOverlay, edited: editedOverlay,
        reopened: reopenedOverlay, restoredState, savedGamma: revivedOverlay.getNodeById(4).properties.gamma};
    framebuffer.delete();

    const getUserMedia = navigator.mediaDevices.getUserMedia;
    Function(webcamDriver)();
    const cameraState = window.cameraFixture;
    const camera = new LGraph();
    const freshCamera = new LGraph();
    const pendingCamera = new LGraph();
    const pollCamera = async (test) => {
        const end = performance.now() + 2500;
        while (!await test()) {
            if (performance.now() > end) throw new Error('Timed out waiting for the simulated camera');
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
    };
    const sampleCamera = async (graph) => {
        const webcam = graph.getNodeById(1);
        let texture;
        await pollCamera(() => {
            graph.runStep(1, true);
            texture = graph.getNodeById(4).getInputData(0);
            return !!texture && !!webcam.getOutputData(0);
        });
        return {
            pixels: pixels(texture), size: [texture.width, texture.height],
            dimensions: [webcam.getOutputData(1), webcam.getOutputData(2)],
            named: LS.RM.textures[':camera-feed'] === webcam.getOutputData(0)
        };
    };
    let cameraFeed;
    try {
        camera.configure(cameraGraph);
        const idle = cameraState.requests.length === 0;
        const initial = await sampleCamera(camera);
        cameraState.accent = true;
        let live;
        await pollCamera(async () => {
            live = await sampleCamera(camera);
            return live.pixels[1][0] > initial.pixels[1][0] + 50;
        });
        cameraState.accent = false;
        const webcam = camera.getNodeById(1);
        webcam.setProperty('facingMode', 'environment');
        const switched = cameraState.tracks[0].readyState === 'ended';
        const edited = await sampleCamera(camera);
        const saved = JSON.parse(JSON.stringify(camera.serialize()));
        camera.sendEventToAllNodes('onStop');
        const stopped = cameraState.tracks.every((track) => track.readyState === 'ended') && !LS.RM.textures[':camera-feed'];
        freshCamera.configure(saved);
        cameraState.denyNext = true;
        freshCamera.runStep(1, true);
        await pollCamera(() => freshCamera.getNodeById(1)._failed);
        const attempts = cameraState.requests.length;
        freshCamera.runStep(1, true);
        const denied = attempts === cameraState.requests.length && !freshCamera.getNodeById(4).getInputData(0);
        freshCamera.sendEventToAllNodes('onStop');
        const reopened = await sampleCamera(freshCamera);
        freshCamera.sendEventToAllNodes('onStop');
        pendingCamera.configure(saved);
        cameraState.holdNext = true;
        pendingCamera.runStep(1, true);
        await pollCamera(() => !!cameraState.release);
        pendingCamera.sendEventToAllNodes('onStop');
        cameraState.release();
        await pollCamera(() => cameraState.tracks.length === 4 && cameraState.tracks.every((track) => track.readyState === 'ended'));
        cameraFeed = {initial, live, edited, reopened, idle, switched, stopped, denied, cancelled: true,
            videoOnly: cameraState.requests.every(({audio}) => audio === false)};
    } finally {
        for (const graph of [camera, freshCamera, pendingCamera]) graph.sendEventToAllNodes('onStop');
        navigator.mediaDevices.getUserMedia = getUserMedia;
        delete window.cameraFixture;
    }

    const meterGraph = new LGraph();
    meterGraph.configure(histogramGraph);
    const selectedBins = [0, 64, 128, 192, 255];
    const sampleHistogram = (graph) => {
        graph.runStep(1, true);
        const node = graph.getNodeById(5);
        const numbers = node._bins;
        const totals = [0, 0, 0];
        for (let i = 0; i < numbers.length; i += 4) {
            for (let c = 0; c < 3; c++) totals[c] += numbers[i + c];
        }
        const image = graph.getNodeById(4).getInputData(0);
        const bins = selectedBins.map((index) => Array.from(numbers.slice(4 * index, 4 * index + 3)));
        const color = pixels(image, selectedBins.map((index) => [(index + 0.5) / 256, 0.5]));
        return {totals, bins, color, size: [image.width, image.height]};
    };
    const histogramPlot = new GL.Texture(128, 64, {format: gl.RGBA});
    function countPlot(node) {
        histogramPlot.drawTo(() => {
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            node.drawOverlay();
        });
        const data = histogramPlot.getPixels();
        let count = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] || data[i + 1] || data[i + 2]) count++;
        return count;
    }
    const initialHistogram = sampleHistogram(meterGraph);
    const initialPlot = countPlot(meterGraph.getNodeById(5));
    const histSource = meterGraph.getNodeById(1);
    histSource.setProperty('code', histSource.properties.code.replace('1.0, 0.751', '0.503, 0.751'));
    meterGraph.getNodeById(5).setProperty('scale', 0.006);
    const editedHistogram = sampleHistogram(meterGraph);
    const editedPlot = countPlot(meterGraph.getNodeById(5));
    const reopenedHistogram = new LGraph();
    reopenedHistogram.configure(JSON.parse(JSON.stringify(meterGraph.serialize())));
    const restoredHistogram = sampleHistogram(reopenedHistogram);
    const shown = reopenedHistogram.getNodeById(5);
    reopenedHistogram.getNodeById(7).setProperty('value', false);
    reopenedHistogram.runStep(1, true);
    const bypassHistogram = shown.getOutputData(0) === reopenedHistogram.getNodeById(1).getOutputData(0);
    const exposureHistogram = {initial: initialHistogram, edited: editedHistogram, reopened: restoredHistogram,
        overlayDrawn: initialPlot > 0, overlayChanged: editedPlot !== initialPlot,
        bypass: bypassHistogram, authoredEnabled: shown.properties.enabled, savedScale: shown.properties.scale};
    histogramPlot.delete();

    const tracking = new LGraph();
    tracking.configure(motionGraph);
    const trackPoints = [24, 31, 32, 40].map((x) => [(x + 0.5) / 64, 0.5]);
    const trackCamera = new LS.Camera();
    trackCamera.setOrthographic(-1, 1, -0.5, 0.5, 1, 11);
    const previousCamera = LS.Renderer._current_camera;
    const trackingSample = (graph, x, testedCamera = trackCamera) => {
        testedCamera.setEye([x, 0, 4]);
        testedCamera.setCenter([x, 0, 0]);
        graph.runStep(1, true);
        return pixels(graph.getNodeById(4).getInputData(0), trackPoints);
    };
    let cameraTracking;
    try {
        LS.Renderer._current_camera = trackCamera;
        const still = trackingSample(tracking, 0);
        const moving = trackingSample(tracking, 0.8);
        const settled = trackingSample(tracking, 0.8);
        trackingSample(tracking, 0);
        const node = tracking.getNodeById(5);
        node.setProperty('intensity', 0.8);
        node.setProperty('ghosting_mitigation', true);
        node.setProperty('ghosting_threshold', 0.08);
        node.setProperty('low_quality', true);
        node.setProperty('freeze_camera', true);
        const edited = trackingSample(tracking, 0.8);
        const frozen = trackingSample(tracking, 0.8);
        const reopenedGraph = new LGraph();
        reopenedGraph.configure(JSON.parse(JSON.stringify(tracking.serialize())));
        const reopenedStill = trackingSample(reopenedGraph, 0);
        const reopened = trackingSample(reopenedGraph, 0.8);
        reopenedGraph.getNodeById(5).setProperty('intensity', 0);
        const zero = trackingSample(reopenedGraph, 0.8);
        reopenedGraph.getNodeById(5).setProperty('enabled', false);
        trackingSample(reopenedGraph, 0.8);
        const bypass = reopenedGraph.getNodeById(5).getOutputData(0) === reopenedGraph.getNodeById(1).getOutputData(0);
        node.setProperty('intensity', 1);
        node.setProperty('freeze_camera', false);
        node.setProperty('ghosting_mitigation', false);
        const perspective = new LS.Camera();
        perspective.setPerspective(50, 2, 1, 11);
        perspective.final_aspect = 2;
        LS.Renderer._current_camera = perspective;
        const perspectiveStill = trackingSample(tracking, 0, perspective);
        const perspectiveMoving = trackingSample(tracking, 0.8, perspective);
        const perspectiveSettled = trackingSample(tracking, 0.8, perspective);
        cameraTracking = {still, moving, settled, edited, frozen, reopenedStill, reopened, zero, bypass,
            perspectiveStill, perspectiveMoving, perspectiveSettled};
    } finally { LS.Renderer._current_camera = previousCamera; }

    const reproj = new LGraph();
    reproj.configure(reprojectionGraph);
    const sourceCamera = new LS.Camera();
    const viewerCamera = new LS.Camera();
    for (const camera of [sourceCamera, viewerCamera]) {
        camera.setPerspective(50, 2, 1, 11);
        camera.final_aspect = 2;
        camera.setEye([0, 0, 4]);
        camera.setCenter([0, 0, 0]);
    }
    const cameraOutput = reproj.getNodeById(1);
    cameraOutput.addOutput('source camera', 'Camera');
    cameraOutput.connect(1, reproj.getNodeById(3), 2);
    const earlierLayers = LS.Renderer._current_layers_filter;
    const target = new GL.Texture(64, 32, {format: gl.RGBA});
    const reprojectionSample = (graph, x) => {
        viewerCamera.setEye([x, 0, 4]);
        viewerCamera.setCenter([x, 0, 0]);
        graph.getNodeById(1).onExecute();
        graph.getNodeById(1).setOutputData(1, sourceCamera);
        graph.getNodeById(2).onExecute();
        target.drawTo(() => {
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            graph.getNodeById(3).onExecute();
        });
        const data = target.getPixels();
        let covered = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] || data[i + 1] || data[i + 2]) covered++;
        return {covered, pixels: [4, 12, 20, 28, 36, 44, 52, 60].map((column) =>
            Array.from(data.slice((12 * 64 + column) * 4, (12 * 64 + column) * 4 + 4)))};
    };
    let depthParallax;
    try {
        LS.Renderer._current_camera = viewerCamera;
        LS.Renderer._current_layers_filter = 1;
        const points = reprojectionSample(reproj, 0);
        const node = reproj.getNodeById(3);
        node.setProperty('triangles', true);
        const surface = reprojectionSample(reproj, 0);
        node.setProperty('depth_is_linear', true);
        const edited = reprojectionSample(reproj, 0.5);
        const reopenedGraph = new LGraph();
        reopenedGraph.configure(JSON.parse(JSON.stringify(reproj.serialize())));
        const reopened = reprojectionSample(reopenedGraph, 0.5);
        const reopenedNode = reopenedGraph.getNodeById(3);
        reopenedNode.disconnectInput(0);
        const grayscale = reprojectionSample(reopenedGraph, 0.5);
        reopenedNode.setProperty('layers', 0);
        const hidden = reprojectionSample(reopenedGraph, 0.5).covered === 0;
        depthParallax = {points, surface, edited, reopened, grayscale, hidden};
    } finally {
        LS.Renderer._current_camera = previousCamera;
        LS.Renderer._current_layers_filter = earlierLayers;
        target.delete();
    }

    const occlusion = new LGraph();
    occlusion.configure(occlusionGraph);
    const occlusionNode = occlusion.getNodeById(2);
    const orthoOcclusion = new LS.Camera();
    orthoOcclusion.setOrthographic(-1, 1, -0.5, 0.5, 1, 11);
    const occlusionSample = (graph, camera = sourceCamera) => {
        LS.Renderer._current_camera = camera;
        graph.getNodeById(1).onExecute();
        graph.getNodeById(2).onExecute();
        const data = graph.getNodeById(2).getOutputData(0).getPixels();
        return [3, 13, 15, 16, 17, 20, 23, 31, 48, 53, 60].map(column => {
            const index = (16 * 64 + column) * 4;
            if (data[index] !== data[index + 1] || data[index] !== data[index + 2] || data[index + 3] !== 255)
                throw new Error('SSAO mask must be opaque grayscale');
            return data[index];
        });
    };
    const blendEnabled = gl.isEnabled(gl.BLEND);
    let recessedPanel;
    try {
        const initial = occlusionSample(occlusion);
        occlusionNode.setProperty('radius', 1.25);
        const narrow = occlusionSample(occlusion);
        occlusionNode.setProperty('intensity', 1.6);
        const edited = occlusionSample(occlusion);
        const graph = new LGraph();
        graph.configure(JSON.parse(JSON.stringify(occlusion.serialize())));
        const reopened = occlusionSample(graph);
        gl.enable(gl.BLEND);
        const orthographic = occlusionSample(graph, orthoOcclusion);
        const stateRestored = gl.isEnabled(gl.BLEND);
        const node = graph.getNodeById(2);
        node.setProperty('enabled', false);
        node.onExecute();
        const bypass = node.getOutputData(0) === GL.Texture.getWhiteTexture();
        recessedPanel = {initial, narrow, edited, reopened, orthographic, bypass, stateRestored};
        node.onStop();
    } finally {
        if (blendEnabled) gl.enable(gl.BLEND);
        else gl.disable(gl.BLEND);
        LS.Renderer._current_camera = previousCamera;
        occlusionNode.onStop();
    }

    const fog = new LGraph();
    fog.configure(volumetricGraph);
    const lightOutput = fog.getNodeById(1);
    lightOutput.addOutput('scene light', 'Light');
    lightOutput.connect(1, fog.getNodeById(3), 3);
    const fogScene = new LS.Scene();
    const caster = new LS.SceneNode('Hangar occluder');
    caster.transform.scaling = [0.8, 1, 0.5];
    caster.addComponent(new LS.Components.GeometricPrimitive({size: 1}));
    fogScene.root.addChild(caster);
    const fogSettings = new LS.RenderSettings();
    fogSettings.default_shadowmap_resolution = 128;
    const fogCamera = new LS.Camera();
    fogCamera.setPerspective(50, 2, 1, 11);
    fogCamera.setEye([0, 0, 4]);
    fogCamera.setCenter([0, 0, 0]);
    const lightAt = (type) => {
        const lightNode = new LS.SceneNode('Hangar light ' + type);
        lightNode.transform.setPosition(0, 0, -4);
        const light = new LS.Light();
        light.type = type;
        light.color = [230 / 255, 122 / 255, 46 / 255];
        light.use_target = true;
        light.target = [0, 0, 0];
        light.near = 0.5;
        light.far = 12;
        light.frustum_size = 8;
        light.angle_end = 60;
        light.angle = 48;
        light.cast_shadows = true;
        light._shadowmap.bias = 0;
        lightNode.addComponent(light);
        fogScene.root.addChild(lightNode);
        return light;
    };
    const sun = lightAt(LS.Light.DIRECTIONAL);
    const lamp = lightAt(LS.Light.SPOT);
    const fogSamples = (graph, light = sun) => {
        fogCamera.final_aspect = 2;
        LS.Renderer._current_camera = fogCamera;
        graph.getNodeById(1).onExecute();
        graph.getNodeById(1).setOutputData(1, light);
        graph.getNodeById(2).onExecute();
        graph.getNodeById(3).onExecute();
        const data = graph.getNodeById(3).getOutputData(0).getPixels();
        return [12, 31, 51].map(column => {
            const index = (16 * 64 + column) * 4;
            return Array.from(data.slice(index, index + 4));
        });
    };
    let hangarLight;
    try {
        LS.Renderer.render(fogScene, fogSettings, [fogCamera]);
        if (!sun._shadowmap._texture || !lamp._shadowmap._texture)
            throw new Error('Hangar Light requires rendered shadow maps');
        const initial = fogSamples(fog);
        const fogNode = fog.getNodeById(3);
        fogNode.setProperty('intensity', 19);
        fogNode.setProperty('attenuation', 1.25);
        const edited = fogSamples(fog);
        const graph = new LGraph();
        graph.configure(JSON.parse(JSON.stringify(fog.serialize())));
        const reopened = fogSamples(graph);
        const spot = fogSamples(graph, lamp);
        caster.flags.visible = false;
        LS.Renderer.render(fogScene, fogSettings, [fogCamera]);
        const clear = fogSamples(graph);
        const node = graph.getNodeById(3);
        node.setProperty('enabled', false);
        node.onExecute();
        const bypass = node.getOutputData(0) === graph.getNodeById(1).getOutputData(0);
        hangarLight = {initial, edited, reopened, spot, clear, bypass};
        node.onStop();
        fogNode.onStop();
    } finally {
        LS.Renderer._current_camera = previousCamera;
    }

    const stackGraph = new LGraph();
    stackGraph.configure(fxStackGraph);
    const stackNode = stackGraph.getNodeById(2);
    const tileAsset = LS.RM.textures['painted-tiles'];
    const lutAsset = LS.RM.textures['film-grade-test-lut'];
    LS.RM.textures['painted-tiles'] = source;
    LS.RM.textures['film-grade-test-lut'] = lut;
    const stackSample = (graph) => {
        graph.getNodeById(1).onExecute();
        graph.getNodeById(4).onExecute();
        graph.getNodeById(2).onExecute();
        const data = graph.getNodeById(2).getOutputData(0).getPixels();
        return [8, 21, 23, 32, 44, 49, 56].map(column => {
            const offset = (13 * 64 + column) * 4;
            return Array.from(data.slice(offset, offset + 4));
        });
    };
    let filmGradeStack;
    try {
        const initial = stackSample(stackGraph);
        const stack = stackNode._fx_stack;
        stack.moveFX(stack.fx[2], -1);
        const reordered = stackSample(stackGraph);
        stack.fx[3].image_alpha = 0.64;
        const edited = stackSample(stackGraph);
        const graph = new LGraph();
        graph.configure(JSON.parse(JSON.stringify(stackGraph.serialize())));
        const reopened = stackSample(graph);
        const node = graph.getNodeById(2);
        const intensity = graph.getNodeById(1);
        intensity.addOutput('blend amount', 'number');
        intensity.connect(1, node, 2);
        intensity.setOutputData(1, 0.5);
        const mixed = stackSample(graph);
        intensity.setOutputData(1, 0);
        node.onExecute();
        const bypass = node.getOutputData(0) === intensity.getOutputData(0);
        const authoredIntensity = node.properties.intensity;
        node.disconnectInput(2);
        node._fx_stack.apply_fxaa = true;
        const aa = stackSample(graph);
        const compiled = [];
        const blend = gl.isEnabled(gl.BLEND);
        let stateRestored;
        try {
            gl.enable(gl.BLEND);
            for (const name of Object.keys(LS.FXStack.available_fx)) {
                const fx = {name, image_texture: 'painted-tiles', warp_texture: 'painted-tiles', lut_texture: 'film-grade-test-lut'};
                node._fx_stack.configure({fx: [fx], apply_fxaa: false});
                stackSample(graph);
                if (node._passes.length !== 1) throw new Error('Did not compile FX Stack effect ' + name);
                compiled.push(name);
            }
            stateRestored = gl.isEnabled(gl.BLEND);
        } finally {
            if (blend) gl.enable(gl.BLEND);
            else gl.disable(gl.BLEND);
            node.onStop();
        }
        filmGradeStack = {initial, reordered, edited, reopened, mixed, aa, compiled, bypass, authoredIntensity, stateRestored};
    } finally {
        if (tileAsset) LS.RM.textures['painted-tiles'] = tileAsset;
        else delete LS.RM.textures['painted-tiles'];
        if (lutAsset) LS.RM.textures['film-grade-test-lut'] = lutAsset;
        else delete LS.RM.textures['film-grade-test-lut'];
        stackNode.onStop();
    }

    let calibrationSwatches = {supported: false};
    if (LiteGraph.registered_node_types['texture/minmax']) {
        const chart = new LGraph();
        chart.configure(minMaxGraph);
        const sampleChart = (graph) => {
            graph.runStep(1, true);
            const reduction = graph.getNodeById(3);
            const values = [0, 1, 2].map((slot) => Array.from(reduction.getOutputData(slot)));
            const pixels = graph.getNodeById(2).getOutputData(0).getPixels();
            return {values, pixels: [8, 24, 40].map((x) => Array.from(pixels.slice(x * 4, x * 4 + 4)))};
        };
        const initial = sampleChart(chart);
        const shader = chart.getNodeById(1);
        shader.setProperty('width', 9);
        shader.setProperty('code', shader.properties.code.replace('246.0', '154.0'));
        const edited = sampleChart(chart);
        const graph = new LGraph();
        graph.configure(JSON.parse(JSON.stringify(chart.serialize())));
        const reopened = sampleChart(graph);
        const producer = graph.getNodeById(1);
        producer.setProperty('width', 1);
        producer.setProperty('height', 1);
        producer.setProperty('precision', 4);
        producer.setProperty('code', 'precision highp float; void main() { gl_FragColor = vec4(1.25,-0.25,0.5,0.75); }');
        const singlePixel = sampleChart(graph);
        const node = graph.getNodeById(3);
        const previousBlend = gl.isEnabled(gl.BLEND);
        gl.enable(gl.BLEND);
        node.onExecute();
        const stateRestored = gl.isEnabled(gl.BLEND);
        if (!previousBlend) gl.disable(gl.BLEND);
        node.disconnectInput(0);
        node.onExecute();
        const disconnected = [0, 1, 2].every((slot) => node.getOutputData(slot) == null);
        node.onStop();
        chart.getNodeById(3).onStop();
        calibrationSwatches = {supported: true, initial, edited, reopened, singlePixel, stateRestored, disconnected};
    }

    return { blended, passedThrough, edited, transform: { initial, flipped },
        warpedChannels: { initial: beforeWarp, clamped, repeated },
        grading: { initial: beforeGrading, edited: grade() },
        keyedOutline: { initial: beforeOutline, edited: softenedOutline, reopened: renderOutline(reopened) },
        automaticExposure: { frames: meter, reopened: meterFrame(reopenedMeter).color },
        downsample: { initial: beforeDownsample, edited: afterDownsample, reopened: restoredDownsample, thin, bypass, samplerPreserved },
        upload: { initial: beforeUpload, edited: editedUpload, reopened: restoredUpload, invalidCleared },
        curves: { initial: initialCurve, edited: editedCurve, reopened: reopenedCurve },
        lensAndPaint: { initial: initialEffect, distorted, painted, reopened: renderedEffects, bypass: bypassEffects },
        ink: { initial: initialInk, edited: editedInk, reopened: sampleInk(reopenedInk) },
        noise: { initial: initialNoise, offset: offsetNoise, edited: editedNoise, reopened: sampleGraphTexture(reopenedNoise), unchangedDraws },
        cubemap: { initial: initialProjection, edited: editedProjection, reopened: reopenedProjection, disconnected },
        depth: { initial: initialDepth, edited: editedDepth, reopened: sampleDepth(reopenedDepth) },
        glow: { initial: initialGlow, edited: editedGlow, reopened: restoredGlow, bypass: bypassGlow },
        banner: {initial: initialBanner, edited: editedBanner, reopened: restoredBanner},
        retroLens: {initial: initialRetro, warped: warpedRetro, blurred: blurredRetro, edited: editedRetro,
            reopened: restoredRetro, authoredAberration, safeReuse: safeReuseRetro, bypass: bypassRetro},
        filmLab: {source: filmSource, halftone, pixelate, lowpalette, grain, nextGrain, gamma, reopened: restoredFilm,
            authoredFrequency, safeReuse: safeReuseFilm, fallback: fallbackFilm, zeroGamma, bypass: bypassFilm},
        nightAperture: {maskedBlur, initial: initialBokeh, edited: editedBokeh, reopened: restoredBokeh,
            authoredThreshold, linkedShape, highPrecision, bypass: bypassBokeh, stateRestored},
        signalCanvas, serviceSign, signalOverlay, cameraFeed, exposureHistogram, cameraTracking, depthParallax, recessedPanel, hangarLight, filmGradeStack, calibrationSwatches,
        encode: { initial: initialEncode, edited: editedEncode, reopened: restoredEncode, byName, bypass: bypassEncode,
            atlasPreserved: atlasSampling().every((value, i) => value === expectedAtlas[i]) } };
}
