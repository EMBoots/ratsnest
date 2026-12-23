---
name: map-rack
description: Turns photos or a video of network gear (racks, switches, patch panels, cabling), network diagrams and PDFs into a file that Ratsnest's Import takes in. Use when somebody wants a rack, closet or network mapped from pictures or documents.
argument-hint: <folder with the photos>
---

# Map a rack for Ratsnest

The folder or files: $ARGUMENTS

If nothing is named there, ask which folder. You end with one file, `ratsnest-import.json`, which the person drops into Ratsnest's Import window and
looks over there before anything goes on their map.

The helper is `${CLAUDE_SKILL_DIR}/kit.py`: standard library only, run with `python` (or `python3`). Quote the paths.

## 1. See what there is
`python "${CLAUDE_SKILL_DIR}/kit.py" look "<folder>"`

It makes upright copies of the pictures in `<folder>/map-rack/` and numbers them. Those numbers are what `picture` means in the answer.

- **Videos:** `kit.py stills "<video>"` picks the sharpest stills (needs ffmpeg), then run `look` again. Without ffmpeg, tell the person that
  Ratsnest does it too: Import, add the video, **Use my Claude app**, **Save the pictures**. Go on with the photos meanwhile.
- **Configs and spreadsheets:** don't open them. They can hold passwords, and Ratsnest reads them by itself in the browser. Say which ones to drop into
  Import next to your file.
- **Names already on the map** help you match gear: if the person has a saved site file, or this is the Ratsnest folder and they say which site in
  `data/sites/` it is, `kit.py names "<site.json>"` prints only the device names.

## 2. Read them
Read `${CLAUDE_SKILL_DIR}/rules.md` first: it says what to report and in what form. Then:

1. Look at every numbered picture once and work out which gear is the same across them. Before zooming, note the rows of leads: which panel goes to which
   switch, and roughly how many. That shape is often easier to see in the whole picture than close up.
2. Go device by device. Whenever a port number, a label or the end of a cable isn't plainly legible, look closer instead of guessing:
   `kit.py zoom "<folder>" <number> <left> <top> <right> <bottom>` with fractions of the picture from 0 to 1, for example `3 0.1 0.4 0.6 0.55`. It
   prints the file to open. Go through a full switch or patch panel in several strips, each with both ends of the leads in it. Zooming doesn't add detail that a
   small picture doesn't have: once the numbers stay blurred, stop zooming and count, as the rules say. Illegible numbers are never a reason to drop a row
   of leads.
3. Read PDFs and diagrams the ordinary way.
4. Ask the person about what the pictures leave open and they'd know offhand, a few questions at once and at most two rounds: whether a row
   of leads goes straight across (panel 1 to 24 into the switch's top row, say, which settles all of them at once), which of two ports, where a bundle goes, what an unlabelled box is. What they tell you counts as written down. What stays unknown stays null.

## 3. Write it down
Write the answer to `<folder>/map-rack/answer.json`, then run `python "${CLAUDE_SKILL_DIR}/kit.py" pack "<folder>"`

It checks the answer. Look again at whatever it questions, two cables in one port above all, and correct the answer or lower the confidence. Don't
drop or alter something only to quiet it. When it's fine it writes `<folder>/ratsnest-import.json`, with the pictures in it.

## 4. Hand it over
Say in a few lines what you found, what you're least sure of and what would be worth another photo. Then: in Ratsnest, open the site, **Add › Import from
photos or files**, and drop `ratsnest-import.json` in, along with any configs. The `map-rack` folder can be deleted afterwards.
