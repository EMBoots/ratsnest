# Importing

**Add › Import from photos or files** (also in the site menu, and `/` then "import"). Drop in anything below, several at once if you like: a photo,
the config and the port map of one switch are put together into one switch. Then you look over what was found, correct it and add it. Nothing
changes on the map before that, what's there already stays where it is, and one Undo takes it all back.

Rows marked **A guess** start unticked. A cable whose port is taken on the map also starts unticked; ticking it swaps the cable. Importing the
same thing again finds what's already there, as long as the names match.

## Configs
Paste or drop the running config as text. It's read in your browser and never sent anywhere; passwords and keys in it are ignored.

| Platform | What to give it |
|---|---|
| Cisco IOS, IOS-XE, NX-OS, ASA | `show running-config` |
| Arista EOS | `show running-config` |
| Aruba AOS-CX, and AOS-S / ProCurve | `show running-config` |
| Juniper Junos | `show configuration`, with or without `display set` |
| MikroTik RouterOS | `/export` |
| FortiGate | the backup file, not encrypted |
| Palo Alto | the XML, or `set` format |
| pfSense, OPNsense | the XML backup, not encrypted |
| EdgeOS, VyOS | `show configuration`, either form |
| UniFi | the device list as JSON: signed in to the controller, open `/proxy/network/api/s/default/stat/device` and save the page (`/api/s/default/stat/device` on a self-hosted one) |

Other configs that look like Cisco's are tried the same way.

**A config says what ports a switch has, not what's plugged into them.** For the cables, add the neighbour list to the same file, or paste it:

| | |
|---|---|
| Cisco, Arista | `show cdp neighbors detail` or `show lldp neighbors detail` |
| Aruba | `show lldp neighbor-info` (AOS-CX), `show lldp info remote-device` (AOS-S) |
| Juniper | `show lldp neighbors` |
| MikroTik | `/ip neighbor print detail` |

Include the line with the prompt (`SW-CORE#show cdp …`), because that's where the switch's name is. Port descriptions such as "Uplink to SW-2F" become
suggestions. The UniFi list has its uplinks in it.

Can't be read: UniFi `.unf` and SonicWall `.exp` backups (encrypted), and Meraki, which has no config file. A cable list from their
dashboards works as a port map.

## Port maps, cable lists, inventories
Excel (`.xlsx`), CSV, Word tables (`.docx`), Markdown tables, or cells pasted from a spreadsheet. Also read in your browser. The columns are recognised by their
headings; open **what the columns are** to correct them. Useful ones: device and port at each end, patch panel port, wall jack, what's on
the port, cable label, colour, type, VLAN. With a patch panel or jack column the run is cabled through it. An inventory with names, models, IP
addresses, serials, rack and U fills in devices. Ratsnest's own cable list CSV reads back in.

## Photos, video, PDFs and other documents
These are read by Claude, in one of three ways. All of them end in the same list to look over.

