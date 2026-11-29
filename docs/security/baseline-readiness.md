# WebGLStudio baseline readiness

Reviewed 2026-11-29 against Atlasan `master` at `09bc5ef`, the merge of [PR #1](https://github.com/atlasan/webglstudio.js/pull/1). This is a source and regression review of the editor and its optional services.

## Release scope

The offline editor, desktop and mobile playback, and offline ZIP export passed in Chromium with software WebGL using both bundled LiteGraph and the generated classic-script build. This establishes a baseline for trusted projects on localhost or a private, access-controlled LAN. Keep the editor and optional services off the public internet.

## Boundaries of the LAN baseline

| Area | Work required to support public exposure |
| --- | --- |
| Shared projects and LiteFileSystem | Run untrusted projects on a separate origin from editor sessions. Script components, graphs and external scripts are intentional project features. The player checks the final scene origin, but an upload from another user can still share the editor origin. Review stored names and other untrusted fields rendered as HTML. Verify the separately installed PHP and database backend, including account, folder and upload permissions. |
| Mitsuba renderer | Require authentication at the service boundary and run the renderer and archive extractor with isolated, least-privilege workers. Bound upload bytes, expanded archive size, per-job time, disk and memory. Apply an outbound network policy to resource downloads. The origin allowlist and simultaneous-client cap are only part of this boundary. |
| FBX conversion | Restrict service access and isolate the bundled native converter. Add per-client quotas, a conversion time limit and a disk budget. Confirm redistribution rights for the bundled Autodesk SDK before packaging it for distribution. |
| Project deployer and proxy | Restrict the deployer to authorized operators. Limit outbound destinations, including redirects, and serve deployment output with server-side execution disabled. Audit any installed `proxy.php` separately. The editor references that endpoint, and the repository does not supply it. |

For static hosting, serve the `editor/` tree and omit the file-server backend and optional services. `fileserver_enabled: false` controls the client. The web server controls which installed endpoints are reachable. [File-server setup](fileserver-opt-in.md) · [Scene trust](remote-scene-trust.md) · [Server app changes](serverapps-hardening.md)

## Maintenance checks

- The follow-up branch vendors both JSZip 3.10.2 browser distributions. WebGLStudio reads ZIPs during import and writes them during export, so the browser suite exercises a compressed nested asset import and opens an actual exported ZIP. [JSZip release history](https://github.com/Stuk/jszip/blob/v3.10.2/CHANGES.md)
- The Mitsuba npm lockfile returned zero advisories from `npm audit --omit=dev`. Vendored browser code and native binaries require a separate inventory. CodeMirror 5.12.1, the standalone pako bundle, and the Lite libraries still need review before broader deployment.
- The baseline workflow runs the bundled LiteGraph browser smoke suite, the Mitsuba listener and lifecycle tests, and PHP lint on pull requests. Set `WGL_CLASSIC` locally to run the same browser suite with a generated classic-script build. Hardware WebGL and Firefox/Safari coverage remain unverified. PR #1 verified PHP 8.3 deployment and FBX conversion and a real Mitsuba 0.5.0 render with one worker. The archived renderer intermittently failed in multithreaded startup in that environment. [Reproduction commands for the regression suites](../upstream/MUST_HAVE.md)

## Branch alignment

- `master` is Atlasan’s merged baseline. `master_PR` identifies the reviewed proposal already merged into it. Original upstream `master` was at `9a215de` at review time.
- `audit/baseline-readiness` starts at Atlasan’s merged baseline and carries this review, the ZIP dependency update, LAN defaults, and CI. The Shader Graph and depth-effects work has its own branch and compatibility scope. Keep LiteGraph adoption and nunuStudio validation separate from the baseline release.
