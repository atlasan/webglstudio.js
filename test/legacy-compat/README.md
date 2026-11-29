# WebGLStudio LiteGraph workflow baseline

The [offline baseline smoke test](../../docs/security/baseline-readiness.md#run-the-baseline-tests-locally) separately covers LAN defaults, scene redirects, camera controls, and ZIP import and export.

## Run the legacy baseline

Run these commands from the WebGLStudio checkout with Node.js 18 or newer and Chromium. With no runtime flag, the runner uses WebGLStudio's bundled LiteGraph and runs the four suites below.

```sh
node test/legacy-compat/verify.mjs
node test/legacy-compat/verify.mjs --list
node test/legacy-compat/verify.mjs --suite shader --chromium /path/to/chromium
```

Set `WGL_CHROMIUM` or pass `--chromium` if `chromium` is unavailable on `PATH`. Repeat `--suite` to select multiple suites. Use `--report path.json` to save the browser version, fixture and LiteGraph artifact hashes, per-suite results, and captured values and pixels. The harness uses software WebGL, a temporary browser profile, and local fixtures served over loopback. Each page loads one runtime through WebGLStudio's normal import paths.

| Suite | Checks |
| --- | --- |
| `code` | Inline logic execution, external `GraphCode` and metadata, FX output pixels, editing a logic value and using **Run Step**, saving and reopening the edited scene, keyboard and inspector handling, scene-node drag and drop, and the shared shader canvas. |
| `shader` | Authored material graph loaded through the resource manager, real color and shadow shader compilation, scene pixel changes after an edit, local save and reopen, a working starter graph, and shader playback in the exported ZIP. |
| `texture` | A PNG composited with the output of a [fragment shader](fixtures/raw-shader-texture.frag), including alpha-weighted blending, pass-through, and filtered pixels after editing the UV and color expressions. |
| `integration` | Desktop scene rendering, mobile playback without file-server requests, and offline ZIP logic playback with the selected runtime. |

Run `--suite shader-code` to check just the shared [Canvas Weave](fixtures/canvas-weave.glsl) ShaderCode material. The fixture renders two samples from [Painted Tiles](fixtures/painted-tiles.png), edits **Glaze red**, and checks native scene reopen and offline ZIP playback. The ZIP check also verifies the original GLSL and PNG bytes. The [comparison report](canvas-weave-comparison.json) records both studios’ samples.

Run `--suite shader-fx` to check the shared [Duotone FX](fixtures/duotone-fx.glsl) asset. The harness verifies its full-screen pass with WebGLStudio’s render-to-texture path and its surface pass on a mesh using the default vertex stage. The [comparison](duotone-fx-comparison.json) records matching samples from both studios on initial render, after an edit, and after reopen.

Run `--suite shader-skybox` to verify the stock [Skybox template](fixtures/legacy-skybox.glsl), its render settings, and a ground color edit through scene reopen. The [Skybox comparison](skybox-comparison.json) records the resulting samples from both studios.

Run `--suite shader-lighting` to verify the stock [Light and Deformers template](fixtures/legacy-light-and-deformers.glsl) under a directional light and ambient light. The harness edits the material color and moves the caster off the receiver. It uses [Shadow Stencil](fixtures/shadow-stencil.glsl) to edit and reopen a shadow-only vertex shift and fragment cutout. It then uses [Direct Shadow Tint](fixtures/direct-shadow-tint.glsl) to check standalone `testShadow` calls, a world-space sampling offset, and how the shadow brightness edit looks after reopening. The [lighting comparison](legacy-lighting-comparison.json) records these stages in both studios.

Run `--suite shader-planar` to verify [Planar Foil](fixtures/planar-foil.glsl) with WebGLStudio’s Realtime Reflector component. The harness moves an object out of the reflection, blends the reflection with the base material color, and reopens the scene. The [planar reflection comparison](planar-reflection-comparison.json) records the matching pixels.

Run `--suite shader-planar-graph` to check the [shared Planar Reflection graph](fixtures/planar-reflection.GRAPH.json). Assign the graph as a GraphMaterial, add a Realtime Reflector component to its mesh node, and tune the local normal, resolution, and distortion in the graph. The harness checks the fallback, live capture, moved object, distortion edit, and reopened scene. Pass `--planar-graph FILE` to verify a fresh export from nunuStudio.

### Verify a material export

Point the harness at a nunuStudio **Export Graph** or **Export Tuned Graph** file with a case manifest. Save this example as `test/legacy-compat/material-case.json` to try it with the existing material fixture.

```json
{
  "graph": "fixtures/legacy-material.GRAPH.json",
  "initial": [204, 51, 26, 255],
  "edited": [26, 204, 51, 255],
  "edit": {"node": 1, "property": "value", "value": [0.1, 0.8, 0.2, 1]}
}
```

```sh
node test/legacy-compat/verify.mjs --material-case test/legacy-compat/material-case.json \
  --runtime all --classic ../litegraph.js/.lg/classic-build/litegraph.classic.js \
  --report /tmp/material-comparison.json
```

Use the node ID from the graph file for a property edit, or `{"uniform": "red_level", "value": 0.74}` for a material override. Relative paths resolve from the manifest directory. For textures, map each graph resource to its source file with `"textures": {"fixtures/painted-tiles.png": "fixtures/painted-tiles.png"}`. Use one RGBA pixel for the center or a pair of RGBA pixels for the two surface samples used by the texture fixtures.

The command compiles the graph in the WebGLStudio editor, checks the edit and native save/reopen, and renders the offline ZIP. With both runtimes selected, it compares the sampled pixels from every stage. Include `--suite material` alongside any baseline suites you explicitly select.

For cumulative changes, replace `edit` and `edited` with `edits`, a list of edits each carrying its expected `pixels`. The harness checks each edit in order and saves the final state. Set `"view": "front"` for fixtures such as Copper Finish that need the camera facing the material directly.

A surface case can set `transform` with three-number `position` and `scale` arrays to stage the preview mesh. Front-facing cases can also include an `instances` array. Each instance supplies `position`, `scale`, and `pixel` for the expected RGBA at its projected origin. The harness checks each instance after reopening, using the native instanced draw when available and checking the separate-draw fallback.

Use `"sample": "coverage"` to count pixels in the center 8×8 square at a fixed clock and random value. Supply a frame such as `{"time": 500, "random": 0.375, "match": [64, 96], "covered": 32}` for `initial` and each edit’s `pixels`. Time is in milliseconds. `match` gives the green and blue channels used to count visible pixels. An optional `frames` list checks additional samples before the edits. Reopen and offline playback use the final edit’s frame.

Use `"sample": "shadow"` for a material that casts an animated cutout onto a separate receiver under a directional light. Each frame supplies `time`, `random`, four `shadow` booleans, and four `color` values. The samples are taken left to right at world X positions −0.75, −0.25, 0.25, and 0.75. Leave at least one sample lit as the reference for classifying the shadow. The color values are the green channel minus the red channel on the caster. As with coverage, the final edit’s frame is used after reopen and in the offline player.

Run `node test/legacy-compat/verify.mjs --suite texture` to check the texture pipelines by themselves. The [texture operation comparison](texture-operation-comparison.json) records the compositing pixels, the [texture transform comparison](texture-transforms-comparison.json) adds the Copy → Resize → Scale/Offset chain, and the [Warp and channel comparison](texture-warp-channels-comparison.json) adds displacement and RGBA packing. The Warp comparison records separate samples for Clamp to Edge and Repeat. nunuStudio’s browser tests run the same cases through a LiteGraph Script.

[Green Screen Outline](fixtures/green-screen-outline.GRAPH.json) uses a procedural texture, Matte, Edges, and Blur. The texture suite loads the graph, edits its edge threshold and blur, and checks that the softened outline and alpha mask survive serialization and reopen. The shared graph ends in the Preview node. nunuStudio checks that node in Graph Debug and also tests the chain with a material texture binding. The [comparison report](keyed-outline-comparison.json) records both samples at each stage.

[Automatic Exposure](fixtures/automatic-exposure.GRAPH.json) connects Average, Temporal Smooth, and Linear Average Smooth to Tone Mapping. The texture suite steps a brightness change through both smoothers, checks that the history holds its value on skipped frames, and verifies the tone-mapped pixel after reopening edited settings. The [comparison report](automatic-exposure-comparison.json) records the luminance, history, and RGBA values on both runtimes.

[Downsample Ramp](fixtures/downsample-ramp.GRAPH.json) checks four-tap filtering at 32×8 and 8×2, a 9×3 source reduced to 1×1, and mipmap settings after reopen. The suite also checks that zero iterations forwards the input and that rendering preserves its magnification filter. The [comparison report](downsample-comparison.json) records the dimensions and RGBA samples for both runtimes.

[Texture Upload](fixtures/texture-upload.GRAPH.json) combines an embedded PNG with a numeric texture. The suite edits the numeric layout from grayscale to RGB, compares RGBA after reopen, and checks that an undersized buffer clears the numeric texture output. The [comparison report](texture-upload-comparison.json) records the measured pixels from both runtimes.

[Texture Curves](fixtures/texture-curves.GRAPH.json) remaps a procedural ramp with a shared RGB curve and separate channel curves. The texture suite toggles between them and checks rendered color and alpha after reopen. The [comparison report](texture-curve-comparison.json) records both sampled pixels.

[Lens and Paint](fixtures/lens-and-paint.GRAPH.json) checks Lens FX followed by Kuwahara Filter. The suite changes the distortion and filter intensity separately, checks the edited pixels after reopen, and verifies that disabling Lens FX with a filter radius of zero forwards the original texture. The [comparison report](lens-and-paint-comparison.json) records the measured pixels at each stage.

[Ink Filter](fixtures/ink-filter.GRAPH.json) samples a dark region, a bright region, and the boundary after XDoG. The texture suite edits threshold and steepness and checks the resulting grayscale pixels after reopen. The [comparison report](ink-filter-comparison.json) records the three samples at each stage.

[Seeded Noise](fixtures/seeded-noise.GRAPH.json) checks cached Perlin output, two offsets that previously shared a cache key, and the effect of changing a linked seed. The rendered pixels are checked again after reopening the edited graph. The [comparison report](seeded-noise-comparison.json) records both samples at each stage.

[Cubemap Compass](fixtures/cubemap-compass.GRAPH.json) projects a [six-color cubemap cross](fixtures/compass-cross.png) into a 32×16 texture. The suite samples all six faces, rotates the linked yaw by a quarter turn, and verifies the same ordering after reopen. The [comparison report](cubemap-compass-comparison.json) records all six samples at each stage.

[Depth Focus](fixtures/depth-focus.GRAPH.json) uses Linear Depth and Depth Range. The harness supplies a GPU depth attachment with values for a foreground surface and the far plane, then verifies the inverted depths and focus mask through edit and reopen. The [comparison report](depth-focus-comparison.json) records both samples and the camera planes.

[Emissive Glow](fixtures/emissive-glow.GRAPH.json) samples the composited output, isolated glow, and 1×1 average. The suite edits intensity, dirt blend, and iteration count, then checks the result after reopen and confirms that disabling Glow clears the auxiliary outputs. The [comparison report](emissive-glow-comparison.json) records all three outputs.

[Texture Encode](fixtures/texture-encode.GRAPH.json) maps a ramp into tiles from a [symbol atlas](fixtures/encode-symbols.png). The suite checks colorization, inversion, filtering, mipmaps, named-atlas fallback, and bypass. It also reads the atlas sampler state to verify that the shared texture retains its original settings.

The [Texture Encode comparison](texture-encode-comparison.json) records matching sampled pixels in both studios on the first render, after edits, and after reopen.

[Studio Banner](fixtures/studio-banner.GRAPH.json) draws a shader banner and publishes it as `:studio-banner` with the **Save** texture node. A separate **Texture** node reads that name and sends it to a preview. The suite edits the shader, renames the publication, enables mipmaps, and reopens the graph with a cleared resource entry to verify that playback publishes it again.

The [Studio Banner comparison](studio-banner-comparison.json) records matching samples in both studios.

[Retro Lens](fixtures/retro-lens.GRAPH.json) uses **Lens** and **Vigneting** on a checker pattern. The suite checks linked aberration, distortion, mipmap blur, inverted vignette, saved defaults, and pass-through.

The [Retro Lens comparison](retro-lens-comparison.json) records matching samples at every stage in both studios.

[Film Lab](fixtures/film-lab.GRAPH.json) checks the **FX** node’s five saved modes on the same source texture. The suite verifies linked controls, two controlled film grain frames, gamma after reopen, and safe pass-through.

The [Film Lab comparison](film-lab-comparison.json) records matching pixels for all five modes across both studios.

[Night Aperture](fixtures/night-aperture.GRAPH.json) combines a blurred source, a mask, and a [hexagonal aperture](fixtures/hex-aperture.png) in the **Bokeh** node. The suite checks threshold, size, highlight strength, linked or named aperture input, high precision, and unchanged pixels outside the mask.

The [Night Aperture comparison](night-aperture-comparison.json) records matching samples after render, edit, and reopen with linear aperture sampling in both studios.

[Signal Canvas](fixtures/signal-canvas.GRAPH.json) checks the **Canvas2D** node with a linked numeric input and transparent areas. The suite enables scripts after loading the graph, verifies that a drawing persists when clearing is off, then edits the JavaScript and reproduces the texture after reopening.

The [Signal Canvas comparison](signal-canvas-comparison.json) records matching samples in both studios.

[Service Sign](fixtures/service-sign.GRAPH.json) uses **Canvas2DFromScript** with a separate [signboard script](fixtures/signboard.js). The suite edits the script resource, reloads the graph and resource, and verifies that the saved graph lists the file as a dependency.

The [Service Sign comparison](service-sign-comparison.json) records matching samples for the source, input edit, script edit, and reopen in both studios.

[Signal Overlay](fixtures/signal-overlay.GRAPH.json) tests **Texture to Viewport** on a diagonal image. It checks placement, alpha and additive blending, linked gamma, linear magnification, FXAA, and restoration of the viewport and sampler state.

The [Signal Overlay comparison](signal-overlay-comparison.json) records matching samples across both studios.

[Camera Feed](fixtures/camera-feed.GRAPH.json) exercises the webcam texture without a physical camera. Both runtimes use the same simulated stream to check live frames, camera switching, named publication, save and reopen, denial, and stream cleanup.

The [Camera Feed comparison](camera-feed-comparison.json) records the sampled video colors and capture lifecycle checks across both studios.

[Exposure Histogram](fixtures/exposure-histogram.GRAPH.json) checks LiteScene’s **Histogram** node. It measures a 256-bin RGB texture, samples that texture in a downstream shader, and checks the on-screen plot, white bin, channel totals, bypass, and save/reopen.

The [Exposure Histogram comparison](exposure-histogram-comparison.json) records matching bins and downstream shader samples in both studios.

[Camera Tracking](fixtures/camera-tracking.GRAPH.json) checks **Camera Motion Blur** with orthographic and perspective cameras. The suite verifies a sharp first frame, blur during motion, rejection at a depth edge, frozen history, saved controls, and the return to a sharp image when motion stops.

The [Camera Tracking comparison](camera-tracking-comparison.json) records matching samples across both studios with the same camera projections.

[Depth Parallax](fixtures/depth-parallax.GRAPH.json) checks **Depth Reprojection** with separate source and viewing cameras. The harness renders points and triangles, moves the viewing camera, reopens the graph with linear depth enabled, and checks grayscale depth and layer filtering. The [Depth Parallax comparison](depth-parallax-comparison.json) records matching samples and pixel coverage in both studios.

[Recessed Panel](fixtures/recessed-panel.GRAPH.json) checks **SSAO** on a recessed depth surface. The texture suite measures how radius and intensity change the grayscale mask, verifies the reopened values with perspective and orthographic cameras, and checks that bypass produces white. The [Recessed Panel comparison](recessed-panel-comparison.json) records matching mask samples across the three runtimes.

[Hangar Light](fixtures/hangar-light.GRAPH.json) checks **Volumetric Light** with real directional and spot shadow maps. The harness edits intensity and attenuation, reopens the graph, and removes the caster to verify that the fog brightens inside its former shadow. The output retains the source alpha. The [Hangar Light comparison](hangar-light-comparison.json) records matching unoccluded samples and the measured differences with each renderer’s shadows enabled.

[Film Grade Stack](fixtures/film-grade-stack.GRAPH.json) checks **FX Stack** with a texture overlay, linked intensity, and optional FXAA. The suite reorders passes, edits overlay opacity, and verifies the resulting output after serialization and reopen. It also compiles and renders every built-in effect individually. The [Film Grade Stack comparison](film-grade-stack-comparison.json) records exact samples through the edits and reopen, with at most one level of difference per 8-bit channel when FXAA is enabled.

[Tilt-Shift Signals](fixtures/tilt-shift-signals.GRAPH.json) checks **Depth of Field**. Editing focus from 4 to 12 swaps the sharp and blurred focal planes and retains source alpha. [Depth Edge Upscale](fixtures/depth-edge-upscale.GRAPH.json) enlarges 4×2 color to its 32×8 depth guide. The depth-guided output keeps the edge sharp, while setting **depth sharpness** to 0 restores bilinear blending. The texture suite verifies rendered pixels before and after edits, after saving and reopening, and during bypass. Run `--suite texture-depth-effects` to test these two graphs on their own. [Depth effects comparison](depth-effects-comparison.json)

[Calibration Swatches](fixtures/calibration-swatches.GRAPH.json) checks modern LiteGraph’s **MinMax** node. The rendered swatches read its three `vec4` ports. The suite verifies the expected statistics for two odd-sized textures, shader link preservation after reopen, and a one-pixel HDR texture. The bundled runtime runs the legacy texture suite, and the [Calibration Swatches comparison](calibration-swatches-comparison.json) records MinMax availability and the matching modern-runtime samples.

## Compare a classic build

Run `npm run build:classic` in the LiteGraph checkout. From WebGLStudio, pass the resulting artifact to run the same suites and saved graphs against both runtimes. The runner continues to the remaining suites after a failure and exits nonzero if any suite fails. Use `--runtime classic --suite shader` to rerun a shader failure by itself.

```sh
node test/legacy-compat/verify.mjs --runtime all \
  --classic ../litegraph.js/.lg/classic-build/litegraph.classic.js \
  --report /tmp/webglstudio-litegraph-comparison.json
node test/legacy-compat/verify.mjs ../litegraph.js/.lg/classic-build/litegraph.classic.js
```

The positional form still accepts a Chromium executable as its second argument.

## Legacy verified

On 28 November 2026, all three suites passed in headless Chromium with SwiftShader in the WebGLStudio working tree based on `e4e3ab9`. [The saved baseline report](baseline.json) captures editing, execution, persistence, and playback. The edited logic value `57` survived a scene round-trip. The edited material pixel `[26, 204, 51, 255]` survived local save and reopen and playback from the ZIP.

## Modern compatible

On 28 November 2026, all three suites passed with both bundled LiteGraph and the Atlasan 0.18.0 classic working-tree build based on `69385a3e`. The [saved comparison](modern-comparison.json) records the build hashes and matches the legacy baseline for every measured result. The modern build’s SHA-256 was `97aada019cf1236b8d2898fe28ade4558644ad1e1319c04f018c6762a1d8ee10`.

WebGLStudio resolves the bundled and `shader::` node names when loading material graph resources. Both runtimes load the same saved fixture, expose working shader authoring controls, compile the material, and render the same edited color after reopen and offline export. A separate shader check also opens the other runtime’s node namespace with the same graph data.

## Planar reflections compatible

Verified on 29 November 2026 with nunuStudio on `feature/shadergraph`. The Planar Foil ShaderCode material and a fresh Planar Reflection graph export produced matching pixels in nunuStudio and in WebGLStudio with both bundled and modern LiteGraph. The checks cover live capture, object movement, reflectivity or distortion edits, and save and reopen. WebGLStudio uses a **Realtime Reflector** on the mesh node. The graph supplies the local normal and resolution for that capture.

The full nunuStudio browser run passed 64 tests. All 21 cross-studio shader cases and all four baseline suites for each WebGLStudio runtime passed. [Planar reflection evidence](planar-reflection-comparison.json)

## Shared ShaderCode passes and templates

[Distance Fog](fixtures/legacy-distance-fog.glsl) uses the FogFX scene component and the legacy final fragment event. It checks linear, exponential, and exponential-squared curves. [Point Particles](fixtures/legacy-point-particles.glsl) uses a perspective PointCloud and checks pixels inside and outside the sprite. [Probe Light](fixtures/legacy-probe-light.glsl) reads spherical-harmonic ambient light from scene GlobalInfo. [Shadow Variants](fixtures/legacy-shadow-variants.glsl) compares hard and soft filtering on the same directional shadow map.

[Picking Marker](fixtures/legacy-picking-marker.glsl) loads the named section in the [marker include](fixtures/legacy-marker-utils.glsl). Its initializer computes the starting **Signal** value. The picking check uses the native picking buffer and measures both the fragment cutout and a shifted hit beyond the original mesh bounds.

The [Flat](fixtures/stock-flat.glsl), [Textured](fixtures/stock-textured.glsl), [Fake Light](fixtures/stock-fake-light.glsl), and [FX](fixtures/stock-fx.glsl) fixtures are the exact editor template sources. Their checks edit the material color or fragment source, save, reopen, and resample the output. Textured uses the [shared swatch](fixtures/stock-template-swatch.png). [ShaderCode port comparison](shadercode-ports-comparison.json)

Use `--suite shader-distance-fog`, `shader-point-particles`, `shader-irradiance`, `shader-shadow-variants`, or `shader-picking-marker` to rerun an individual pass. The template suites are `shader-stock-flat`, `shader-stock-textured`, `shader-stock-fake-light`, and `shader-stock-fx`. The [nunuStudio editor guide in the sibling checkout](../../../nunuStudio_LiteGraph/source/lib/litegraph/README.md#standalone-webglstudio-shaders) describes how to use each shared example.

### Shared UV heat tint example

Open [UV heat tint](fixtures/uv-heat-tint.GRAPH.json) as a GraphMaterial in WebGLStudio or import it as a Shader Graph in nunuStudio. The graph reads the mesh’s UV coordinates, splits out U, remaps it, and composes the fragment color. Change Remap’s **max2** from `0.9` to `0.35` to lower the red channel while keeping green and blue steady. The shader suite samples two surface pixels before and after the edit, then verifies the edited gradient after reopen and offline ZIP playback. The original constant material still runs in the same suite.

The [expanded comparison](expanded-comparison.json) records both material examples on bundled and Atlasan classic LiteGraph.

### Shared Painted Tiles example

Open [Painted Tiles](fixtures/painted-tiles.GRAPH.json) as a GraphMaterial and assign [painted-tiles.png](fixtures/painted-tiles.png) to `tile_texture`. The fixture uses `fixtures/painted-tiles.png` as its default path. Change the material’s `red_level` from `0.22` to `0.74` to change its red glaze. The sampled green and blue channels still come from the PNG. Save the scene to retain the material’s uniform values and texture binding.

The shader suite checks the edited material after reopen and in an offline ZIP, including a byte-for-byte check of the exported PNG. The [textured comparison](textured-comparison.json) records all three material examples for both runtimes.

Run nunuStudio’s `imports, edits and reopens painted-tiles` browser test to download an actual **Export Tuned Graph** result. Pass that file to `verify.mjs --suite shader --tuned-painted-tiles FILE` to compare its initial render, reopened render, and offline ZIP against the edited Painted Tiles material.

### Shared Environment Swatch example

Open [Environment Swatch](fixtures/environment-swatch.GRAPH.json) as a GraphMaterial. Save the [compass cross](fixtures/compass-cross.png) as `fixtures/compass-cross-CUBECROSSL.png` in the deployment. WebGLStudio recognizes the uppercase `CUBECROSSL` suffix as a horizontal cubemap cross. **Sample Cubemap** reads the **Cubemap** uniform along `look_direction`. Change that direction from `[-1, 0, 0]` to `[0, 1, 0]` to sample the top face. The shared parity command verifies that the edited scene and offline ZIP retain the cube asset and direction.

### Shared Ridged Ceramic example

Open [Ridged Ceramic](fixtures/ridged-ceramic.GRAPH.json) as a GraphMaterial and assign the [tangent-space normal map](fixtures/ceramic-ridges-normal.png) to `ridge_normal`. The graph reads mesh UVs and applies view-space Lambert directional and ambient lighting. Set `normal_strength` to `0` to flatten the ridges, then set `light_direction.z` to `-0.76` to turn the light away. `surface_ambient` controls the remaining light.

The [lit comparison](lit-comparison.json) checks the normal-map and light edits independently, then checks the edited scene and the exact PNG bytes after reopening and in an offline ZIP on both runtimes. It also records the three earlier examples.

### Shared Copper Finish example

Open [Copper Finish](fixtures/copper-finish.GRAPH.json) as a GraphMaterial. Set `surface_metallic` from `0` to `1` for copper-tinted reflections, then raise `surface_roughness` from `0.6` to `0.9` to soften the specular highlight. The **PBR Metallic/Roughness** node shades the material with a graph-controlled directional light in view space. Its optional normal input accepts the **Normal Map** node’s output.

The [PBR comparison](pbr-comparison.json) records the two edits independently. The parity command tests the authored export with its original defaults and the tuned export with both edits applied as defaults. WebGLStudio checks the graph defaults and material overrides after reopening and samples the resulting material in an offline ZIP on both LiteGraph runtimes.

### Shared Procedural Glaze example

Open [Procedural Glaze](fixtures/procedural-glaze.GRAPH.json) as a GraphMaterial. Change the function from `cos` to `sin` and the snippet’s green channel from `0.24` to `0.62`. Both edits are saved in the graph. The [GLSL comparison](glsl-comparison.json) records the rendered pixels after each edit, after reopen, and in the offline ZIP on bundled and Atlasan classic LiteGraph.

### Shared Geometry Tint example

Open [Geometry Tint](fixtures/geometry-tint.GRAPH.json) as a GraphMaterial to turn local normals into color, tint them with vertex color, and add a green accent from the secondary UV. Change `abs(A)` to `abs(A).bgr` in the Normal Tint snippet to swap red and blue. Meshes without vertex color or secondary UV use white and `[0, 0]`, respectively. The [mesh attribute comparison](mesh-attribute-comparison.json) records the pixel checks for both kinds of mesh and the edited render after reopen and offline ZIP playback.

### Shared Band Finish example

[Band Finish](fixtures/band-finish.GRAPH.json) uses `step` and `smoothstep` for hard and soft color bands, and `refract` for a blue accent. The comparison includes the older three-port `step` layout with the value wired to its third port. It checks that moving the band threshold and changing refraction affect separate channels and survive reopen and offline ZIP playback.

### Shared View Angle Glaze example

Open [View Angle Glaze](fixtures/view-angle-glaze.GRAPH.json) as a GraphMaterial and orbit a cube to see the rim brighten. The **Scene Camera** node provides world-space position and view direction. Its GLSL Snippet also uses `u_camera_eye`, `u_view`, and `u_viewprojection`. The shared parity command edits the glaze base color and compares the reopened render and offline ZIP.

### Shared Transform Finish example

Apply [Transform Finish](fixtures/transform-finish.GRAPH.json) to a mesh to see its red tint change as it moves on X and its normal tint change with nonuniform scale. The **Object Transform** node converts local points and normals to world space. GLSL Snippets can read `u_model` and `u_normal_model`. The shared test checks the edited material in the offline player and compares pixels on two differently transformed instances in the editor.

### Shared Screen-Printed Enamel example

The [Screen-Printed Enamel graph](fixtures/screen-printed-enamel.GRAPH.json) uses **Operation**, **Time**, and **Random** to animate the material, **Noise** for grain, and **Dither** and **Discard** for a color-pass cutout. Reducing coverage from `0.5` to `0.25` and choosing the coordinate hash in **Noise** changes the mask and grain. The [comparison](screen-printed-enamel-comparison.json) records coverage and animated channel checks after edit, reopen, and offline ZIP playback.

### Shared Perforated Screen example

[Perforated Screen](fixtures/perforated-screen.GRAPH.json) uses a UV-based cutout that also casts a shadow. Change `opening` from `0.5` to `0.75` to enlarge the holes. The shader suite samples the shadow on a receiver and checks that the first frame matches the second for both depth textures and RGBA-packed shadow maps. It also checks that the edited opening survives save and reopen.

Open [Animated Screen](fixtures/animated-screen.GRAPH.json) for a moving aperture. **Time** sweeps the opening once per second, and **Random** adds jitter scaled by the Animate aperture snippet. The shader suite checks that the surface and its shadow agree on the first frame, respond to both inputs, and preserve the `opening` override after save and reopen. The [comparison report](animated-screen-comparison.json) records the sampled pixels in both studios.

### Shared Shifted Panel example

Apply [Shifted Panel](fixtures/shifted-panel.GRAPH.json) to a quad with a second quad behind it to receive shadows. **Vertex Offset** uses the UVs to skew the surface before morphing and skinning. Change `offset_x` from `0.9` to `-0.9` to move the surface and its shadow. The shared parity command compares both before and after the edit, after reopening the graph, and in the offline ZIP player.

### Shared Clockwork Panel example

[Clockwork Panel](fixtures/clockwork-panel.GRAPH.json) uses **Scene Time** to move its surface and the legacy `u_time` input to tint the surface and cut out part of the shadow. In a shadow case, supply optional `sceneTime` in seconds alongside the browser clock sample. The comparison holds scene time while changing the browser clock, then advances scene time to check that the surface and shadow update together.

### Shared viewport examples

[Viewport Grid](fixtures/viewport-grid.GRAPH.json) uses **Screen Coordinates** to mark the center of a viewport and `u_viewport` to tint it based on its origin. Set `viewport` in a material case to a normalized camera rectangle `[x, y, width, height]`. Optional `viewportChecks` entries pair an alternate `rect` with its expected center `pixel`. The primary camera viewport is saved in the offline scene. [Viewport Mask](fixtures/viewport-mask.GRAPH.json) uses viewport-relative coordinates to cut the surface and the shadow.

## Stage a runtime for manual testing

For manual testing or a deployment, copy the editor into a fresh directory and put the classic script at that copy's regular `js/extra/litegraph.js` path. Serve the original editor directory for the bundled pipeline and the staged directory for the classic pipeline. Each player and export then resolves its own copy of LiteGraph from its deployment. Keep the generated classic file tied to the LiteGraph revision that produced it.

```sh
stage=$(mktemp -d)
tar --exclude=.git -C editor -cf - . | tar -C "$stage" -xf -
cp ../litegraph.js/.lg/classic-build/litegraph.classic.js "$stage/js/extra/litegraph.js"
python3 -m http.server --bind 127.0.0.1 --directory "$stage" 8000
```
