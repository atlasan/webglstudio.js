# Install WebGLStudio on localhost or a trusted LAN

This fork is intended for localhost and private, access-controlled LANs. Restrict access to trusted users and projects. WebGLStudio scenes can contain executable scripts and graphs. Keep the editor, file server, and optional services off the public internet.

## Default setup

From the repository root, serve the editor on localhost:

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory editor
```

Open `http://127.0.0.1:8000/`. The editor can open, edit, save and export local scenes with the default `"fileserver_enabled": false`. Serve only `editor/` and leave the optional services uninstalled unless you need them.

For LAN access, configure your web server and firewall to allow only your intended private subnet or trusted clients. Use HTTPS and access controls if the installation handles accounts or credentials.

## Optional services

- **LiteFileSystem** requires PHP and MySQL. Follow its [installation guide](https://github.com/jagenjo/litefilesystem.js/blob/master/INSTALL.md), then set `"fileserver_enabled": true` in `editor/config.json` and configure the server and file URLs. Restrict access at the web server. The editor setting controls client requests. [File-server controls](docs/security/fileserver-opt-in.md)
- **Mitsuba** listens on `127.0.0.1` by default. If a separate LAN host needs to connect directly, set `MITSUBA_BIND_ADDRESS` to the private interface address, keep the port behind the LAN firewall, and list the exact editor origins in `MITSUBA_ALLOWED_ORIGINS`. [Server app setup](docs/security/serverapps-hardening.md)
- **FBX conversion and project deployment** should stay on restricted endpoints accessible only to their intended operators. [Baseline deployment review](docs/security/baseline-readiness.md)
