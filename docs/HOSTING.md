# Hosting Ratsnest at networking.frankbrown.it

The same setup as Peeg: the NAS runs the app in Docker through Portainer, and a Cloudflare Tunnel publishes it with HTTPS. The tunnel
connects out from the NAS, so no router ports are opened. frankbrown.it is already on Cloudflare, so there's nothing to do there.

## 1. Make the tunnel
1. Cloudflare dashboard → **Zero Trust** → **Networks → Tunnels → Create a tunnel** → **Cloudflared**, name it `ratsnest`.
2. Choose **Docker** and copy the long token after `--token`. That's the `TUNNEL_TOKEN`. Don't run the command; the stack does.
3. **Public hostname**: subdomain `networking`, domain `frankbrown.it`, service type **HTTP** (not HTTPS), URL `ratsnest:8770`.
4. Save. Cloudflare makes the DNS record itself.

It gets its own tunnel because Peeg's runs inside Peeg's stack, on a network where the name `ratsnest` doesn't exist.

## 2. The image
Every push to `main` makes GitHub Actions run the tests, build `ghcr.io/emboots/ratsnest:latest` (Intel and ARM) and publish it. See the
repo's **Actions** tab. The image is public, so Portainer needs no login for it. It holds only the app.

## 3. Make the data folder
For example `/volume1/docker/ratsnest/data`. The app runs as user id **1000** and has to be able to write there. Give the folder to uid 1000,
or set `user:` in the stack to the folder owner's `uid:gid` (use what you set for Peeg). If it's wrong, the container's log says so.

## 4. Deploy
1. Portainer → **Stacks → Add stack** → name `ratsnest` → **Web editor** → paste [`docker-compose.yml`](../docker-compose.yml).
2. **Environment variables**:

   | Name | Value |
   |---|---|
   | `TUNNEL_TOKEN` | the token from step 1 |
   | `RATSNEST_DATA_DIR` | the folder from step 3 |
   | `RATSNEST_LAN_PORT` | optional, default `8770`, for `http://<NAS-IP>:8770` at home |
   | `ANTHROPIC_API_KEY` | optional, see [below](#reading-photos-video-and-documents) |

3. **Deploy the stack.**

## 5. First sign-in
1. Portainer → **Containers → ratsnest → Logs**. Near the top: `enter this setup code: ABCD-EF23`.
2. Open https://networking.frankbrown.it, enter the code, and pick a user name and password. You're the admin.

The code stops a stranger who finds the address first from taking it over. It changes every time the container restarts until there's an account.

The hosted copy starts with its own demo site. To bring one over from your computer: there, **Sites › Save this site as a file**; on the
hosted one, **Sites › Bring in a site file…**. Pictures aren't in that file. To bring those too, copy `data/sites` and `data/files` into the
NAS folder while the stack is stopped.

## People
Your name (top right) → **People…**. Pick what somebody may do, press **Make invite link** and send it. It works once, for 7 days.

| | Look | Change | Delete sites, manage people |
|---|---|---|---|
| Can look | yes | | |
| Can edit | yes | yes | |
| Admin | yes | yes | yes |

Everybody with an account sees every site. A map of your network is worth something to a burglar, so keep the list short. For another lock
in front of it, add a **Cloudflare Access** policy (Zero Trust → Access → Applications) that lets in only your email addresses.

Passwords and sign-ins are stored as hashes. A sign-in lasts 30 days from the last visit. Wrong passwords slow down after five tries.

**Forgot the only admin's password?** Stop the stack, remove that person's block from `accounts.json` in the data folder and start it. If nobody is
left, the log shows a new setup code. The sites aren't touched.

## Reading photos, video and documents
Import reads configs and tables by itself. For photos, video, PDFs and loose documents it asks Claude, and that needs an API key:

1. https://platform.claude.com → **API keys** → create one just for Ratsnest. API use is paid from that account's credit, so put some on it, and set a monthly
   spend limit there.
2. Portainer → **Stacks → ratsnest → Editor**. If your stack is from before this feature, add this line under `environment:` of `ratsnest`:
   `ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}`
3. Under **Environment variables** add `ANTHROPIC_API_KEY` with the key, and update the stack. On your own computer, set the same variable before `python server.py`.

- **Cost:** the review shows roughly what each reading cost. Probably 10 to 50 cents each, more with many pictures. `RATSNEST_AI_DAILY` caps the number of
  readings a day (40).
- **What's sent:** the pictures (made smaller, without the place and time they were taken), a video's stills but not the video, or the document, along with the names of your
  devices. Passwords are taken out of text, but not out of PDFs or photos. Only admins and editors can send something.
- **What's kept:** Ratsnest doesn't store the pictures. Anthropic keeps requests to this model for 30 days.
- **Model:** `claude-opus-5-6`; `RATSNEST_AI_MODEL` picks another. If its safety filter declines a picture, Anthropic's API tries a fallback model by itself.

## Updating
Push to `main`, wait for the Actions build, then Portainer → **Stacks → ratsnest → Editor → Update the stack** with **Re-pull image** on.
Open tabs keep unsaved changes and send them once it's back.

## Backups
Everything is in the data folder. Ratsnest keeps a copy of each site for the last 14 days it was changed, in `backups/`, but on the same disk:
include the folder in your NAS backup.

## If something's wrong
| You see | Look at |
|---|---|
| Cloudflare error 1033 | The tunnel isn't connected: wrong `TUNNEL_TOKEN`, or `ratsnest-tunnel` isn't running |
| Cloudflare error 502, and the `ratsnest` log says something "tried https on this port" | The public hostname's service type is **HTTPS**. Set it to **HTTP**; visitors still get https from Cloudflare |
| Cloudflare error 502, nothing in the `ratsnest` log | The address is wrong: `ratsnest:8770` from its own tunnel, `<NAS-IP>:8770` from another stack's (such as Peeg's). `ratsnest-tunnel`'s log says what it tried |
| `denied` or `unauthorized` when deploying | The image has become private: GitHub → your profile → **Packages → ratsnest → Package settings** |
| "The data folder isn't writable" in the log | Step 3 |
| "Reading this needs an API key" in Import, though you set one | The line in step 2 of [Reading photos](#reading-photos-video-and-documents) is missing from the stack, or it wasn't updated |
| Page without fonts or a 3D view | The container needs the internet once, to fetch Three.js and the fonts |
