# bc-portable-server

Self-hosted server for [Bondage Club](https://gitgud.io/BondageProjects/Bondage-College) written in TypeScript for Deno, using embedded SQLite instead of MongoDB and serving the client files directly so you don't need Docker or Nginx.

## Quick start

### Using a release binary

1. Download `server.exe` (Windows) or `server-linux` (Linux x86_64) from Releases into this folder.
2. Fetch the upstream Bondage Club client (`Bondage-College/BondageClub/`):
   - Windows: run `update-client.bat`
   - Linux: run `chmod +x update-client.sh && ./update-client.sh`
3. Start the server:
   - Windows: run `start-server.bat` (or `.\server.exe`)
   - Linux: run `./start-server.sh` (or `./server-linux`)

Open `http://localhost/BondageClub/` in your browser. If port `80` is already in use, the server falls back to port `4288` (`http://localhost:4288/BondageClub/`).

### Running from source

Requires [Deno](https://deno.com/) 2.9.8+.

1. Run `update-client.bat` / `./update-client.sh` to clone the client.
2. Start the server:
   ```bash
   cd server
   deno task dev
   ```

## Updating the client

Run `update-client.bat` (Windows) or `./update-client.sh` (Linux), then refresh the browser. Client files in `Bondage-College/BondageClub/` aren't modified on disk; server routing and mod scripts are injected when `index.html` is served.

## Configuration

Settings are read from `config.json` (generated automatically if missing):

```json
{
  "port": 80,
  "fallbackPort": 4288,
  "host": "0.0.0.0",
  "environment": "PROD",
  "databasePath": "./bondageclub.sqlite",
  "clientPath": "./Bondage-College/BondageClub",
  "customScriptsPath": "./custom-scripts",
  "maxHttpBufferSize": 2000000,
  "ipConnectionLimit": 64,
  "ipConnectionRateLimit": 30,
  "clientMessageRateLimit": 100,
  "maxIpAccountPerDay": 12,
  "maxIpAccountPerHour": 4,
  "logLevel": "standard"
}
```

CLI flags:
- `--port <number>`: override listen port
- `--host <addr>`: override bind address
- `--verbose` / `-v`: log logins, room activity, and delayed DB flushes

## Mods

Drop `.js` files into `custom-scripts/` to inject them into `index.html` on load (see `custom-scripts/example-mod.js.disabled`).

## Building from source

```bash
cd server

# Type check & tests
deno check src/main.ts src/server.test.ts
deno test --allow-read --allow-write --allow-net --allow-env src/server.test.ts

# Standalone binaries
deno task compile:win
deno task compile:linux
```

## Credits

- [Ben987/Bondage-Club-Server](https://github.com/Ben987/Bondage-Club-Server): upstream server protocol and type definitions
- [BondageProjects/Bondage-College](https://gitgud.io/BondageProjects/Bondage-College): game client (not bundled; fetched directly from upstream)
- [Jomshir98/bondage-club-mod-sdk](https://github.com/Jomshir98/bondage-club-mod-sdk): `bcModSdk`

Upstream does not specify an open-source license, so this repository does not include a `LICENSE` file and does not redistribute any upstream client assets.
