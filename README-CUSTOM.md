# Smart Connections 3.0.80 — Custom Worktree

Preserved: Smart Chat, Smart Lookup and all embedding adapters (OpenAI / Ollama / Gemini / LM Studio / Transformers). No v4 dependencies.

## Sibling dependency SHAs (pinned)

These are the exact commits expected to be checked out next to this worktree:

| Repository            | SHA            |
| --------------------- | -------------- |
| jsbrains              | `ce34dfaf00`   |
| obsidian-smart-env    | `8646c89454`   |
| smart-chat-obsidian   | `810a138338`   |
| smart-context-obsidian| `06a93b6b`     |

Layout expected at the parent of this worktree (`F:\Herbert\Codes\Imported\`):

```
jsbrains/                    (monorepo, workspaces ../jsbrains/*)
obsidian-smart-env/
smart-chat-obsidian/
smart-context-obsidian/
obsidian-smart-connections-3.0.80-custom/   (this worktree)
```

## Setup

```powershell
npm install          # resolves pinned siblings + vendor/smart-plugins-obsidian (local file: dep)
```

Do not run `npm audit fix`. `package-lock.json` may be updated by `npm install` as a formatting/install result; do not edit it by hand.

## Build

```powershell
npm run build        # invokes: node --preserve-symlinks esbuild.js
```

`--preserve-symlinks` keeps module resolution inside this worktree's `node_modules` (sibling repos are linked via junctions).

## Vendored package

`vendor/smart-plugins-obsidian` is a local ESM package providing the utilities
once shipped by the now private/deleted `brianpetro/smart-plugins-obsidian`
repository and consumed by `obsidian-smart-env/sc_oauth.js`. It mirrors the
shipped v3.0.80 bundle contract (`main.js` `// node_modules/obsidian-smart-env/
node_modules/smart-plugins-obsidian/utils.js`):

- `get_smart_server_url()` — returns `window.SMART_SERVER_URL_OVERRIDE` if set,
  else `https://connect.smartconnections.app`
- `fetch_plugin_zip(repo, token)` — `requestUrl` POST to
  `` `${get_smart_server_url()}/plugin_download` `` with JSON body
  `{ repo }`, `Content-Type: application/json` and `Authorization: Bearer
  <token>`; rejects non-200 and validates the response starts with the ZIP
  local-file signature (`0x04034b50`)
- `parse_zip_into_files(zipData)` — parses local file headers in sequence,
  handling stored (0) and deflate (8) via `window.require('zlib')`
  `inflateRawSync` and optional data descriptors (GPBF bit 3); returns
  `{ files: [{ fileName, data: Uint8Array }], pluginManifest }`
- `write_files_with_adapter(adapter, baseFolder, files)` — mkdirs `baseFolder`
  if missing, then writes each `fileName` via `adapter.writeBinary` with a
  `btoa` text fallback when the adapter lacks `writeBinary`
- `enable_plugin(app, plugin_id)` — `app.plugins.enablePlugin`, adds to
  `enabledPlugins`, `requestSaveConfig`, `loadManifests`

Only Obsidian's `requestUrl` is imported; `Buffer`/zlib come from the Obsidian
runtime as in the shipped bundle. No secrets are stored in source.

## Output

`npm run build` emits `dist/main.js`, `dist/manifest.json` and `dist/styles.css`.

## Validated behavior

- `DEFAULT_OPEN_ROUTER_API_KEY` is defined as `JSON.stringify(env ?? '')` so the esbuild `define` always receives a string.
- OAuth import/install flow (`sc_oauth.js`) bundles unchanged, preserving historical OAuth behavior.