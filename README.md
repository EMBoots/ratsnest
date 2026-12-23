# Ratsnest

A 3D map of your network with the documentation living inside it. Stand racks in rooms, fill them, cable them port to port, and write
pages that stay linked to the real thing.

("Ratsnest" is a working title: it's what circuit designers call wiring nobody has routed yet.)

## Start it

Double-click `start.bat`, or:

```powershell
python server.py
```

Then open http://localhost:8770. It needs Python 3 and nothing else. The first start needs the internet, to fetch Three.js, the Markdown
libraries and the fonts; after that they come from `data/libs/` and it works offline.

It opens on **The Burrow**, a made-up office with a few faults planted in it (see the Checks tab). **Sites › New site…** gives you an empty floor.

## What it does

- **The whole building.** Rooms, cabinets, wall racks, wall jacks, access points, cameras, desks, and the cable runs between them.
- **Port-to-port cabling.** Click a port, press `C`, click the other one. Patch panels and wall jacks pass through, so clicking any port shows
  the whole path from end to end.
- **Import.** Photos or a video of the rack, switch, router and firewall configs, port maps in Excel, CSV or Word, PDFs and diagrams. You look over
  what was found before it goes on the map. See [docs/IMPORT.md](docs/IMPORT.md).
- **Pages linked both ways.** Type `[[` for a device, port, rack, cable or page, `/` for blocks. Port maps, rack drawings and connection tables
  in a page are live. Clicking a link flies the 3D view there, and each device lists the pages that mention it.
- **Unplug.** Press `P` and click anything to see what would lose power or the network, counting PoE, power strips, UPSs and backup links.
  Nothing really changes. Checks ranks the weak spots.
- **Checks.** Duplicate addresses, devices that need PoE and don't get it, unknown power, things nobody has looked at in months.
- **Cable list** with labels you can type straight in, and a CSV for the label printer.
- **Your own models**, colouring by VLAN or cable type, X-ray, rack fronts and backs, light and dark.

| Key | | Key | |
|---|---|---|---|
| `/` or `Ctrl K` | Find anything | `X` | X-ray |
| `F` | Go to what's selected | `P` | Unplug |
| `C` | Connect the selected port | `I` | Way to the internet |
| `G` | Move | `1` `3` `7` `Home` | Front, back, plan, whole site |
| `R` | Turn while placing | `Shift D` | Duplicate |
| `Del` | Delete | `Ctrl Z` `Ctrl Y` | Undo, redo |

## Hosting it

There's a Docker image and a Portainer stack with a Cloudflare Tunnel: see [docs/HOSTING.md](docs/HOSTING.md). Hosted, everyone signs in, and each
person can look, edit or be an admin. Started from `start.bat` it answers only this computer and there's no signing in.

## Your data

Everything is in `data/`: one JSON file per site in `sites/`, pictures in `files/`, one backup per day of use in `backups/` (the last 14), and
deleted sites in `trash/`. Copy the folder to back it up.

## Limits

- Photos, video, PDFs and loose documents are read by Claude: with the `/map-rack` command in Claude Code, in your own Claude app with
  some copying and pasting, or by Ratsnest with your own Anthropic API key, which costs a little each time. Configs and tables need neither.
- Everyone with an account sees every site; there's no sharing per site.
- It's a map you keep, not a monitor: it doesn't scan the network or know whether something is really up.
- Two windows on the same site don't merge. The second one to save is asked which version to keep.
