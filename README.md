# GhostBench

**A Snap SPECS Lens that walks you through a bench-top assembly without taking either hand off the parts.**

Learn AR with SPECS — Round 3. Built with Lens Studio 5.25 + Snap SPECS + TypeScript.

## What it does

Five parts (base plate, pole, arm, shade, bulb) sit on a tray. One at a time, a translucent
**cyan ghost outline** appears floating exactly where the next part belongs, just above the bench,
with a thin arrow running from the tray to the ghost. Drag the part onto the ghost and it snaps
solid; the next ghost fades in. A world-space step card names the part and repeats the one
instruction: *drag it onto the cyan ghost*.

Nothing to press, nothing to swipe — both hands stay free, which is the point of an assembly
aid. When all five are placed the card reads **ALL DONE** and a REPLAY chip appears.

## Try it

1. Install [Lens Studio](https://www.spectacles.com/creator/) 5.25 or newer.
2. Open `GhostBench/Project.esproj`.
3. Press **Preview Lens**, pick any Interactive device profile (the SPECS 27 profile ships
   with the project).
4. Drag `Part_A` … `Part_E` onto the matching cyan ghost.

## Repo layout

```
GhostBench/            Lens Studio project (scene, meshes, materials, render target, scripts)
  Assets/Scripts/GhostBenchMain.ts   the whole lens: state machine, drag/snap logic, world-space UI
  Assets/Audio/                        click / ok / wrong cues
  Assets/Scene.scene                   bench, tray, five parts, five ghosts, step card
  Assets/Echopark.hdr                  environment lighting
evpost/                design brief, submission copy, screenshots, sound assets
tools/                 the Linux-side MCP drivers used to build and verify the lens
```

## How it works

`GhostBenchMain.ts` is a small state machine (`play` → `between` → `done`) over five `PartRT`
and five `GhostRT` records:

- Each part subscribes to `ManipulationStartEvent` / `ManipulationEndEvent` and reports its drop
  position to `onDrop()`.
- `onDrop()` checks `part.index === step` **and** distance to the active ghost (< `SNAP_SCREEN_DIST`)
  before calling `snapPart()`; otherwise the part tweens back to its rest slot on the tray.
- Only the active ghost is enabled, so the player is never guessing which outline is live.
- `allPlaced()` flips the phase to `done`, reveals the REPLAY chip and writes ALL DONE on the card.

The scene is laid out in world space (bench top at y≈‑65, parts and ghosts parented to a single
root at `[0,-123.9,-131.5]`), so the guidance stays glued to the bench if the world shifts.

## Honesty notes

- This is a **guidance** lens: it tells you where each part goes and confirms the drop. It does not
  measure fit, torque or alignment quality.
- Interaction here is a mouse drag in the Lens Studio preview. On a Spectacles-style SPECS device
  the same `Drag` command maps to the handInteraction path.

## Credits

Round 3 entry for [Learn AR with SPECS](https://learn-specs.devpost.com/). Scene assets are the
stock Lens Studio primitives; environment map `Echopark.hdr` ships with Lens Studio.
