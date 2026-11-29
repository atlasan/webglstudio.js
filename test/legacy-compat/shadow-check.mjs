export function sampleAnimatedShadow(scene, frame, render) {
    const readStrip = (offset, color) => [-0.75, -0.25, 0.25, 0.75].map(x => {
        const pixel = new Uint8Array(4);
        const column = Math.floor((offset + (0.5 + x / 3) * 0.5) * gl.drawingBufferWidth);
        gl.readPixels(column, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return color ? pixel[1] - pixel[0] : pixel[0];
    });
    const now = performance.now, rand = Math.random, sceneTime = scene._time;
    const changeAfterShadow = () => {
        performance.now = () => 925;
        Math.random = () => 0.99;
        if (frame.sceneTime !== undefined) scene._time = frame.sceneTime + 0.5;
    };
    performance.now = () => frame.time;
    Math.random = () => frame.random;
    if (frame.sceneTime !== undefined) scene._time = frame.sceneTime;
    LEvent.bind(scene, LS.EVENT.AFTER_VISIBILITY, changeAfterShadow);
    try {
        render();
        return {shadow: readStrip(0, false), color: readStrip(0.5, true)};
    } finally {
        LEvent.unbind(scene, LS.EVENT.AFTER_VISIBILITY, changeAfterShadow);
        performance.now = now;
        Math.random = rand;
        scene._time = sceneTime;
    }
}

export function summarizeShadow({shadow, color}) {
    const lit = Math.max(...shadow);
    return {shadow: shadow.map(pixel => lit - pixel > 20), color};
}

export async function checkGraphShadow(animated = false, sampleAnimated, example, summarize) {
    const portable = example?.portable;
    const name = example?.name ?? (animated ? 'animated-screen.GRAPH.json' : 'perforated-screen.GRAPH.json');
    const response = await fetch('fixtures/' + name);
    if (!response.ok) throw new Error('Could not load the cutout fixture');
    const graph = new LS.GraphCode(await response.json());
    LS.RM.registerResource(name, graph);
    const scene = portable ? LS.GlobalScene : new LS.Scene();
    if (portable) scene.clear();
    const settings = new LS.RenderSettings();
    settings.default_shadowmap_resolution = 128;
    settings.render_helpers = settings.render_gui = false;
    if (portable) {
        scene.root.removeComponent(scene.root.getComponent(LS.Camera));
        scene.root.removeComponent(scene.root.getComponent(LS.Light));
        scene.info.render_settings = settings;
    }
    const camera = new LS.Camera();
    camera.setOrthographic(-1.5, 1.5, -1.5, 1.5, 0.5, 10);
    camera.setEye([0, 0, 4]);
    camera.setCenter([0, 0, 0]);
    camera.layers = 1;
    const quad = (name, material, z, size, layers) => {
        const node = new LS.SceneNode(name);
        node.layers = layers;
        node.transform.setPosition(0, 0, z);
        node.addComponent(new LS.Components.GeometricPrimitive({geometry: LS.Components.GeometricPrimitive.QUAD, size}));
        node.material = material;
        scene.root.addChild(node);
        return node;
    };
    const caster = quad(portable ? 'Legacy graph fixture' : 'Screen', new LS.GraphMaterial({filename: name}), 0, 2, 2);
    const receivingMaterial = new LS.StandardMaterial({color: [1, 1, 1]});
    receivingMaterial.flags.cast_shadows = false;
    quad('Receiver', receivingMaterial, -1, 3, 1);

    const lightNode = new LS.SceneNode('Screen light');
    lightNode.transform.setPosition(0, 0, 4);
    const light = new LS.Light();
    light.type = LS.Light.DIRECTIONAL;
    light.use_target = true;
    light.target = [0, 0, 0];
    light.near = 0.5;
    light.far = 10;
    light.frustum_size = 4;
    light.cast_shadows = true;
    light._shadowmap.layers = 2;
    light._shadowmap.resolution = 128;
    light._shadowmap.reverse_faces = false;
    light._shadowmap.linear_filter = false;
    lightNode.addComponent(light);
    scene.root.addChild(lightNode);

    function readPixels() {
        return [-0.75, -0.25, 0.25, 0.75].map(x => {
            const pixel = new Uint8Array(4);
            const column = Math.floor((0.5 + x / 3) * gl.drawingBufferWidth);
            gl.readPixels(column, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            return pixel[0];
        });
    }
    function sample() {
        LS.Renderer.render(scene, settings, [camera]);
        return readPixels();
    }
    function reopen() {
        const stored = JSON.parse(JSON.stringify(caster.material.serialize()));
        const graphCopy = new LS.GraphCode(JSON.parse(caster.material.graphcode.getDataToStore()));
        LS.RM.registerResource(name, graphCopy);
        caster.material = new LS.GraphMaterial(stored);
        return graphCopy;
    }
    function stages() {
        const first = sample();
        const initial = sample();
        const initialUniform = caster.material._uniforms.u_opening;
        if (!light._shadowmap._texture) throw new Error('No shadow map was produced');
        caster.material.setProperty('opening', 0.75);
        const edited = sample();
        const graphCopy = reopen();
        const reopened = sample();
        const materialOverride = caster.material.getProperty('opening');
        const graphDefault = graphCopy.getProperty('opening').value;
        caster.material.setProperty('opening', 0.5);
        return {first, initial, initialUniform, edited, reopened, materialOverride, graphDefault};
    }
    if (animated) {
        const cameraSettings = camera.serialize();
        delete cameraSettings.uid;
        const colorCamera = new LS.Camera(cameraSettings);
        camera.viewport = [0, 0, 0.5, 1];
        colorCamera.viewport = [0.5, 0, 0.5, 1];
        colorCamera.layers = 3;
        const capture = (time, random, sceneTime) => sampleAnimated(scene, {time, random, sceneTime},
            () => LS.Renderer.render(scene, settings, [camera, colorCamera]));
        if (portable) {
            for (const [cameraName, component] of [['Shadow receiver view', camera], ['Shadow color view', colorCamera]]) {
                const node = new LS.SceneNode(cameraName);
                node.addComponent(component);
                scene.root.addChild(node);
                component.lookAt([0, 0, 4], [0, 0, 0], [0, 1, 0]);
            }
            const sample = (frame) => {
                const observed = summarize(capture(frame.time, frame.random, frame.sceneTime));
                const expected = {shadow: frame.shadow, color: frame.color};
                if (JSON.stringify(observed) !== JSON.stringify(expected))
                    throw new Error(`Shadow frame at ${frame.time} ms: expected ${JSON.stringify(expected)}, got ${JSON.stringify(observed)}`);
                return observed;
            };
            const initial = sample(portable.initial);
            const frames = portable.frames.map(sample);
            const steps = portable.edits.map(({uniform, node, property, value, pixels}) => {
                if (uniform) {
                    if (!caster.material.setProperty(uniform, value)) throw new Error(`Unknown shadow material uniform ${uniform}`);
                } else {
                    const target = graph.graph.getNodeById(node);
                    if (!target?.properties || !Object.hasOwn(target.properties, property))
                        throw new Error(`Unknown shadow graph property ${node}.${property}`);
                    target.setProperty(property, value);
                    graph.graph._version++;
                }
                return sample(pixels);
            });
            const edited = steps.at(-1);
            reopen();
            const reopened = sample(portable.edited);
            return {initial, frames, steps, edited, reopened};
        }
        const first = capture(150, 0.5);
        const timeChanged = capture(400, 0.5);
        const randomLow = capture(240, 0.125);
        const randomHigh = capture(240, 0.875);
        caster.material.setProperty('opening', 0.75);
        const edited = capture(150, 0.5);
        const graphCopy = reopen();
        const reopened = capture(150, 0.5);
        return {first, timeChanged, randomLow, randomHigh, edited, reopened,
            materialOverride: caster.material.getProperty('opening'), graphDefault: graphCopy.getProperty('opening').value};
    }
    const depth = stages();
    const previous = LS.Shadowmap.use_shadowmap_depth_texture;
    let packed;
    try {
        LS.Shadowmap.use_shadowmap_depth_texture = false;
        light._shadowmap.release();
        packed = stages();
        if (light._shadowmap._texture.format !== gl.RGBA) throw new Error('Expected an RGBA shadow map');
    } finally {
        LS.Shadowmap.use_shadowmap_depth_texture = previous;
    }
    return {depth, packed};
}
