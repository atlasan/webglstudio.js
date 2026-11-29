/* Shared with nunuStudio's source/core/materials/shader-material-nodes.js. */
/* global module */
(function (register, depthTextureEffects) {
    register.depthTextureEffects = depthTextureEffects;
    if (typeof module === "object" && module.exports) module.exports = register;
    else if (globalThis.LiteGraph) {
        globalThis.LiteGraph.depthTextureEffects = depthTextureEffects;
        register(globalThis.LiteGraph);
    }
})(function registerMaterialSurfaceNodes(LiteGraph) {
    const shaders = LiteGraph.Shaders;
    if (!shaders || !shaders.registerShaderNode) return;

    const normalCode = `
#ifndef LG_VIEW_NORMAL_MAP
#define LG_VIEW_NORMAL_MAP
vec3 lgNormalMap(vec3 position, vec3 geometricNormal, vec2 uv, vec3 texel, float strength) {
    vec3 N = normalize(geometricNormal);
#if defined(WEBGL_VERSION) && !defined(STANDARD_DERIVATIVES)
    return N;
#else
    vec3 dpdx = dFdx(position);
    vec3 dpdy = dFdy(position);
    vec2 duvdx = dFdx(uv);
    vec2 duvdy = dFdy(uv);
    vec3 positionExtent = max(abs(dpdx), abs(dpdy));
    vec2 uvExtent = max(abs(duvdx), abs(duvdy));
    float positionScale = max(max(positionExtent.x, positionExtent.y), positionExtent.z);
    float uvScale = max(uvExtent.x, uvExtent.y);
    if (positionScale == 0.0 || uvScale == 0.0) return N;
    // Scale the derivatives before multiplying them so small screen-space gradients keep precision.
    dpdx /= positionScale;
    dpdy /= positionScale;
    duvdx /= uvScale;
    duvdy /= uvScale;
    vec3 px = cross(dpdy, N);
    vec3 py = cross(N, dpdx);
    vec3 tangent = px * duvdx.x + py * duvdy.x;
    vec3 bitangent = px * duvdx.y + py * duvdy.y;
    float lengthSquared = max(dot(tangent, tangent), dot(bitangent, bitangent));
    if (lengthSquared <= 0.00000001) return N;
    float scale = inversesqrt(lengthSquared);
    vec3 mapped = texel * 2.0 - 1.0;
    return normalize(mat3(tangent * scale, bitangent * scale, N) *
        vec3(mapped.xy * strength, max(mapped.z, 0.001)));
#endif
}
#endif
`;

    function NormalMap() {
        this.addInput("map", "sampler2D");
        this.addInput("uv", "vec2");
        this.addInput("strength", "float");
        this.addOutput("normal", "vec3");
    }
    NormalMap.title = "Normal Map";
    NormalMap.desc = "Decode a tangent-space normal map into the material's view space.";
    NormalMap.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination.fs) return;
        const out = shaders.getOutputLinkID(this, 0);
        if (!out) return;
        const map = shaders.getInputLinkID(this, 0);
        const uv = shaders.getInputLinkID(this, 1) || "v_coord";
        const strength = shaders.getInputLinkID(this, 2) || "1.0";
        let normal = "normalize(lg_view_normal)";
        if (map) {
            if (context.addFunction) context.addFunction("lgNormalMap", normalCode);
            else context.addCode("functions", normalCode, this.shader_destination);
            normal = `lgNormalMap(lg_view_pos, lg_view_normal, ${uv}, texture2D(${map}, ${uv}).rgb, ${strength})`;
        }
        context.addCode("code", `vec3 ${out} = ${normal};`, this.shader_destination);
        this.setOutputData(0, "vec3");
    };

    function Lambert() {
        this.addInput("albedo", "vec4");
        this.addInput("normal", "vec3");
        this.addInput("light direction", "vec3");
        this.addInput("ambient", "float");
        this.addOutput("color", "vec4");
    }
    Lambert.title = "Lambert Lighting";
    Lambert.desc = "Light a material with a graph-controlled directional light in view space.";
    Lambert.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination.fs) return;
        const out = shaders.getOutputLinkID(this, 0);
        if (!out) return;
        const albedo = shaders.getInputLinkID(this, 0) || "vec4(1.0)";
        const normal = shaders.getInputLinkID(this, 1) || "lg_view_normal";
        const light = shaders.getInputLinkID(this, 2) || "vec3(0.0, 0.0, 1.0)";
        const ambient = shaders.getInputLinkID(this, 3) || "0.2";
        const direction = shaders.getShaderNodeVarName(this, "lightDir");
        const diffuse = shaders.getShaderNodeVarName(this, "diffuse");
        context.addCode("code", `vec3 ${direction} = ${light};
float ${diffuse} = max(dot(normalize(${normal}), ${direction} / max(length(${direction}), 0.0001)), 0.0);
vec4 ${out} = vec4(${albedo}.rgb * mix(clamp(${ambient}, 0.0, 1.0), 1.0, ${diffuse}), ${albedo}.a);`,
        this.shader_destination);
        this.setOutputData(0, "vec4");
    };

    // GGX distribution, correlated Smith visibility, and Schlick Fresnel.
    const pbrCode = `
#ifndef LG_PBR_DIRECT
#define LG_PBR_DIRECT
vec3 lgPbrDirect(vec3 baseColor, vec3 normal, vec3 viewDir, vec3 lightDir,
    float metallic, float roughness, float intensity) {
    vec3 N = normalize(normal);
    vec3 V = normalize(viewDir);
    vec3 L = lightDir / max(length(lightDir), 0.0001);
    float NoL = max(dot(N, L), 0.0);
    float NoV = max(dot(N, V), 0.0);
    if (NoL <= 0.0 || NoV <= 0.0) return vec3(0.0);

    vec3 halfVector = V + L;
    vec3 H = halfVector / max(length(halfVector), 0.0001);
    float NoH = clamp(dot(N, H), 0.0, 1.0);
    float VoH = clamp(dot(V, H), 0.0, 1.0);
    float metal = clamp(metallic, 0.0, 1.0);
    float perceptualRoughness = clamp(roughness, 0.12, 1.0);
    float alpha = perceptualRoughness * perceptualRoughness;
    float alphaSquared = alpha * alpha;
    float denom = max(1.0 - NoH * NoH, 0.0) + NoH * NoH * alphaSquared;
    float distribution = alpha / denom;
    distribution = distribution * distribution * 0.318309886;
    float visibilityL = NoV * sqrt(NoL * NoL * (1.0 - alphaSquared) + alphaSquared);
    float visibilityV = NoL * sqrt(NoV * NoV * (1.0 - alphaSquared) + alphaSquared);
    float visibility = 0.5 / max(visibilityL + visibilityV, 0.0001);
    vec3 reflectance = mix(vec3(0.04), baseColor, metal);
    float grazing = 1.0 - VoH;
    float grazingSquared = grazing * grazing;
    vec3 fresnel = reflectance + (1.0 - reflectance) * (grazingSquared * grazingSquared * grazing);
    vec3 diffuse = (1.0 - fresnel) * (1.0 - metal) * baseColor * 0.318309886;
    return (diffuse + fresnel * distribution * visibility) * NoL * max(intensity, 0.0);
}
#endif
`;

    function PBRMetallicRoughness() {
        this.addInput("base color", "vec4");
        this.addInput("normal", "vec3");
        this.addInput("metallic", "float");
        this.addInput("roughness", "float");
        this.addInput("light direction", "vec3");
        this.addInput("light intensity", "float");
        this.addOutput("color", "vec4");
    }
    PBRMetallicRoughness.title = "PBR Metallic/Roughness";
    PBRMetallicRoughness.desc = "Shade linear base color with a GGX metallic-roughness BRDF and a graph-controlled directional light in view space.";
    PBRMetallicRoughness.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination.fs) return;
        const out = shaders.getOutputLinkID(this, 0);
        if (!out) return;
        const color = shaders.getInputLinkID(this, 0) || "vec4(1.0)";
        const normal = shaders.getInputLinkID(this, 1) || "lg_view_normal";
        const metallic = shaders.getInputLinkID(this, 2) || "0.0";
        const roughness = shaders.getInputLinkID(this, 3) || "0.5";
        const light = shaders.getInputLinkID(this, 4) || "vec3(0.0, 0.0, 1.0)";
        const intensity = shaders.getInputLinkID(this, 5) || "1.0";
        if (context.addFunction) context.addFunction("lgPbrDirect", pbrCode);
        else context.addCode("functions", pbrCode, this.shader_destination);
        context.addCode("code", `vec4 ${out} = vec4(lgPbrDirect(${color}.rgb, ${normal}, lg_view_dir,
    ${light}, ${metallic}, ${roughness}, ${intensity}), ${color}.a);`, this.shader_destination);
        this.setOutputData(0, "vec4");
    };

    // Simplex noise from LiteGraph's shader Noise node.
    const simplexGLSL = `
vec3 lgNoisePermute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

        float lgSimplex(vec2 v) {
            const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
            vec2 i = floor(v + dot(v, C.yy));
            vec2 x0 = v - i + dot(i, C.xx);
            vec2 i1;
            i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
            vec4 x12 = x0.xyxy + C.xxzz;
            x12.xy -= i1;
            i = mod(i, 289.0);
            vec3 p = lgNoisePermute(lgNoisePermute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
            vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
            m = m * m ;
            m = m * m ;
            vec3 x = 2.0 * fract(p * C.www) - 1.0;
            vec3 h = abs(x) - 0.5;
            vec3 ox = floor(x + 0.5);
            vec3 a0 = x - ox;
            m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
            vec3 g;
            g.x = a0.x  * x0.x + h.x  * x0.y;
            g.yz = a0.yz * x12.xz + h.yz * x12.yw;
            return 130.0 * dot(m, g);
        }

        vec4 lgNoisePermute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

        vec4 lgNoiseInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

        float lgSimplex(vec3 v) {
            const vec2 C = vec2(1.0/6.0, 1.0/3.0);
            const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

            vec3 i  = floor(v + dot(v, C.yyy));
            vec3 x0 = v - i + dot(i, C.xxx);

            vec3 g = step(x0.yzx, x0.xyz);
            vec3 l = 1.0 - g;
            vec3 i1 = min(g.xyz, l.zxy);
            vec3 i2 = max(g.xyz, l.zxy);

            vec3 x1 = x0 - i1 + 1.0 * C.xxx;
            vec3 x2 = x0 - i2 + 2.0 * C.xxx;
            vec3 x3 = x0 - 1.0 + 3.0 * C.xxx;

            i = mod(i, 289.0);
            vec4 p = lgNoisePermute(lgNoisePermute(lgNoisePermute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));

            float n_ = 1.0 / 7.0;
            vec3 ns = n_ * D.wyz - D.xzx;

            vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

            vec4 x_ = floor(j * ns.z);
            vec4 y_ = floor(j - 7.0 * x_);
            
            vec4 x = x_ * ns.x + ns.yyyy;
            vec4 y = y_ * ns.x + ns.yyyy;
            vec4 h = 1.0 - abs(x) - abs(y);
            
            vec4 b0 = vec4(x.xy, y.xy);
            vec4 b1 = vec4(x.zw, y.zw);
            
            vec4 s0 = floor(b0) * 2.0 + 1.0;
            vec4 s1 = floor(b1) * 2.0 + 1.0;
            vec4 sh = -step(h, vec4(0.0));
            
            vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
            vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
            
            vec3 p0 = vec3(a0.xy, h.x);
            vec3 p1 = vec3(a0.zw, h.y);
            vec3 p2 = vec3(a1.xy, h.z);
            vec3 p3 = vec3(a1.zw, h.w);
            
            vec4 norm = lgNoiseInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
            p0 *= norm.x;
            p1 *= norm.y;
            p2 *= norm.z;
            p3 *= norm.w;
            
            vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
            m = m * m;
            
            return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
        }
`;

    const valueTypes = "float,vec2,vec3,vec4";
    const shaderType = (name) => LiteGraph.registered_node_types["shader::" + name] ||
        LiteGraph.registered_node_types[name];
    const scalar = (link, type) => type && type.startsWith("vec") ? link + ".x" : link;
    function emit(node, context, type, expression) {
        const output = shaders.getOutputLinkID(node, 0);
        if (!output) return;
        context.addCode("code", type + " " + output + " = " + expression + ";", node.shader_destination);
        node.setOutputData(0, type);
    }
    function floatLiteral(value, fallback) {
        const number = Number.isFinite(value) ? value : fallback;
        return number.toExponential(8);
    }

    function Discard() {
        this.addInput("v", valueTypes);
        this.addInput("min", "float");
        this.properties = {min_value: 0.5};
        this.addWidget("number", "threshold", 0.5, null, {property: "min_value", step: 0.01});
    }
    Discard.title = "Discard";
    Discard.desc = "Remove fragments whose mask is below the threshold.";
    Discard.prototype.onGetCode = function (context) {
        if (!this.shader_destination.fs) return;
        const mask = shaders.getInputLinkID(this, 0);
        if (!mask) return;
        const threshold = shaders.getInputLinkID(this, 1) || floatLiteral(this.properties.min_value, 0.5);
        context.addCode("code", "if (" + scalar(mask, this.getInputData(0)) + " < " + threshold + ") discard;", {fs: true});
    };

    function Operation() {
        this.addInput("A", valueTypes);
        this.addInput("B", valueTypes);
        this.addOutput("out", "");
        this.properties = {operation: "*"};
        this.addWidget("combo", "operation", "*", null, {property: "operation", values: ["+", "-", "*", "/"]});
    }
    Operation.title = "Operation";
    Operation.desc = "Add, subtract, multiply, or divide scalar and vector values.";
    Operation.prototype.onGetCode = function (context) {
        if (!this.shader_destination || !this.isOutputConnected(0)) return;
        const types = [this.getInputData(0), this.getInputData(1)];
        const type = types[0] || types[1] || "float";
        const op = this.properties.operation;
        if (!["+", "-", "*", "/"].includes(op)) throw new Error("Choose a valid shader operation.");
        const params = types.map((input, slot) => {
            const link = shaders.getInputLinkID(this, slot);
            if (!link) return type + "(1.0)";
            if (input === type) return link;
            if (type === "float") return scalar(link, input);
            if (input === "float") return type + "(" + link + ")";
            const width = Number(type[3]);
            const size = Number(input[3]);
            return size > width ? link + "." + "xyzw".slice(0, width) :
                type + "(" + link + ", " + Array(width - size).fill("0.0").join(", ") + ")";
        });
        emit(this, context, type, params[0] + " " + op + " " + params[1]);
    };

    function Noise() {
        this.addInput("out", valueTypes);
        this.addInput("scale", "float");
        this.addOutput("out", "float");
        this.properties = {type: "noise", scale: 1};
        this.addWidget("combo", "type", "noise", null, {property: "type", values: ["noise", "rand"]});
        this.addWidget("number", "scale", 1, null, {property: "scale", step: 0.1});
    }
    Noise.title = "Noise";
    Noise.desc = "Sample 2D or 3D simplex noise or a coordinate hash.";
    Noise.prototype.onGetCode = function (context) {
        if (!this.shader_destination || !this.isOutputConnected(0)) return;
        let link = shaders.getInputLinkID(this, 0);
        let type = this.getInputData(0);
        if (!link) {
            link = context.buffer_names && context.buffer_names.uvs || "v_coord";
            type = "vec2";
        }
        if (type === "vec4") link += ".xyz";
        if (type === "float") link = "vec2(" + link + ")";
        const scale = shaders.getInputLinkID(this, 1) || floatLiteral(this.properties.scale, 1);
        const point = "(" + link + " * " + scale + ")";
        if (this.properties.type === "rand") {
            functionCode(context, "lgNoiseHash", `
float lgNoiseHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float lgNoiseHash(vec2 p) { return lgNoiseHash(vec3(p, 0.0)); }`, this.shader_destination);
            emit(this, context, "float", "lgNoiseHash" + point);
        } else {
            functionCode(context, "lgSimplex", simplexGLSL, this.shader_destination);
            emit(this, context, "float", "lgSimplex" + point);
        }
    };

    const stageFunctions = new WeakMap();
    function functionCode(context, name, code, destinations) {
        let added = stageFunctions.get(context._codeparts);
        if (!added) stageFunctions.set(context._codeparts, added = new Set());
        for (const stage in destinations) {
            const key = stage + ":" + name;
            if (!added.has(key)) context.addCode("functions", code, {[stage]: true});
            added.add(key);
        }
    }


    const generic = "T";
    const unary = [[generic, "value"]];
    const binary = [[generic, "a"], [generic, "b"]];
    const signatures = {
        atan2: {glsl: "atan", params: [[generic, "y"], [generic, "x"]]},
        clamp: {params: [[generic, "value"], [generic, "min", "0.0"], [generic, "max"]]},
        mix: {params: [...binary, [generic, "weight"]]},
        step: {params: [[generic, "edge"], [generic, "value"]], typeFrom: 1},
        smoothstep: {params: [[generic, "edge 0", "0.0"], [generic, "edge 1"], [generic, "value"]], typeFrom: 2},
        length: {params: unary, result: "float"},
        distance: {params: binary, result: "float"},
        dot: {params: binary, result: "float"},
        cross: {params: [["vec3", "a"], ["vec3", "b"]], result: "vec3"},
        reflect: {params: [[generic, "incident"], [generic, "normal"]]},
        refract: {params: [[generic, "incident"], [generic, "normal"], ["float", "eta"]]},
        round: {params: unary, glsl: "lgRound"}
    };
    for (const name of "radians degrees sin cos tan asin acos atan exp log exp2 log2 sqrt inversesqrt abs sign floor ceil fract normalize".split(" ")) {
        signatures[name] = {params: unary};
    }
    for (const name of "pow mod min max".split(" ")) signatures[name] = {params: binary};

    const functionNames = Object.keys(signatures).sort();
    const functionNode = shaderType("math/func").prototype;
    const configureFunctionNode = functionNode.configure;
    const legacyStep = node => node.properties.func === "step" && node.inputs[2] && node.inputs[2].link != null;
    function syncFunctionSlots(node, name, preserveLinks = false) {
        const signature = Object.hasOwn(signatures, name) && signatures[name];
        if (!signature) return;
        const params = signature.params;
        // Remove extra slots from the end to preserve the positions of the remaining links.
        while (node.inputs.length > params.length) {
            const last = node.inputs.length - 1;
            if (preserveLinks && node.inputs[last].link != null) break;
            node.removeInput(last);
        }
        for (const [index, [, label]] of params.entries()) {
            if (node.inputs[index]) node.inputs[index].name = label;
            else node.addInput(label, valueTypes);
        }
        // Older modern graphs put the value on a third step port. Keep its existing link.
        if (legacyStep(node)) {
            node.inputs[1].name = "unused legacy input";
            node.inputs[2].name = "value";
        }
        const widget = node.widgets.find(({name}) => name === "func");
        widget.value = name;
        widget.options.values = functionNames;
    }

    functionNode.onAdded = function () { syncFunctionSlots(this, this.properties.func); };
    functionNode.configure = function (info) {
        this.configuringFunction = true;
        try {
            return configureFunctionNode.call(this, info);
        } finally {
            delete this.configuringFunction;
            syncFunctionSlots(this, this.properties.func, true);
        }
    };
    functionNode.onPropertyChanged = function (property, value) {
        if (property === "func" && !this.configuringFunction) syncFunctionSlots(this, value);
        if (this.graph) this.graph._version++;
    };
    functionNode.onGetCode = function (context) {
        if (!this.shader_destination || !this.isOutputConnected(0)) return;
        const name = this.properties.func;
        const signature = Object.hasOwn(signatures, name) && signatures[name];
        if (!signature) throw new Error("Unsupported GLSL function: " + name);
        const {params, glsl = name, typeFrom = 0} = signature;
        const oldStep = legacyStep(this);
        const inputs = params.map((_, index) => {
            const slot = oldStep && index === 1 ? 2 : index;
            return {expression: shaders.getInputLinkID(this, slot), type: this.getInputData(slot) || "float"};
        });
        const firstGeneric = inputs.find(({expression}, slot) => expression && params[slot][0] === generic);
        const genericType = (inputs[typeFrom].expression && inputs[typeFrom].type) ||
            (firstGeneric && firstGeneric.type) || "float";
        const args = params.map(([type, , fallback = "1.0"], index) => {
            const {expression, type: source} = inputs[index];
            const target = type === generic ? genericType : type;
            const value = expression || fallback;
            if (target === source) return value;
            if (target === "float") return scalar(value, source);
            if (source.startsWith("vec") && Number(source.slice(3)) > Number(target.slice(3))) {
                return value + "." + "xyzw".slice(0, Number(target.slice(3)));
            }
            return LiteGraph.convertVarToGLSLType(value, source, target);
        });
        if (name === "round") {
            const overloads = valueTypes.split(",").map(type => `${type} lgRound(${type} v) { return floor(v + ${type}(0.5)); }`);
            functionCode(context, glsl, overloads.join("\n"), this.shader_destination);
        }
        emit(this, context, signature.result || genericType, `${glsl}(${args.join(", ")})`);
    };

    function Time() { this.addOutput("out", "float"); }
    Time.title = "Time";
    Time.desc = "Elapsed time in seconds for animated shaders.";
    Time.prototype.onGetCode = function (context) {
        if (!this.shader_destination || !this.isOutputConnected(0)) return;
        context.addUniform("lg_graph_time", "float", () => performance.now() * 0.001);
        emit(this, context, "float", "lg_graph_time");
    };

    function SceneTime() { this.addOutput("seconds", "float"); }
    SceneTime.title = "Scene Time";
    SceneTime.desc = "Read the scene's elapsed playback time in seconds.";
    SceneTime.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination || !this.isOutputConnected(0)) return;
        context.addUniform("lg_graph_scene_time", "float");
        emit(this, context, "float", "lg_graph_scene_time");
    };

    function ScreenCoordinates() {
        this.addOutput("normalized", "vec2");
        this.addOutput("pixels", "vec2");
    }
    ScreenCoordinates.title = "Screen Coordinates";
    ScreenCoordinates.desc = "Read the fragment position relative to the bottom-left corner of the current viewport.";
    ScreenCoordinates.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination.fs) return;
        const normalized = shaders.getOutputLinkID(this, 0);
        const pixels = shaders.getOutputLinkID(this, 1);
        const position = "(gl_FragCoord.xy - lg_graph_viewport.xy)";
        if (normalized) {
            context.addCode("code", `vec2 ${normalized} = ${position} / max(lg_graph_viewport.zw, vec2(1.0));`,
                {fs: true});
            this.setOutputData(0, "vec2");
        }
        if (pixels) {
            context.addCode("code", `vec2 ${pixels} = ${position};`, {fs: true});
            this.setOutputData(1, "vec2");
        }
    };
    function Random() { this.addOutput("out", "float"); }
    Random.title = "Random";
    Random.desc = "A random value that updates as the material is drawn.";
    Random.prototype.onGetCode = function (context) {
        if (!this.shader_destination || !this.isOutputConnected(0)) return;
        const name = "lg_graph_random_" + String(this.id).replace(/[^a-zA-Z0-9_]/g, "_");
        context.addUniform(name, "float", Math.random);
        if (context.materialSurface) (context.materialRandoms || (context.materialRandoms = new Set())).add(name);
        emit(this, context, "float", name);
    };

    function Dither() {
        this.addInput("in", valueTypes);
        this.addOutput("out", "float");
    }
    Dither.title = "Dither";
    Dither.desc = "Turn a value into a screen-space 8 by 8 ordered mask.";
    Dither.prototype.onGetCode = function (context) {
        if (!this.shader_destination.fs || !this.isOutputConnected(0)) return;
        const link = shaders.getInputLinkID(this, 0) || "0.0";
        functionCode(context, "lgDither", `
float lgBayerPair(vec2 bit) { return bit.x == bit.y ? bit.x : 2.0 + bit.y; }
float lgDither(float value) {
    vec2 pixel = mod(floor(gl_FragCoord.xy), 8.0);
    float index = 16.0 * lgBayerPair(mod(pixel, 2.0)) +
        4.0 * lgBayerPair(mod(floor(pixel / 2.0), 2.0)) + lgBayerPair(floor(pixel / 4.0));
    return step((index + 1.0) / 64.0, value);
}`, {fs: true});
        emit(this, context, "float", "lgDither(" + scalar(link, this.getInputData(0)) + ")");
    };

    function SceneCamera() {
        this.addOutput("world position", "vec3");
        this.addOutput("view direction", "vec3");
    }
    SceneCamera.title = "Scene Camera";
    SceneCamera.desc = "Get the current camera's world position and the world-space direction from the surface toward it.";
    SceneCamera.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination.fs) return;
        const position = shaders.getOutputLinkID(this, 0);
        const direction = shaders.getOutputLinkID(this, 1);
        if (position) {
            context.addCode("code", `vec3 ${position} = lg_camera_eye;`, this.shader_destination);
            this.setOutputData(0, "vec3");
        }
        if (direction) {
            context.addCode("code", `vec3 ${direction} = normalize(vec3(
    dot(lg_camera_view[0].xyz, lg_view_dir), dot(lg_camera_view[1].xyz, lg_view_dir), dot(lg_camera_view[2].xyz, lg_view_dir))); `,
            this.shader_destination);
            this.setOutputData(1, "vec3");
        }
    };

    function ObjectTransform() {
        this.addInput("local point", "vec3");
        this.addInput("local normal", "vec3");
        this.addOutput("world point", "vec3");
        this.addOutput("world normal", "vec3");
    }
    ObjectTransform.title = "Object Transform";
    ObjectTransform.desc = "Transform a point and a normal from local space into world space.";
    ObjectTransform.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination.fs) return;
        const point = shaders.getOutputLinkID(this, 0);
        const normal = shaders.getOutputLinkID(this, 1);
        if (point) {
            const input = shaders.getInputLinkID(this, 0) || "vec3(0.0)";
            context.addCode("code", `vec3 ${point} = (lg_object_model * vec4(${input}, 1.0)).xyz;`, this.shader_destination);
            this.setOutputData(0, "vec3");
        }
        if (normal) {
            const input = shaders.getInputLinkID(this, 1) || "v_local_normal";
            context.addCode("code", `vec3 ${normal} = normalize((lg_object_normal_model * vec4(${input}, 0.0)).xyz);`,
                this.shader_destination);
            this.setOutputData(1, "vec3");
        }
    };

    function SampleCubemap() {
        this.addInput("cubemap", "samplerCube");
        this.addInput("direction", "vec3");
        this.addOutput("rgba", "vec4");
    }
    SampleCubemap.title = "Sample Cubemap";
    SampleCubemap.desc = "Read a cubemap using a three-dimensional direction.";
    SampleCubemap.prototype.onGetCode = function (context) {
        if (!this.shader_destination) return;
        const cube = shaders.getInputLinkID(this, 0);
        const direction = shaders.getInputLinkID(this, 1) || "vec3(1.0, 0.0, 0.0)";
        emit(this, context, "vec4", cube ? `textureCube(${cube}, ${direction})` : "vec4(0.0, 0.0, 0.0, 1.0)");
    };

    function PlanarReflection() {
        this.addInput("distortion", "vec2");
        this.addInput("fallback", "vec4");
        this.addOutput("rgba", "vec4");
        this.properties = {axis: "Z", resolution: 256};
        this.addWidget("combo", "local normal", "Z", null, {property: "axis", values: ["Z", "Y"]});
        this.addWidget("combo", "resolution", 256, null, {property: "resolution", values: [128, 256, 512, 1024]});
    }
    PlanarReflection.title = "Planar Reflection";
    PlanarReflection.desc = "Capture the live scene in a plane through the mesh origin. Distortion offsets the reflected UV.";
    PlanarReflection.prototype.onGetCode = function (context) {
        if (!this.shader_destination || !this.isOutputConnected(0)) return;
        if (this.shader_destination.vs || !context.allowPlanarReflection) {
            throw new Error("Planar Reflection can feed Fragment Color. Use mesh inputs for Vertex Offset and Discard.");
        }
        const axis = this.properties.axis === "Y" ? "planar-y" : "planar-z";
        const resolution = [128, 256, 512, 1024].includes(this.properties.resolution) ? this.properties.resolution : 256;
        const capture = context.planarReflection;
        if (capture && (capture.axis !== axis || capture.resolution !== resolution)) {
            throw new Error("Planar Reflection nodes on one material must share the local normal and resolution.");
        }
        context.planarReflection = {axis, resolution};
        context.addUniform("lg_graph_reflection_texture", "sampler2D");
        context.addUniform("lg_graph_reflection_available", "float");
        if (!context.planarReflectionInScreenSpace) context.addUniform("lg_graph_reflection_matrix", "mat4");
        const coordinates = context.planarReflectionInScreenSpace ? `
    vec2 uv = (gl_FragCoord.xy - lg_graph_viewport.xy) / lg_graph_viewport.zw;
    uv.x = 1.0 - uv.x;` : `
    vec4 projection = lg_graph_reflection_matrix * vec4(worldPosition, 1.0);
    if (projection.w <= 0.0) return fallbackColor;
    vec2 uv = projection.xy / projection.w;`;
        functionCode(context, "lgSamplePlanarReflection", `
vec4 lgSamplePlanarReflection(vec3 worldPosition, vec2 distortion, vec4 fallbackColor) {
    if (lg_graph_reflection_available < 0.5) return fallbackColor;
    ${coordinates}
    uv += distortion;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return fallbackColor;
    return texture2D(lg_graph_reflection_texture, uv);
}`, this.shader_destination);
        const distortion = shaders.getInputLinkID(this, 0) || "vec2(0.0)";
        const fallback = shaders.getInputLinkID(this, 1) || "vec4(0.0, 0.0, 0.0, 1.0)";
        emit(this, context, "vec4", `lgSamplePlanarReflection(v_pos, ${distortion}, ${fallback})`);
    };

    const uniform = shaderType("input/uniform").prototype;
    const compileUniform = uniform.onGetCode;
    uniform.onGetCode = function (context) {
        if (this.properties.type !== "cubemap") return compileUniform.call(this, context);
        context.addUniform("u_" + this.properties.name, "samplerCube");
        this.setOutputData(0, "samplerCube");
    };

    // Older registries use unprefixed shader names. Keep their logic nodes intact.
    const fragmentInputs = new Set(["pos", "normal"]);
    const fragmentNodes = new Set(["output/discard", "input/camera", "input/object_transform", "input/screen_coordinates", "math/dither",
        "lighting/normal_map", "lighting/lambert", "lighting/pbr_metallic_roughness"]);
    function VertexOffset() { this.addInput("offset", "vec3"); }
    VertexOffset.title = "Vertex Offset";
    VertexOffset.desc = "Move each vertex by a local-space offset before morphing and skinning.";
    VertexOffset.prototype.onGetCode = function (context) {
        if (!context.materialSurface || !this.shader_destination.vs) return;
        const offset = shaders.getInputLinkID(this, 0);
        if (!offset) return;
        for (const node of this.graph._nodes) {
            if (!node.shader_destination || !node.shader_destination.vs) continue;
            const type = node.type.replace(/^shader::/, "");
            if (fragmentNodes.has(type) || (type === "input/attribute" && fragmentInputs.has(node.properties.name))) {
                throw new Error(node.getTitle() + " cannot feed Vertex Offset. Use local mesh inputs for the vertex stage.");
            }
        }
        if (this.getInputData(0) !== "vec3") throw new Error("Vertex Offset needs a vec3 input.");
        context.addCode("code", `lg_vertex_offset = ${offset};`, this.shader_destination);
    };

    // The bundled and modern compilers look up this output in their respective native namespaces.
    shaders.registerShaderNode("output/vertex", VertexOffset);
    const modern = Boolean(LiteGraph.registered_node_types["shader::output/fragcolor"]);
    const registerUtility = (name, node) => shaders.registerShaderNode(modern ? name : "shader::" + name, node);
    registerUtility("output/discard", Discard);
    registerUtility("math/operation", Operation);
    registerUtility("math/noise", Noise);
    registerUtility("input/time", Time);
    registerUtility("input/scene_time", SceneTime);
    registerUtility("input/screen_coordinates", ScreenCoordinates);
    registerUtility("input/rand", Random);
    registerUtility("input/camera", SceneCamera);
    registerUtility("input/object_transform", ObjectTransform);
    registerUtility("math/dither", Dither);
    registerUtility("texture/samplerCube", SampleCubemap);
    registerUtility("texture/planar_reflection", PlanarReflection);

    const colorOutput = shaderType("output/fragcolor");
    const propagate = colorOutput.prototype.propagateDestination;
    const discardType = shaderType("output/discard").type;
    // A shadow pass needs the discard branches and their dependencies, without running the color output.
    shaders.computeMaterialMask = function (context, graph) {
        const masks = graph.findNodesByType(discardType).filter((node) => node.getInputNode(0));
        if (!masks.length) return null;
        context.clear();
        context.materialSurface = true;
        graph.sendEventToAllNodes("clearDestination");
        for (const mask of masks) mask.propagateDestination("fs");
        for (const node of graph._nodes_in_order || graph._nodes) {
            if (node.mode === LiteGraph.ALWAYS && node.shader_destination && node.shader_destination.fs)
                node.onGetCode(context);
        }
        const {fs_code, fs_functions} = context._codeparts;
        if (!fs_code) return null;
        return {
            code: fs_code,
            names: Object.keys(context._uniforms),
            uniforms: Object.entries(context._uniforms).map(([name, type]) => "uniform " + type + " " + name + ";").join("\n"),
            functions: Object.values(context._functions || {}).join("\n") + "\n" + (fs_functions || "")
        };
    };

    colorOutput.prototype.propagateDestination = function (stage) {
        propagate.call(this, stage);
        if (stage === "fs")
            for (const node of this.graph.findNodesByType(discardType)) node.propagateDestination(stage);
    };

    shaders.registerShaderNode("lighting/normal_map", NormalMap);
    shaders.registerShaderNode("lighting/lambert", Lambert);
    shaders.registerShaderNode("lighting/pbr_metallic_roughness", PBRMetallicRoughness);
}, {
    dof: `precision highp float;
varying vec2 v_coord;
uniform sampler2D u_color;
uniform sampler2D u_depth;
uniform vec2 u_pixel;
uniform vec2 u_planes;
uniform float u_focus;
uniform float u_blur;
float distanceAt(vec2 uv) {
    return max(mix(u_planes.x, u_planes.y, texture2D(u_depth, uv).r), 0.001);
}
float blurSize(float distance) {
    return clamp(abs(1.0 - u_focus / distance), 0.0, 1.0) * u_blur;
}
void main() {
    vec2 uv = v_coord;
    vec4 center = texture2D(u_color, uv);
    float distance = distanceAt(uv);
    float centerBlur = blurSize(distance);
    vec3 color = center.rgb;
    float weightSum = 1.0;
    for (int i = 0; i < 40; ++i) {
        float fraction = (float(i) + 0.5) / 40.0;
        float radius = sqrt(fraction) * u_blur;
        float angle = float(i) * 2.39996323;
        vec2 sampleUV = clamp(uv + vec2(cos(angle), sin(angle)) * radius * u_pixel, 0.0, 1.0);
        float sampleDistance = distanceAt(sampleUV);
        float sampleBlur = blurSize(sampleDistance);
        if (sampleDistance > distance) sampleBlur = min(sampleBlur, centerBlur * 2.0);
        float weight = smoothstep(radius - 0.5, radius + 0.5, sampleBlur);
        color += texture2D(u_color, sampleUV).rgb * weight;
        weightSum += weight;
    }
    gl_FragColor = vec4(color / weightSum, center.a);
}`,
    upscale: `precision highp float;
varying vec2 v_coord;
uniform sampler2D u_color;
uniform sampler2D u_low_depth;
uniform sampler2D u_high_depth;
uniform vec2 u_low_size;
uniform vec2 u_high_size;
uniform float u_sharpness;
void main() {
    vec2 lowPixel = v_coord * u_low_size - 0.5;
    vec2 origin = floor(lowPixel);
    vec2 f = fract(lowPixel);
    vec2 uv00 = (clamp(origin, vec2(0.0), u_low_size - 1.0) + 0.5) / u_low_size;
    vec2 uv10 = (clamp(origin + vec2(1.0, 0.0), vec2(0.0), u_low_size - 1.0) + 0.5) / u_low_size;
    vec2 uv01 = (clamp(origin + vec2(0.0, 1.0), vec2(0.0), u_low_size - 1.0) + 0.5) / u_low_size;
    vec2 uv11 = (clamp(origin + 1.0, vec2(0.0), u_low_size - 1.0) + 0.5) / u_low_size;
    vec2 highUV = (floor(v_coord * u_high_size) + 0.5) / u_high_size;
    float guide = texture2D(u_high_depth, highUV).r;
    vec4 difference = abs(vec4(texture2D(u_low_depth, uv00).r, texture2D(u_low_depth, uv10).r,
        texture2D(u_low_depth, uv01).r, texture2D(u_low_depth, uv11).r) - guide);
    vec4 spatial = vec4((1.0-f.x)*(1.0-f.y), f.x*(1.0-f.y), (1.0-f.x)*f.y, f.x*f.y);
    // Work in log space so even a large depth discontinuity retains a valid normalized weight.
    vec4 scores = log2(max(spatial, vec4(1e-6))) - difference * u_sharpness;
    vec4 w = exp2(scores - max(max(scores.x, scores.y), max(scores.z, scores.w)));
    gl_FragColor = (texture2D(u_color, uv00) * w.x + texture2D(u_color, uv10) * w.y
        + texture2D(u_color, uv01) * w.z + texture2D(u_color, uv11) * w.w) / dot(w, vec4(1.0));
}`
});
