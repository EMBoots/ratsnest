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
These are read by Claude, so they need an API key on the server ([HOSTING.md](HOSTING.md#reading-photos-video-and-documents)), and they're only sent
when you press **Read**.

For good results:
- One photo straight on for the whole rack, then close-ups of each switch and panel, near enough to read the port numbers.
- Light on, no glare. For video, move slowly and stop at each device for a second: the sharpest stills are picked, at most 12.
- Labels at both ends of a cable are the surest way to have it matched. A cable that vanishes into a bundle is listed with an open end, and you
  say where it goes.

Port numbers read from photos are sometimes off by one or two. Hover over a row to see the place in the photo it came from.