| | Uses | |
|---|---|---|
| [Claude Code](#with-claude-code) | your Claude account, personal or work | Reads most closely: it zooms in on ports and labels and asks you about what it can't see |
| [Your Claude app](#with-your-claude-app) | your claude.ai account | Copying and pasting by hand, nothing to install |
| [Your API key](#your-api-key) | an Anthropic Console account | By itself, inside Ratsnest |

For good results:
- One photo straight on for the whole rack, then close-ups of each switch and panel, near enough to read the port numbers.
- Light on, no glare. For video, move slowly and stop at each device for a second: the sharpest stills are picked, at most 12.
- Labels at both ends of a cable are the surest way to have it matched. A cable that vanishes into a bundle is listed with an open end, and you
  say where it goes.

Rows of short leads between a panel and a switch are listed even when the port numbers are too small to read. Those ports are counted, so check the first and the
last lead of each row: if both are right, the ones in between usually are too.

Port numbers read from photos are sometimes off by one or two. Hover over a row to see the photo it came from.

### With Claude Code
Put the photos, videos and PDFs of one place in a folder. Start Claude Code in the Ratsnest folder and type:

```
/map-rack C:\Users\me\Pictures\comms closet
```

It goes through the pictures, looks closer where it has to, asks a few questions and leaves `ratsnest-import.json` in that folder. Drop that file in the
Import window, along with any configs. The `map-rack` folder it made next to it can be deleted.

- **Needs** Python 3. Zooming in works on Windows as it is; elsewhere it takes Pillow (`pip install pillow`) or ffmpeg.
- **Videos** need ffmpeg. Without it, add the video in the Import window, press **Use my Claude app**, then **Save the pictures**, and put those in the folder.
- **Configs and spreadsheets** it leaves alone, because they can hold passwords. Ratsnest reads them by itself.
- **What's sent:** the pictures and documents go to Anthropic under the account Claude Code is signed in with, by that account's terms.

To have the command in every folder, or on a computer without Ratsnest, copy it to your own skills:

```powershell
Copy-Item -Recurse -Force .claude\skills\map-rack (New-Item -ItemType Directory -Force "$HOME\.claude\skills")
```

**At work** it's the same command: sign Claude Code in with your work account, and that's the account it uses. Ratsnest itself never sees the sign-in. Check
first that your employer is fine with pictures of the network going to Claude. If `/map-rack` doesn't show up there, an admin may have limited which
skills can be used; they can also hand it out to everybody.

### With your Claude app
Works with a personal claude.ai account, free or paid, and counts towards its limits. Add the files in the Import window, press **Use my Claude app**, and:

1. **Copy the question** and paste it into a new chat with Claude.
2. Attach the pictures in the order shown, and send it. Claude's app doesn't take videos: **Save the pictures** gives you the sharpest stills from
   yours. A PDF you attach yourself; plain text is in the question already, without its passwords.
3. Copy the code block Claude answers with, paste it back and press **Use this answer**.

More than 16 pictures, or photos and documents together, take one chat after the other. If the answer breaks off, ask Claude to write it out again in one
piece. The review shows which photo something came from, but not the spot in it; reading with an API key shows that too.

Why by hand: Anthropic doesn't let other apps sign in with a claude.ai account. The copying keeps Ratsnest out of it.

### Your API key
With a key it goes by itself. Everybody uses their own, and pays for their own readings. The Max, Ultra and Team plans of claude.ai come with
[monthly API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) that can pay for it.

1. Sign in at https://platform.claude.com (a Claude Console account, separate from claude.ai) and put some credit on it.
2. **API keys → Create key**. Make it a personal key for a **single workspace**; a key for the whole organization doesn't work here. Setting a monthly spend
   limit for that workspace is a good idea.
3. In Ratsnest: your name (top right) → **Anthropic API key…**, or **Add your key** in the Import window. On your own computer, where there's no
   signing in, it's only in the Import window. The key is checked with Anthropic, which costs nothing, and then kept.

- **Cost:** the review shows roughly what each reading cost. Probably 10 to 50 cents each, more with many pictures. Everybody gets 40 readings a day.
- **What's sent:** the pictures (made smaller, without the place and time they were taken), a video's stills but not the video, or the document, along with the
  names of your devices. Passwords are taken out of text, but not out of PDFs or photos.
- **What's kept:** Ratsnest doesn't store the pictures. Anthropic keeps requests to this model for 30 days. Your key stays on the server until you
  take it out; nobody sees it in Ratsnest, but whoever runs the server could get at it.
- **At work:** an Enterprise plan of claude.ai doesn't include API credits, so a key comes from your company's Claude Console organization. If that has
  zero data retention, the server needs [another model](HOSTING.md#reading-photos-video-and-documents).
- **Model:** Claude Opus 5.6. If its safety filter declines a picture, Anthropic's API tries a fallback model by itself.
