# Must-have maintenance proposal for WebGLStudio

**Target** [jagenjo/webglstudio.js](https://github.com/jagenjo/webglstudio.js) `master` at `9a215de`

**Review branch** `master_PR`

WebGLStudio's original repository is archived. This proposal records a small maintenance set that can be reviewed on the fork or considered upstream if the original repository reopens.

## Proposed changes

- **Make file-server access explicit.** Start the editor and mobile player in offline mode unless the installation sets `fileserver_enabled` to `true`. Local editing, playback and ZIP export remain available. [Installation setting](../security/fileserver-opt-in.md)
- **Restrict player scene URLs to trusted origins.** Allow same-origin scenes and the configured file-server origin. Show an explanation for blocked URLs. [Player policy](../security/remote-scene-trust.md)
- **Fix editor and export behavior.** Right-drag orbits the current focus at a fixed distance. The dedicated First Person control provides free-look. Keyboard handling stays with the graph canvas, graph double-click opens one inspector, and the shared WebGL canvas can measure text with characters outside the atlas. ZIP export packages the selected LiteGraph runtime and stops fetching files when the package is complete.
- **Harden the optional server apps.** Apply path, input and origin checks to the deployer, FBX converter and Mitsuba server. Mitsuba deployments need an explicit `MITSUBA_ALLOWED_ORIGINS` setting. Review and deploy this commit independently if these services are enabled. [Server changes](../security/serverapps-hardening.md)

## Verification

Run the browser smoke check from the repository root with Node and Chromium.

```sh
WGL_CHROMIUM=/path/to/chromium node test/legacy-compat/verify.mjs
```

The check covers the editor, a saved scene and external graph, camera orbit, graph input and inspector behavior, shared WebGL rendering, desktop and mobile playback, and the ZIP exported by the editor. Set `WGL_CLASSIC` to a generated classic-script bundle to run the same checks with it as well. The repository ships the original bundled LiteGraph.

Both browser runs passed in Chromium with software WebGL. The Mitsuba JavaScript passed syntax checks, and its loopback smoke test covered status, allowed and refused origins, and client cleanup on disconnect. PHP integration and an actual Mitsuba render require their respective runtimes.

Shader Graph expansion and LiteGraph adoption can be proposed as separate changes with their own compatibility evidence.
