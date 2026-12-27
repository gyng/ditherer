# 135 — Mixer tab

Status: Queued, not started

Bring back Mixer as its own tab, as a simpler Live.

## Where things stand

- Live replaced Mixer in b6bdab2 (see "Live replaces Mixer" in [132](132-live-shows.md)). Mixer was a
  panel of its own beside Filters, Layers and History until then: 7889ce2 has the last version.
- `App/AudioMixer` and `App/AudioGraph` still exist and show in Live → Sound. `Shell/PanelMenu` lists the panels,
  and `Shell/liveTabs.ts` sends the audio commands to Sound.

## Scope

Mixer is for simply making the picture react to sound while editing. Live is for performing to an audience.

- A panel beside Filters, Layers, History and Live, not a mode. Opening it starts and ends no show.
- It has the sound input, the mappings, beat swap and Clear mix. No pads, decks, output or other show controls.
- It shares the sound input and mappings with Live. During a show, edits go to the show's copy as they do
  now, and the panel says so.
- Live opens through `audio.editing` (`Shell/index.tsx`), so the two panels need open states of their own.
- Mappings are edited only in Mixer. Live's Sound tab keeps tempo and links to Mixer, and the audio commands and
  the filter menu open Mixer. The accepted cost is leaving Live to change mappings during a show.
