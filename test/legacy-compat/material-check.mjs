export function sampleCoverage(frame, render) {
    const now = performance.now, rand = Math.random;
    performance.now = () => frame.time;
    Math.random = () => frame.random;
    try {
        render();
        const pixels = new Uint8Array(8 * 8 * 4);
        gl.readPixels((gl.drawingBufferWidth >> 1) - 4, (gl.drawingBufferHeight >> 1) - 4, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const [green, blue] = frame.match;
        const reds = [];
        for (let i = 0; i < pixels.length; i += 4)
            if (Math.abs(pixels[i + 1] - green) <= 1 && Math.abs(pixels[i + 2] - blue) <= 1) reds.push(pixels[i]);
        return {covered: reds.length, green, blue, reds};
    } finally {
        performance.now = now;
        Math.random = rand;
    }
}

export function sampleViewportCenter([x, y, width, height]) {
    const pixel = new Uint8Array(4);
    gl.readPixels(Math.floor((x + width / 2) * gl.drawingBufferWidth),
        Math.floor((y + height / 2) * gl.drawingBufferHeight), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return Array.from(pixel);
}

export function sampleMaterialSurface() {
    return [-0.09, 0.09].map((offset) => {
        const pixel = new Uint8Array(4);
        const x = (gl.drawingBufferWidth >> 1) + Math.round(offset * gl.drawingBufferHeight);
        gl.readPixels(x, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return Array.from(pixel);
    });
}

export async function checkSkyboxShader() {
    const path = 'fixtures/legacy-skybox.glsl';
    const previousPath = LS.RM.path;
    LS.RM.setPath('.');
    try {
        const load = () => new Promise((resolve, reject) =>
            LS.RM.load(path, null, resolve, false, () => reject(new Error('Could not load the original Skybox shader'))));
        const code = await load();
        if (code.code !== LS.ShaderCode.examples.skybox) throw new Error('The fixture must use the stock Skybox source');
        if (!(code.getShader('color') instanceof GL.Shader)) {
            const previous = LS.catch_exceptions;
            LS.catch_exceptions = false;
            try {new LS.ShaderCode(code.code);}
            catch (error) {throw new Error(String(error));}
            finally {LS.catch_exceptions = previous;}
            throw new Error('The stock Skybox template did not compile');
        }
        const response = await fetch('fixtures/legacy-scene.json');
        if (!response.ok) throw new Error('Could not load the material preview scene');
        const scene = LS.GlobalScene;
        scene.clear();
        scene.configure(await response.json());
        const plane = scene.getNode('Legacy graph fixture');
        plane.removeComponent(plane.getComponent(LS.Components.FXGraphComponent));
        const primitive = plane.getComponent(LS.Components.GeometricPrimitive);
        primitive.geometry = LS.Components.GeometricPrimitive.QUAD;
        primitive.size = 2;
        plane.transform.rotateX(Math.PI / 6);
        plane.material = new LS.ShaderMaterial({shader: path});
        const settings = new LS.RenderSettings({render_helpers: false});
        function draw() {
            const camera = scene.root.getComponent(LS.Camera);
            camera.setEye([0, 0, 4]);
            const material = scene.getNode('Legacy graph fixture').material;
            if (material.render_state.cull_face || material.render_state.depth_test || !material.flags.ignore_frustum || material.enableLights) {
                throw new Error('Skybox render settings were not applied');
            }
            LS.Renderer.render(scene, settings, [camera]);
            const pixel = new Uint8Array(4);
            gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            return Array.from(pixel);
        }
        const initial = draw();
        if (!plane.material.setProperty('ground_color', [0.875, 0.5, 0.5])) throw new Error('Could not edit ground color');
        const edited = draw();
        const saved = JSON.parse(JSON.stringify(scene.serialize()));
        LS.RM.unregisterResource(path);
        const reopenedCode = await load();
        if (reopenedCode === code) throw new Error('The Skybox resource was not reloaded');
        scene.clear();
        scene.configure(saved);
        return {initial, edited, reopened: draw()};
    } finally {
        LS.RM.setPath(previousPath);
    }
}

export async function checkPlanarReflection(useGraph = false) {
    const path = 'fixtures/planar-foil.glsl';
    const graphPath = 'fixtures/planar-reflection.GRAPH.json';
    const previous = LS.RM.path;
    const dumpShaderError = LS.Shaders.dumpShaderError;
    let compileError = '';
    LS.Shaders.dumpShaderError = (name, error) => { compileError = String(error); };
    LS.RM.setPath('.');
    try {
        const load = (resource = path) => new Promise((resolve, reject) => LS.RM.load(resource, null, resolve, false, reject));
        const code = await load();
        if (useGraph) await load(graphPath);
        if (!(code.getShader('color') instanceof GL.Shader)) throw new Error('The foil color pass did not compile: ' + compileError);
        const scene = LS.GlobalScene;
        scene.clear();
        scene.configure(await (await fetch('fixtures/legacy-scene.json')).json());
        const foil = scene.getNode('Legacy graph fixture');
        foil.removeComponent(foil.getComponent(LS.Components.FXGraphComponent));
        const primitive = foil.getComponent(LS.Components.GeometricPrimitive);
        primitive.geometry = useGraph ? LS.Components.GeometricPrimitive.QUAD : LS.Components.GeometricPrimitive.PLANE;
        primitive.size = 2;
        if (useGraph) foil.material = new LS.GraphMaterial({filename: graphPath});
        else {
            foil.transform.rotateX(Math.PI / 2);
            foil.material = new LS.ShaderMaterial({shader: path});
            foil.material.color.set([0.25, 0.125, 0.0625]);
        }
        const badge = new LS.SceneNode('Reflection badge');
        badge.transform.setPosition(0, 0, 1);
        badge.transform.rotateY(Math.PI);
        badge.addComponent(new LS.Components.GeometricPrimitive({geometry: LS.Components.GeometricPrimitive.QUAD, size: 0.75}));
        badge.material = new LS.ShaderMaterial({shader: path});
        badge.material.color.set([0.125, 0.75, 0.5]);
        badge.material.setProperty('Reflectivity', 0);
        scene.root.addChild(badge);
        const settings = new LS.RenderSettings({render_helpers: false});
        function draw() {
            const camera = scene.root.getComponent(LS.Camera);
            camera.setEye([0, 0, 4]);
            camera.background_color = [0, 0, 0, 1];
            LS.Renderer.render(scene, settings, [camera]);
            const pixel = new Uint8Array(4);
            gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            return Array.from(pixel);
        }
        const environment = draw();
        if (!useGraph) {
            foil.material.setProperty('Reflectivity', 0);
            const base = draw();
            if (base[0] < 50) throw new Error(`The foil base was not drawn: ${base}. ${compileError}`);
            foil.material.setProperty('Reflectivity', 1);
        }
        const reflector = new LS.Components.RealtimeReflector({texture_size: useGraph ? 256 : 128, clip_offset: 0.01, skip_if_node_not_visible: false});
        foil.addComponent(reflector);
        const initial = draw();
        if (compileError) throw new Error(compileError);
        badge.transform.setPosition(2, 0, 1);
        const moved = draw();
        badge.transform.setPosition(0, 0, 1);
        if (useGraph) {
            const target = Object.values(reflector._textures)[0];
            if (target?.width !== 128) throw new Error('The graph did not set the capture resolution');
            foil.material.setProperty('reflection_shift', [2, 0]);
        } else foil.material.setProperty('Reflectivity', 0.5);
        const edited = draw();
        const saved = JSON.parse(JSON.stringify(scene.serialize()));
        LS.RM.unregisterResource(path);
        await load();
        if (useGraph) {
            LS.RM.unregisterResource(graphPath);
            await load(graphPath);
        }
        scene.clear();
        scene.configure(saved);
        const reopened = draw();
        if (useGraph) {
            const reopenedGraph = scene.getNode('Legacy graph fixture').material;
            const distortion = Array.from(reopenedGraph.getProperty('reflection_shift'));
            if (distortion[0] !== 2 || distortion[1] !== 0) throw new Error('The saved graph lost its distortion setting');
            reopenedGraph.setProperty('reflection_shift', [0, 0]);
            if (draw().some((value, index) => value !== initial[index])) throw new Error('The reopened graph did not rebuild its live reflection');
        }
        return {environment, initial, moved, edited, reopened};
    } finally {
        LS.Shaders.dumpShaderError = dumpShaderError;
        LS.RM.setPath(previous);
    }
}

export async function checkLegacyEvents(name, kind) {
    const path = 'fixtures/' + name + '.glsl';
    const dependency = 'legacy-marker-utils.glsl';
    const points = kind === 'points';
    const stock = kind.startsWith('stock-');
    const previous = LS.RM.path;
    LS.RM.setPath('.');
    try {
        const load = (resource = path) => new Promise((resolve, reject) => LS.RM.load(resource, null, resolve, false, reject));
        const loadDependency = async () => {
            const response = await fetch('fixtures/' + dependency);
            if (!response.ok) throw new Error('Missing ShaderCode include fixture');
            LS.RM.registerResource(dependency, new LS.ShaderCode(await response.text()));
        };
        if (kind === 'picking') await loadDependency();
        const shader = await load();
        if (!shader.getShader('color')) throw new Error('Could not compile ' + name);
        if (stock && shader.code !== LS.ShaderCode.examples[kind.slice(6).replace('-', '_')])
            throw new Error('Stock ShaderCode fixture drifted: ' + kind);
        if (kind === 'stock-textured') await load('fixtures/stock-template-swatch.png');
        const scene = LS.GlobalScene;
        scene.clear();
        scene.configure(await (await fetch('fixtures/legacy-scene.json')).json());
        const node = scene.getNode('Legacy graph fixture');
        node.removeComponent(node.getComponent(LS.Components.FXGraphComponent));
        const mesh = node.getComponent(LS.Components.GeometricPrimitive);
        if (points) {
            node.removeComponent(mesh);
            const cloud = new LS.Components.PointCloud({size: 0.15, use_perspective: true, use_node_material: true, serialize_points: true});
            cloud.addPoint([0, 0, 0]);
            node.addComponent(cloud);
        } else {
            mesh.geometry = LS.Components.GeometricPrimitive.QUAD;
            mesh.size = 2;
            if (kind === 'fog')
                scene.root.addComponent(new LS.Components.FogFX({start: 2, end: 6, density: 0.2, color: [0, 1, 0], type: 2}));
            if (kind === 'probe') {
                scene.info.irradiance = Array(27).fill(0);
                scene.info.irradiance.splice(0, 3, 1, 2, 1.5);
                scene.info.irradiance.splice(6, 3, 0.5, 0.25, 0.125);
            }
            if (kind === 'shadows') {
                const blocker = new LS.SceneNode('Shadow variant blocker');
                blocker.layers = 2;
                blocker.transform.setPosition(0, 0, 1);
                blocker.addComponent(new LS.Components.GeometricPrimitive({geometry: LS.Components.GeometricPrimitive.QUAD, size: 0.75}));
                scene.root.addChild(blocker);
            }
        }
        node.material = new LS.ShaderMaterial({shader: path});
        if (stock) node.material.color.set([0.75, 0.5, 0.25]);
        if (kind === 'stock-textured' && !node.material.setProperty('Texture', 'fixtures/stock-template-swatch.png'))
            throw new Error('Could not bind the stock shader texture');
        const settings = new LS.RenderSettings({render_helpers: false});
        function draw() {
            const camera = scene.root.getComponent(LS.Camera);
            camera.fov = 45;
            camera.setEye([0, 0, 4]);
            camera.background_color = [0, 0, 0, 1];
            camera.layers = 1;
            const light = scene.root.getComponent(LS.Light);
            if (kind === 'shadows') {
                light.type = LS.Light.DIRECTIONAL;
                light.position = [0, 0, 4];
                light.target = [0, 0, 0];
                light.cast_shadows = true;
                light.frustum_size = 5;
                light._shadowmap.layers = 2;
                light._shadowmap.resolution = 32;
                light._shadowmap.reverse_faces = false;
                light._shadowmap.linear_filter = false;
            } else light.enabled = false;
            LS.Renderer.render(scene, settings, [camera]);
            const x = gl.drawingBufferWidth >> 1;
            const y = gl.drawingBufferHeight >> 1;
            const pixels = (points ? [0, 0.02, 0.08] : [0]).map((offset) => {
                const pixel = new Uint8Array(4);
                gl.readPixels(x + Math.floor(offset * gl.drawingBufferHeight), y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                return Array.from(pixel);
            });
            if (kind === 'fog') {
                const fog = scene.root.getComponent(LS.Components.FogFX);
                const saved = {type: fog.type, start: fog.start, density: fog.density};
                try {
                    const curves = [{type: 1, start: 2, density: 0.2}, {type: 3, start: 0, density: 0.1}].map((options) => {
                        Object.assign(fog, options);
                        LS.Renderer.render(scene, settings, [camera]);
                        const pixel = new Uint8Array(4);
                        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                        return Array.from(pixel);
                    });
                    return {pixels, curves};
                } finally {
                    Object.assign(fog, saved);
                }
            }
            if (kind === 'picking') {
                const node = scene.getNode('Legacy graph fixture');
                const helpers = EditorView.render_helpers;
                let picked;
                EditorView.render_helpers = false;
                try {
                    picked = [-0.15, 0, 0.15, 0.32].map((offset) =>
                        LS.Picking.getNodeAtCanvasPosition(x + Math.floor(offset * gl.drawingBufferHeight), y, camera, 1, scene) === node);
                } finally {
                    EditorView.render_helpers = helpers;
                }
                return {pixels, picked};
            }
            if (kind === 'shadows') {
                const radius = Math.floor(gl.drawingBufferHeight * 0.22);
                const row = new Uint8Array(radius * 8);
                gl.readPixels(x - radius, y, radius * 2, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
                const floor = pixels[0][0];
                const softEdge = row.some((value, index) => index % 4 === 1 && value > floor + 2 && value < 220 &&
                    (row[index - 1] === floor || row[index - 1] >= 222));
                return {pixels, softEdge};
            }
            return {pixels};
        }
        const initial = draw();
        if (stock) node.material.color[0] = 0.25;
        else if (!node.material.setProperty('Signal', kind === 'shadows' ? 0.25 : 0.3)) throw new Error('Could not edit Signal');
        const edited = draw();
        const saved = JSON.parse(JSON.stringify(scene.serialize()));
        LS.RM.unregisterResource(path);
        if (kind === 'picking') {
            LS.RM.unregisterResource(dependency);
            await loadDependency();
        }
        await load();
        scene.clear();
        scene.configure(saved);
        return {initial, edited, reopened: draw()};
    } finally {
        LS.RM.setPath(previous);
    }
}

export async function checkLegacyLighting() {
    const path = 'fixtures/legacy-light-and-deformers.glsl';
    const stencilPath = 'fixtures/shadow-stencil.glsl';
    const directPath = 'fixtures/direct-shadow-tint.glsl';
    const previous = LS.RM.path;
    LS.RM.setPath('.');
    try {
        const load = (resource) => new Promise((resolve, reject) => LS.RM.load(resource, null, resolve, false, reject));
        const code = await load(path);
        if (code.code !== LS.ShaderCode.examples.light_and_deformers || !(code.getShader('color') instanceof GL.Shader)) {
            throw new Error('The stock Light and Deformers shader did not compile');
        }
        const scene = LS.GlobalScene;
        scene.clear();
        scene.configure(await (await fetch('fixtures/legacy-scene.json')).json());
        const plane = scene.getNode('Legacy graph fixture');
        plane.removeComponent(plane.getComponent(LS.Components.FXGraphComponent));
        const primitive = plane.getComponent(LS.Components.GeometricPrimitive);
        primitive.geometry = LS.Components.GeometricPrimitive.QUAD;
        primitive.size = 2;
        plane.material = new LS.ShaderMaterial({shader: path});
        const settings = new LS.RenderSettings({render_helpers: false});
        function draw(useShadows = true) {
            const camera = scene.root.getComponent(LS.Camera);
            camera.setEye([0, 0, 4]);
            camera.layers = 1;
            camera.background_color = [0, 0, 0, 1];
            scene.info.ambient_color = [0.125, 0.125, 0.125];
            const light = scene.root.getComponent(LS.Light);
            light.type = LS.Light.DIRECTIONAL;
            light.position = [0, 0, 4];
            light.target = [0, 0, 0];
            light.intensity = 0.25;
            if (scene.getNode('Legacy blocker')) {
                light.cast_shadows = useShadows;
                light.frustum_size = 10;
                light._shadowmap.layers = 2;
                light._shadowmap.resolution = 128;
                light._shadowmap.reverse_faces = false;
                light._shadowmap.linear_filter = false;
            }
            LS.Renderer.render(scene, settings, [camera]);
            const pixel = new Uint8Array(4);
            gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            return Array.from(pixel);
        }
        const initial = draw();
        plane.material.color[0] = 0.5;
        const edited = draw();
        const blocker = new LS.SceneNode('Legacy blocker');
        blocker.layers = 2;
        blocker.transform.setPosition(0, 0, 1);
        blocker.addComponent(new LS.Components.GeometricPrimitive({geometry: LS.Components.GeometricPrimitive.QUAD, size: 0.75}));
        blocker.material = new LS.StandardMaterial();
        scene.root.addChild(blocker);
        const blocked = draw();
        blocker.transform.setPosition(2, 0, 1);
        const moved = draw();
        const stencilCode = await load(stencilPath);
        if (!(stencilCode.getShader('shadow') instanceof GL.Shader)) throw new Error('The stencil shadow pass did not compile');
        blocker.transform.setPosition(0, 0, 1);
        blocker.material = new LS.ShaderMaterial({shader: stencilPath});
        const stencil = {initial: draw()};
        blocker.material.setProperty('Shadow shift', 2);
        stencil.shifted = draw();
        blocker.material.setProperty('Shadow shift', 0);
        blocker.material.setProperty('Cutout', 0.75);
        stencil.cut = draw();
        const saved = JSON.parse(JSON.stringify(scene.serialize()));
        LS.RM.unregisterResource(path);
        LS.RM.unregisterResource(stencilPath);
        await Promise.all([load(path), load(stencilPath)]);
        scene.clear();
        scene.configure(saved);
        const reopened = draw();
        stencil.reopened = reopened;
        const restored = scene.getNode('Legacy blocker').material;
        if (restored.getProperty('Cutout') !== 0.75) throw new Error('The saved stencil lost its cutout setting');
        restored.setProperty('Cutout', 0.25);
        stencil.restored = draw();
        await load(directPath);
        const receiver = scene.getNode('Legacy graph fixture');
        receiver.material = new LS.ShaderMaterial({shader: directPath});
        const directShadow = {initial: draw(), disabled: draw(false)};
        receiver.material.setProperty('Shadow floor', 0.25);
        directShadow.edited = draw();
        receiver.material.setProperty('Shadow offset', 1);
        directShadow.offset = draw();
        receiver.material.setProperty('Shadow offset', 0);
        const tintedScene = JSON.parse(JSON.stringify(scene.serialize()));
        LS.RM.unregisterResource(directPath);
        await load(directPath);
        scene.clear();
        scene.configure(tintedScene);
        directShadow.reopened = draw();
        return {initial, edited, reopened, shadow: {blocked, moved, reopened}, stencil, directShadow};
    } finally {
        LS.RM.setPath(previous);
    }
}

export async function checkStandaloneShader(sample) {
    const shader = 'fixtures/canvas-weave.glsl';
    const texture = 'fixtures/painted-tiles.png';
    async function load(path) {
        const resource = await new Promise((resolve, reject) => {
            LS.RM.load(path, null, resolve, false, () => reject(new Error(`Could not load ${path}`)));
        });
        if (!resource) throw new Error(`Missing shader resource ${path}`);
        return resource;
    }
    const scene = LS.GlobalScene;
    const cubeName = 'Legacy graph fixture';
    const settings = new LS.RenderSettings();
    function render() {
        const camera = scene.root.getComponent(LS.Camera);
        LS.Renderer.render(scene, settings, [camera]);
        return sample();
    }

    const previousPath = LS.RM.path;
    LS.RM.setPath('.');
    try {
        const response = await fetch('fixtures/legacy-scene.json');
        if (!response.ok) throw new Error('Could not load the material preview scene');
        scene.clear();
        scene.configure(await response.json());
        const cube = scene.getNode(cubeName);
        cube.removeComponent(cube.getComponent(LS.Components.FXGraphComponent));
        scene.root.getComponent(LS.Camera).setEye([0, 0, 4]);
        await load(texture);
        const code = await load(shader);
        cube.material = new LS.ShaderMaterial({shader});
        if (cube.material.getShaderCode() !== code || !(code.getShader('color') instanceof GL.Shader)) {
            throw new Error('The native ShaderCode color pass did not compile');
        }
        if (cube.material.getProperty('Glaze red') !== 0.22 || cube.material.getProperty('Weave')?.texture !== texture) {
            throw new Error('The material did not get its authored uniform and texture');
        }
        const initial = render();
        if (!cube.material.setProperty('Glaze red', 0.74)) throw new Error('Could not edit Glaze red');
        const edited = render();
        const saved = JSON.parse(JSON.stringify(scene.serialize()));
        LS.RM.unregisterResource(shader);
        const reopenedCode = await load(shader);
        scene.clear();
        scene.configure(saved);
        const reopenedMaterial = scene.getNode(cubeName).material;
        if (reopenedCode === code || reopenedMaterial.getShaderCode() !== reopenedCode ||
            reopenedMaterial.getProperty('Glaze red') !== 0.74 || reopenedMaterial.getProperty('Weave')?.texture !== texture) {
            throw new Error('Reopening the scene did not restore the ShaderCode, uniform, and texture');
        }
        return {initial, edited, reopened: render()};
    } finally {
        LS.RM.setPath(previousPath);
    }
}

export async function checkStockShaderFX() {
    const path = 'fixtures/stock-fx.glsl';
    const previous = LS.RM.path;
    LS.RM.setPath('.');
    try {
        const code = await new Promise((resolve, reject) => LS.RM.load(path, null, resolve, false, reject));
        if (code.code !== LS.ShaderCode.examples.fx) throw new Error('Stock ShaderCode FX fixture drifted');
        const input = new GL.Texture(1, 1, {format: gl.RGBA, pixel_data: new Uint8Array([64, 128, 191, 255])});
        const output = new GL.Texture(1, 1, {format: gl.RGBA});
        const draw = (material) => {
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.BLEND);
            material.applyToTexture(input, output);
            const pixel = Array.from(output.getPixels());
            return [pixel, pixel];
        };
        const material = new LS.ShaderMaterial({shader: path});
        const initial = draw(material);
        code.code = code.code.replace('texture2D( u_texture, v_coord );', 'texture2D( u_texture, v_coord ).bgra;');
        const edited = draw(material);
        const savedMaterial = JSON.parse(JSON.stringify(material.serialize()));
        const savedCode = code.code;
        LS.RM.unregisterResource(path);
        LS.RM.registerResource(path, new LS.ShaderCode(savedCode));
        return {initial, edited, reopened: draw(new LS.ShaderMaterial(savedMaterial))};
    } finally {
        LS.RM.setPath(previous);
    }
}

export async function checkShaderFX() {
    const path = 'fixtures/duotone-fx.glsl';
    const originalPath = LS.RM.path;
    LS.RM.setPath('.');
    const load = (name) => new Promise((resolve, reject) => {
        LS.RM.load(name, null, resolve, false, () => reject(new Error(`Could not load ${name}`)));
    });
    try {
        const source = await load('fixtures/painted-tiles.png');
        const code = await load(path);
        const output = new GL.Texture(source.width, source.height, {format: gl.RGBA});
        const material = new LS.ShaderMaterial({shader: path});
        if (!(code.getShader('fx') instanceof GL.Shader) || material.getProperty('Tint mix') !== 0.25) {
            throw new Error('The authored FX pass or its default did not load');
        }
        function draw(effect) {
            gl.disable(gl.BLEND);
            effect.applyToTexture(source, output);
            const data = output.getPixels();
            return [0.25, 0.75].map((point) => {
                const start = (Math.floor(point * output.height) * output.width + Math.floor(point * output.width)) * 4;
                return Array.from(data.slice(start, start + 4));
            });
        }
        const initial = draw(material);
        if (!material.setProperty('Tint mix', 0.75)) throw new Error('Could not change the FX mix uniform');
        const edited = draw(material);
        const saved = JSON.parse(JSON.stringify(material.serialize()));
        LS.RM.unregisterResource(path);
        const reopenedCode = await load(path);
        const reopened = new LS.ShaderMaterial(saved);
        if (reopenedCode === code || reopened.getShaderCode() !== reopenedCode || reopened.getProperty('Tint mix') !== 0.75) {
            throw new Error('Reopening the FX material lost the shader or uniform edit');
        }
        const reopenedPixels = draw(reopened);
        const response = await fetch('fixtures/legacy-scene.json');
        if (!response.ok) throw new Error('Could not load the material preview scene');
        const scene = LS.GlobalScene;
        scene.clear();
        scene.configure(await response.json());
        const cube = scene.getNode('Legacy graph fixture');
        cube.removeComponent(cube.getComponent(LS.Components.FXGraphComponent));
        const camera = scene.root.getComponent(LS.Camera);
        camera.setEye([0, 0, 4]);
        cube.material = new LS.ShaderMaterial({shader: path});
        const settings = new LS.RenderSettings();
        function drawSurface() {
            LS.Renderer.render(scene, settings, [camera]);
            const pixel = new Uint8Array(4);
            gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            return Array.from(pixel);
        }
        const surfaceInitial = drawSurface();
        if (!cube.material.setProperty('Ink', [0.25, 0.2, 0.4])) throw new Error('Could not edit the surface ink');
        const surfaceEdited = drawSurface();
        const surfaceData = JSON.parse(JSON.stringify(cube.material.serialize()));
        LS.RM.unregisterResource(path);
        await load(path);
        cube.material = new LS.ShaderMaterial(surfaceData);
        return {initial, edited, reopened: reopenedPixels, surface: {
            initial: surfaceInitial, edited: surfaceEdited, reopened: drawSurface()
        }};
    } finally {
        LS.RM.setPath(originalPath);
    }
}

// Runs inside the editor using the native resources, Shaders tab, and scene renderer.
export async function checkMaterialGraph({ name, label, gradient, texture, lit, pbr, procedural, attributes, utilities, tuned, portable },
    readCoverage, readViewport) {
    function expect(condition, message) {
        if (!condition) throw new Error(message);
    }

    const filename = `fixtures/${name}`;
    const originalPath = LS.RM.path;
    LS.RM.setPath('.');
    let resource;
    try {
        const textures = portable ? portable.textures : texture ? [texture] : [];
        for (const asset of textures) await new Promise((resolve, reject) => {
            LS.RM.load(asset, null, resolve, false, () => reject(new Error(`Could not load ${asset}`)));
        });
        resource = await new Promise((resolve, reject) => {
            LS.RM.load(filename, null, resolve, false, () => reject(new Error('Could not load the material graph')));
        });
    } finally {
        LS.RM.setPath(originalPath);
    }
    expect(resource?.type === LS.GraphCode.SHADER_GRAPH, 'The resource should load as a shader GraphCode');
    const missing = resource.graph.serialize().nodes
        .filter((node) => typeof resource.graph.getNodeById(node.id)?.onGetCode !== 'function')
        .map((node) => node.type);
    expect(missing.length === 0, `Saved material shader nodes have no compiler in this runtime: ${missing.join(', ')}`);

    const scene = LS.GlobalScene;
    const response = await fetch('fixtures/legacy-scene.json');
    expect(response.ok, 'Could not load the material preview scene');
    scene.clear();
    scene.configure(await response.json());
    const cube = scene.getNode('Legacy graph fixture');
    cube.removeComponent(cube.getComponent(LS.Components.FXGraphComponent));
    if (portable?.transform) {
        const {position, scale} = portable.transform;
        cube.transform.setPosition(...position);
        cube.transform.setScale(...scale);
    }
    cube.material = new LS.GraphMaterial({ filename });
    expect(cube.material.graphcode === resource, 'GraphMaterial did not bind the loaded resource');

    document.querySelector('#intro_dialog button')?.click();
    ShadersModule.openTab();
    ShadersModule.editGraph(cube.material);
    expect(ShadersModule.graphcanvas.graph === resource.graph, 'The Shaders tab should show the material graph');

    function clickToolbar(label) {
        const button = Array.from(ShadersModule.top_widgets.root.querySelectorAll('button'))
            .find((item) => item.textContent.trim() === label);
        expect(button, `Missing shader toolbar button: ${label}`);
        button.click();
    }

    const settings = new LS.RenderSettings();
    const camera = scene.root.getComponent(LS.Camera);
    // Align the cube's front face with the light so this sample sees the specular peak.
    if (pbr || attributes || portable?.view === 'front') camera.setEye([0, 0, 4]);
    if (portable?.viewport) camera.viewport = portable.viewport;
    function draw(material, expected) {
        const code = material.getShaderCode();
        expect(code instanceof LS.ShaderCode, 'GraphMaterial did not generate ShaderCode');
        expect(code.getShader('color') instanceof GL.Shader, 'Generated color pass did not compile');
        const catchExceptions = LS.catch_exceptions;
        try {
            LS.catch_exceptions = false;
            expect(code.getShader('shadow') instanceof GL.Shader, 'Generated shadow pass did not compile for ' + name);
        } finally {
            LS.catch_exceptions = catchExceptions;
        }
        expect((portable || /\b(?:fragcolor|color) = link_/.test(code.code)) && !code.code.includes('{{'), 'Shader code should contain the graph output');
        LS.Renderer.render(scene, settings, [camera]);
        const surfaceSamples = gradient || texture || Array.isArray(portable?.initial[0]);
        const offsets = surfaceSamples ? [-0.09, 0.09] : [0];
        const pixels = portable?.viewport ? [readViewport(camera.viewport)] : offsets.map((offset) => {
            const pixel = new Uint8Array(4);
            const x = (gl.drawingBufferWidth >> 1) + Math.round(offset * gl.drawingBufferHeight);
            gl.readPixels(x, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            return Array.from(pixel);
        });
        const result = surfaceSamples ? pixels : pixels[0];
        if (expected) expect(expected.flat().every((value, i) => Math.abs(value - result.flat()[i]) <= 2),
            `Expected material pixels ${expected}, got ${result}`);
        if (gradient) {
            expect(pixels.every(([, g, b, a]) => Math.abs(g - 64) <= 2 && Math.abs(b - 153) <= 2 && a === 255),
                `Expected UV heat tint pixels, got ${pixels}`);
            expect(Math.abs(pixels[0][0] - pixels[1][0]) > 4, `Expected spatial variation, got ${pixels}`);
        }
        if (texture && !lit) expect(Math.abs(pixels[0][1] - pixels[1][1]) > 20 && pixels.every((pixel) => pixel[3] === 255),
            `Expected different PNG texels along the surface: ${pixels}`);
        return result;
    }

    async function reopenMaterial() {
        let saved;
        const downloadFile = LiteGUI.downloadFile;
        try {
            LiteGUI.downloadFile = (name, blob) => { saved = new File([blob], name, { type: blob.type }); };
            clickToolbar('Save');
        } finally {
            LiteGUI.downloadFile = downloadFile;
        }
        expect(saved?.name === name && saved.type === 'application/json', 'The Shaders tab did not download a graph file');

        const materialData = cube.material.serialize();
        LS.RM.unregisterResource(filename);
        clickToolbar('Open');
        const fileInput = document.querySelector('[aria-label="Open local shader graph"]');
        expect(fileInput, 'The Open dialog should accept a local shader graph');
        const transfer = new DataTransfer();
        transfer.items.add(saved);
        fileInput.files = transfer.files;
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        for (let attempt = 0; attempt < 100 && ShadersModule.material.filename !== saved.name; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 30));
        }
        const restored = ShadersModule.material.graphcode;
        expect(restored !== resource && restored.filename === saved.name, 'Open should load a fresh GraphCode from the saved file');
        expect(restored.extra.label === label, 'Shader graph metadata did not survive save and reopen');
        cube.material = new LS.GraphMaterial({ ...materialData, filename: saved.name });
        return {restored, saved, materialData};
    }

    function checkInstances(instances) {
        const primitive = cube.getComponent(LS.Components.GeometricPrimitive);
        const size = primitive.size;
        primitive.size = 1;
        const matrices = instances.map(({position, scale}) => {
            const matrix = mat4.create();
            mat4.scale(matrix, matrix, scale);
            mat4.setTranslation(matrix, position);
            return matrix;
        });
        let instance;
        const collect = (_, renderInstances) => {
            instance = renderInstances[0];
            instance.instanced_models = matrices;
        };
        const extension = gl.extensions.ANGLE_instanced_arrays;
        const drawInstanced = GL.Shader.prototype.drawInstanced;
        let instancedDraws = 0;
        const capture = () => {
            LS.Renderer.render(scene, settings, [camera]);
            return instances.map(({position, pixel}) => {
                const [x, y] = camera.project(position);
                const result = new Uint8Array(4);
                gl.readPixels(Math.floor(x), Math.floor(y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, result);
                const rgba = Array.from(result);
                expect(pixel.every((value, i) => Math.abs(value - rgba[i]) <= 2),
                    `Expected instance at ${position} to render ${pixel}, got ${rgba}`);
                return rgba;
            });
        };
        LEvent.bind(cube, LS.EVENT.COLLECT_RENDER_INSTANCES, collect);
        GL.Shader.prototype.drawInstanced = function (...args) {
            instancedDraws++;
            return drawInstanced.apply(this, args);
        };
        try {
            let accelerated;
            if (extension) {
                const flags = LS.Shaders.instancing_block.flag_mask;
                expect(cube.material.getShaderCode().getShader("shadow", flags) instanceof GL.Shader,
                    'Instanced shadow shader did not compile');
                accelerated = capture();
                expect(instancedDraws > 0, 'The native instanced draw path did not run');
            }
            gl.extensions.ANGLE_instanced_arrays = null;
            const previousDraws = instancedDraws;
            const fallback = capture();
            expect(instancedDraws === previousDraws, 'The fallback check must use separate mesh draws');
            return {accelerated, fallback};
        } finally {
            gl.extensions.ANGLE_instanced_arrays = extension;
            GL.Shader.prototype.drawInstanced = drawInstanced;
            LEvent.unbind(cube, LS.EVENT.COLLECT_RENDER_INSTANCES, collect);
            if (instance) instance.instanced_models = null;
            primitive.size = size;
        }
    }

    if (utilities) {
        const sample = (time, random) => readCoverage({
            time, random, match: [Math.round(time / 2000 * 255), Math.round(random * 255)]
        }, () => draw(cube.material));
        const initial = sample(500, 0.375);
        const animated = sample(900, 0.625);
        expect(initial.covered === 32 && animated.covered === 32, JSON.stringify({initial, animated}));
        resource.graph.getNodeById(9).setProperty('value', 0.25);
        resource.graph.getNodeById(5).setProperty('type', 'rand');
        const edited = sample(500, 0.375);
        expect(edited.covered === 16 && new Set(edited.reds).size > 2, JSON.stringify(edited));
        await reopenMaterial();
        const reopened = sample(500, 0.375);
        expect(JSON.stringify(reopened) === JSON.stringify(edited), JSON.stringify({edited, reopened}));
        return {initial, animated, edited, reopened};
    }

    if (portable) {
        const sample = (expected) => {
            if (portable.sample !== 'coverage') return draw(cube.material, expected);
            const {covered, green, blue} = readCoverage(expected, () => draw(cube.material));
            expect(covered === expected.covered, `Time ${expected.time} ms and random ${expected.random}: expected ${expected.covered} matching pixels, got ${covered}`);
            return {covered, green, blue};
        };
        const initial = sample(portable.initial);
        const frames = portable.frames.map(sample);
        const viewportChecks = portable.viewportChecks.map(({rect, pixel}) => {
            camera.viewport = rect;
            return sample(pixel);
        });
        if (portable.viewport) camera.viewport = portable.viewport;
        const steps = [];
        const uniforms = new Map();
        for (const { uniform, node, property, value, pixels } of portable.edits) {
            if (uniform) {
                const graphDefault = uniforms.get(uniform)?.graphDefault ?? JSON.stringify(resource.getProperty(uniform)?.value);
                expect(cube.material.setProperty(uniform, value), `Could not edit uniform ${uniform}`);
                uniforms.set(uniform, { graphDefault, override: JSON.stringify(value) });
            } else {
                const target = resource.graph.getNodeById(node);
                expect(target?.properties && Object.hasOwn(target.properties, property), `Unknown graph property ${node}.${property}`);
                target.setProperty(property, value);
                clickToolbar('Compile');
            }
            const sampled = sample(pixels);
            const previous = steps.at(-1) ?? initial;
            expect(JSON.stringify(sampled) !== JSON.stringify(previous), `Edit ${steps.length + 1} should change a sampled pixel`);
            steps.push(sampled);
        }
        const edited = steps.at(-1);
        const { restored } = await reopenMaterial();
        for (const [uniform, { graphDefault, override }] of uniforms) {
            expect(JSON.stringify(restored.getProperty(uniform)?.value) === graphDefault,
                `Reopen changed the graph default for ${uniform}`);
            expect(JSON.stringify(cube.material.getProperty(uniform)) === override,
                `Reopen did not preserve the material override for ${uniform}`);
        }
        const reopened = sample(portable.sample === 'coverage' ? portable.edited : edited);
        expect(JSON.stringify(reopened) === JSON.stringify(edited), `Reopen changed the render: ${reopened} vs ${edited}`);
        const evidence = {initial, edited, reopened};
        if (viewportChecks.length) evidence.viewportChecks = viewportChecks;
        if (portable.instances) evidence.instances = checkInstances(portable.instances);
        if (steps.length > 1) evidence.steps = steps;
        if (frames.length) evidence.frames = frames;
        return evidence;
    }
    const initial = draw(cube.material, attributes ? [0, 0, 255, 255] : procedural ? [224, 61, 31, 255] :
        gradient || texture || pbr ? undefined : [204, 51, 26, 255]);
    if (tuned) {
        expect(cube.material.getProperty('tile_texture') === texture, 'The tuned graph should bind its PNG automatically');
        expect(cube.material.getProperty('red_level') === 0.74, 'The tuned value should load as a graph default');
        const { restored } = await reopenMaterial();
        expect(restored.getProperty('red_level').value === 0.74, 'The tuned default should survive graph save and reopen');
        return { initial, reopened: draw(cube.material, initial) };
    }
    let normalDisabled;
    let metallic;
    let functionEdited;
    let withAttributes;
    if (lit) {
        expect(cube.material.getProperty('ridge_normal') === texture, 'The normal map was not bound');
        expect(cube.material.setProperty('normal_strength', 0), 'Could not edit normal strength');
        normalDisabled = draw(cube.material);
        expect(normalDisabled.some((pixel, i) => Math.abs(pixel[0] - initial[i][0]) > 15),
            `The normal map should change diffuse shading: ${initial} vs ${normalDisabled}`);
        expect(cube.material.setProperty('light_direction', [0.65, 0, -0.76]), 'Could not edit the light direction');
    } else if (texture) {
        expect(cube.material.getProperty('tile_texture') === texture, 'Graph texture default was not bound');
        expect(cube.material.setProperty('red_level', 0.74), 'Could not edit the material uniform');
    } else if (gradient) {
        resource.graph.getNodeById(3).setProperty('max_value2', 0.35);
    } else if (pbr) {
        expect(initial[0] > initial[1] && initial[1] > initial[2] && initial[3] === 255,
            `Expected a copper-colored dielectric coating: ${initial}`);
        expect(cube.material.setProperty('surface_metallic', 1), 'Could not edit metallic');
        metallic = draw(cube.material);
        expect(metallic[0] - initial[0] > 15 && metallic[0] * initial[2] > initial[0] * metallic[2] && metallic[3] === 255,
            `Metallic should tint the specular peak: ${initial} → ${metallic}`);
        expect(cube.material.setProperty('surface_roughness', 0.9), 'Could not edit roughness');
    } else if (procedural) {
        resource.graph.getNodeById(2).setProperty('func', 'sin');
        clickToolbar('Compile');
        functionEdited = draw(cube.material, [122, 61, 133, 255]);
        resource.graph.getNodeById(3).setProperty('code', 'C = vec4(A, 0.62, 1.0 - A, 1.0)');
    } else if (attributes) {
        const primitive = cube.getComponent(LS.Components.GeometricPrimitive);
        const mesh = GL.Mesh.cube({ size: primitive.size, normals: true, coords: true });
        const count = mesh.getNumVertices();
        const colors = new Float32Array(count * 4);
        const coords = new Float32Array(count * 2);
        for (let i = 0; i < count; i++) {
            colors.set([0.75, 0.5, 0.5, 1], i * 4);
            coords.set([0.8, 0], i * 2);
        }
        mesh.createVertexBuffer('colors', null, 4, colors);
        mesh.createVertexBuffer('coords1', null, 2, coords);
        primitive.setCustomMesh(mesh);
        withAttributes = draw(cube.material, [0, 51, 128, 255]);
        resource.graph.getNodeById(4).setProperty('code', 'C = vec4(abs(A).bgr * B.rgb, 1.0)');
    } else {
        const constant = resource.graph.getNodeById(1);
        for (const [name, from, to] of [['x', 0.8, 0.1], ['y', 0.2, 0.8], ['z', 0.1, 0.2]]) {
            const widget = constant.widgets.find((item) => item.name === name);
            expect(widget?.value === from, `Expected saved ${name} value in the shader node widget`);
            widget.callback(to);
        }
    }
    if (!texture && !pbr) clickToolbar('Compile');
    const edited = draw(cube.material, attributes ? [191, 51, 0, 255] : procedural ? [122, 158, 133, 255] :
        gradient || texture || pbr ? undefined : [26, 204, 51, 255]);
    if (gradient) expect(edited.every((pixel, i) => initial[i][0] - pixel[0] > 10), `Remap edit did not lower the red gradient: ${initial} → ${edited}`);
    if (texture && !lit) expect(edited.every((pixel, i) => Math.abs(initial[i][0] - 56) <= 2 && Math.abs(pixel[0] - 189) <= 2 &&
        pixel.slice(1).every((channel, j) => channel === initial[i][j + 1])), `Uniform should change red while keeping sampled channels: ${initial} → ${edited}`);
    if (lit) expect(edited.some((pixel, i) => pixel[0] < normalDisabled[i][0] - 30) &&
        edited.every((pixel) => pixel[0] >= 35 && pixel[3] === 255),
        `Reversing the light should darken the surface and preserve ambient light: ${normalDisabled} → ${edited}`);
    if (pbr) expect(metallic[0] - edited[0] > 40 && edited[0] > 5 && edited[3] === 255,
        `Roughness should lower the specular peak: ${metallic} → ${edited}`);

    const {restored, saved, materialData} = await reopenMaterial();
    const reopened = draw(cube.material, edited);
    if (texture && !lit) expect(restored.getProperty('red_level').value === 0.22 && cube.material.getProperty('red_level') === 0.74,
        'The saved material override should be independent of the graph default');
    if (lit) {
        expect(restored.getProperty('normal_strength').value === 1 && cube.material.getProperty('normal_strength') === 0 &&
            cube.material.getProperty('light_direction')[2] === -0.76, 'The reopened material should preserve both lighting overrides');
        return { initial, normalDisabled, edited, reopened };
    }
    if (pbr) {
        expect(restored.getProperty('surface_metallic').value === 0 && restored.getProperty('surface_roughness').value === 0.6 &&
            cube.material.getProperty('surface_metallic') === 1 && cube.material.getProperty('surface_roughness') === 0.9,
            'Reopening should preserve both material overrides and the original graph defaults');
        return { initial, metallic, edited, reopened };
    }
    if (procedural) {
        expect(restored.graph.getNodeById(2).properties.func === 'sin' &&
            restored.graph.getNodeById(3).properties.code === 'C = vec4(A, 0.62, 1.0 - A, 1.0)',
            'Reopening should preserve both GLSL node edits');
        return { initial, functionEdited, edited, reopened };
    }
    if (attributes) return { initial, withAttributes, edited, reopened };
    if (gradient || texture) return { initial, edited, reopened };

    const alternate = JSON.parse(await saved.text());
    for (const node of alternate.nodes) {
        node.type = node.type.startsWith('shader::') ? node.type.slice('shader::'.length) : `shader::${node.type}`;
    }
    const alternateFilename = 'material-other-runtime.GRAPH.json';
    LS.RM.registerResource(alternateFilename, new LS.GraphCode(alternate));
    cube.material = new LS.GraphMaterial({ ...materialData, filename: alternateFilename });
    draw(cube.material, edited);

    clickToolbar('New');
    const create = Array.from(document.querySelectorAll('#select-folder-filename-dialog button'))
        .find((item) => item.textContent.trim() === 'Create');
    expect(create, 'The New dialog should offer to create a shader graph');
    create.click();
    cube.material = ShadersModule.material;
    expect(cube.material.graphcode !== restored, 'New should create a separate shader graph');
    const starter = draw(cube.material, [204, 204, 204, 255]);
    cube.material = new LS.GraphMaterial({ ...materialData, filename: saved.name });
    return { initial, edited, reopened, starter };
}
