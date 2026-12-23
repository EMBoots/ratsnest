# Agent guide – Ratsnest

A 3D network map with linked documentation. A sibling of Peeg (https://github.com/EMBoots/fb-garage) in looks and rules. README.md says what it does.

## Run and test
```powershell
python server.py                        # http://localhost:8770 (RATSNEST_PORT, RATSNEST_DATA to change)
npm test                                # tracing, outages, checks, importing (Node's own runner, no packages)
python tests/test_server.py             # the server, on a spare port with throwaway data
python tests/test_map_rack.py           # the /map-rack helper (the video test needs ffmpeg)
python reader.py                        # after changing the prompts or the answer schema: writes rules.md for /map-rack again
$env:RATSNEST_AUTH=1; $env:RATSNEST_PORT=8771; $env:RATSNEST_DATA="$env:TEMP\rn"; python server.py   # try hosted mode here
```

## Ground rules
- **Stack:** Python stdlib on the server, vanilla ES modules + Three.js 0.160 in the browser. No build step, no packages. Libraries and fonts go
  through `libs.py`, which fetches each once and serves it under `/lib/`.
- **Escape** every stored value that goes into HTML with `esc()`. Markdown goes through `mdHtml` (DOMPurify). No inline scripts: the CSP blocks them.
- **No emojis in the UI.** Line icons are in `I` (`core.js`). Colours only through the CSS variables, so both themes work.
- **Change hardware through `edit()`** and pages through `editPages()`/`writePage()` in `store.js`, or undo and saving miss it.
- **Hosted, everything needs a sign-in** except what `PUBLIC` in `server.py` lists. Anything other than `RATSNEST_HOST=127.0.0.1` turns it on.
  New routes that write go through `allow()`; in the browser, `S.ro` / `looking()` is the look-only role. The server has the last word.
- **Import** ends in a draft (`app/js/import/draft.js` says what's in it) that a person looks over; no source writes to the site by itself. Configs and
  tables stay in the browser. Only `reader.py` talks to the Claude API, only after somebody presses Read, with that person's own
  key. There's no key for the whole server, and keys never go back to a browser.
  The other ways are by hand through somebody's Claude app (`askText`, `readAnswer`), and the `/map-rack` command in Claude Code, whose file
  `readImport` takes in. Never use a claude.ai login or its tokens: Anthropic doesn't allow it.
- A new `.py` module goes in the Dockerfile's `COPY` line too (a test checks).
- Commits and PRs carry no AI co-author or "generated with" lines.
- The owner's sites are in `data/`. Test in a site you make yourself, and clean up after.

## Where things are
| File | |
|---|---|
| `server.py`, `libs.py` | saving with revisions, uploads, static files; library cache |
| `accounts.py` | people, roles, invite links, sign-ins, slowing down guesses |
| `reader.py` | reading photos and documents with Claude: prompts, answer schema, background jobs, daily limit |
| `.claude/skills/map-rack/` | the `/map-rack` command: `SKILL.md` the steps, `kit.py` upright copies, zooming, stills, checking and packing; `rules.md` is generated |
| `Dockerfile`, `docker-compose.yml`, `.github/` | the image, the Portainer stack, the build (`docs/HOSTING.md`) |
| `app/js/login.js`, `app/js/ui/account.js` | the sign-in page; the account menu and People |
| `app/js/catalog.js` | device models and where their ports are |
| `app/js/net.js` | no DOM: tracing, outage simulation, weak spots, checks |
| `app/js/viewer.js`, `shapes.js` | Three.js: building the scene, picking, placing, camera |
| `app/js/scene.js` | toolbar and modes (connect, place, unplug), labels, post-its |
| `app/js/store.js` | the open site, undo, saving, conflicts |
| `app/js/import/` | no DOM except `media.js`: `configs.js` (platforms), `tables.js` (Excel, CSV, Word), `ai.js` (Claude's answers, taking secrets out), `draft.js` (matching with the site, building) |
| `app/js/ui/import.js` | the Import window |
| `app/js/editor.js` | the page editor, ported from Peeg's `noteeditor.js` |
| `app/js/ui/` | panels, tabs, pages, cable list, search |

## Conventions
- Catalog sizes are mm from the middle of the front; the 3D world is metres, +y up, rack fronts face +z.
- Port ids: `1`, `sfp1`, `wan1`, `con`, `psu1`, `out1`. The back of a panel or jack port is the same id + `r`.
- In pages: `[[dev:id|name]]` (also `port:dev:port`, `rack`, `cable`, `pg`), and on their own line `{{ports:id|name}}`, `{{rack:…}}`,
  `{{cables:…}}`, `{{view:x,y,z,x,y,z|name}}`. The name is a fallback; the live one is shown.
- Parts talk over the small event bus in `core.js` (`on`, `emit`).
- Anything the editor can show has to survive `toMd(mdHtml(x))`. If it doesn't, it's lost on save.
