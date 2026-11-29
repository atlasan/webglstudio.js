# Must-have maintenance proposal for WebGLStudio

**Target** [jagenjo/webglstudio.js](https://github.com/jagenjo/webglstudio.js) `master` at `9a215de`

**Review** [Merged PR #1](https://github.com/atlasan/webglstudio.js/pull/1)

WebGLStudio's original repository is archived. This proposal records a small maintenance set that can be reviewed on the fork or considered upstream if the original repository reopens.

## Proposed changes

- **Make file-server access explicit.** Start the editor and mobile player in offline mode unless the installation sets `fileserver_enabled` to `true`. Local editing, playback and ZIP export remain available. [Installation setting](../security/fileserver-opt-in.md)
- **Restrict player scene URLs to trusted origins.** Allow same-origin scenes and the configured file-server origin, including when a scene request redirects. Show an explanation for blocked URLs. [Player policy](../security/remote-scene-trust.md)
- **Fix editor and export behavior.** Right-drag orbits the current focus at a fixed distance. The dedicated First Person control provides free-look. Keyboard handling stays with the graph canvas, graph double-click opens one inspector, and the shared WebGL canvas can measure text with characters outside the atlas. ZIP export packages the selected LiteGraph runtime and stops fetching files when the package is complete.
- **Harden the optional server apps.** Apply path, input and origin checks to the deployer, FBX converter and Mitsuba server. Mitsuba deployments need an explicit `MITSUBA_ALLOWED_ORIGINS` setting. Review and deploy this commit independently if these services are enabled. [Server changes](../security/serverapps-hardening.md)

## Verification

Run the browser smoke check from the repository root with Node and Chromium.

```sh
WGL_CHROMIUM=/path/to/chromium node test/legacy-compat/baseline.mjs
```

The check covers the editor, a saved scene and external graph, camera orbit, graph input and inspector behavior, shared WebGL rendering, desktop and mobile playback, trusted and untrusted scene redirects, and the ZIP exported by the editor. Set `WGL_CLASSIC` to a generated classic-script bundle to run the same checks with it as well. The repository ships the original bundled LiteGraph.

Both browser runs passed in Chromium with software WebGL. PHP 8.3 checks covered syntax, deployment of a scene and asset, deployment reports and cleanup, and conversion and cleanup of an uploaded FBX mesh.

The Mitsuba process lifecycle tests cover disconnects during upload, extraction, rendering and tone mapping, plus process failure and render replacement.

```sh
node test/mitsuba/lifecycle.test.cjs
```

A loopback WebSocket check with Mitsuba 0.5.0 rendered an 8×8 EXR and tone-mapped it to PNG. A separate disconnect during an active render stopped the worker and removed the client directory. The archived Linux binary occasionally crashed in thread-affinity setup even when run directly. The repeatable integration check used the renderer’s single-worker option (`-p 1`).

Shader Graph expansion and LiteGraph adoption can be proposed as separate changes with their own compatibility evidence.
