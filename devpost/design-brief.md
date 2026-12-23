---
status: final
---

# Design brief: GhostBench

<!-- Autonomous run: the learner role was played by the builder (no human in the loop), so every
     value below is a decision taken and signed off by the runner. Defaults marked (default). -->

## The one spatial moment

You stand at a workbench with both hands busy holding a lamp part. A translucent cyan ghost
outline hangs exactly where that part belongs, just above the bench surface, with a thin arrow
pointing from the tray to the ghost. You look at the ghost, press the part in, it turns solid, and
the next ghost fades in. Nothing is held, nothing is swiped, and your eyes never leave the work.

## Why it belongs on glasses

- Uses: **draws in the world** (the ghost outline sits on the real bench, in the real assembly
  position) and **leaves your body free** (both hands hold real parts; the instructions are in your
  view, not in your hand).
- Why it is better than the phone or laptop version: a phone manual costs a hand and lives on a
  screen across the room; a laptop is not on the bench at all. GhostBench puts the drawing on the
  bench itself, so the same focal plane carries both the instruction and the workpiece, and a
  co-worker standing next to you sees the same ghosts in the same physical spots.

## Product or overlay

- Type: **product** — the virtual guide is the experience, overlaid on a virtual bench.
- What the real version would sense: the bench surface, which part is in the hand, and the
  inserted/connected state of each step (vision + hand tracking).
- Stand-in for the preview: a virtual bench with five primitive parts labelled **A–E**, one ghost
  active at a time, and a generous snap radius. No real recognition; the "which part" decision is
  made by which part is dragged.

## Where things live

All sizes and distances in centimetres. Scene units are metres; convert cm → m in code.
Camera starts standing, eye height ~150 cm, looking slightly down at the bench.

- Bench top: centre `(0, 75, -80)`, 120 × 60 cm, 4 cm thick, warm grey; matte top.
- Part tray: right end of the bench top, centre `(42, 78, -80)`; five parts in a row, 12 cm apart,
  each with a letter label (A–E) floating 6 cm above it.
- Assembly anchor: lamp base ghost at `(-30, 78, -80)`; the lamp builds upward from there
  (base → pole → arm → shade → bulb), so each step's ghost is stacked on the previous solid part.
- Step card: floating panel centred `(-8, 108, -95)`, 30 × 18 cm, facing the user, translucent
  deep-teal with light text: `STEP n / 5`, the instruction line, and five progress dots.
- Controls: two chips on the lower-right of the step card, `NEXT` and `BACK`, each ≥ 8 cm wide;
  keys `N` / `B` do the same jobs.
- Attention cue: a small arrow chip pinned to the left edge of the step card plus a soft chime.

## Hands and input

- **Grab / drag**: SIK grab on a tray part; drag it over its ghost; release within 12 cm snaps it
  solid and advances the step. Dropping it anywhere else returns it to its tray slot.
- **Wrong part**: dropping a non-active part on a ghost is rejected — the part bounces back, the
  ghost pulses red once, and the chime + edge arrow fire.
- **Next / Back**: pinch on the UI Kit chips, or `N` / `B` keys.
- **Voice (optional)**: "next" / "back"; each voice action has the chip and the key doing the
  same job, so the demo never depends on the microphone.
- Targets are big and highlight when aimed at: emissive boost + 1.15× scale on hover/aim.

## When things show

- Step card, tray with A–E, and the first ghost are visible from the first frame.
- Exactly one ghost is active; completed parts are solid and never interactive again.
- When step `n` completes: its arrow hides, the part turns solid, the card flips to `n+1`.
- After step 5: panel becomes `DONE` with a `REPLAY` chip; Replay resets all parts to the tray.
- If a part is dropped wrong, the card flashes the correct part's letter at the left edge and
  the chime sounds; the flash clears on the next successful drop.

## Done criteria

Each one can be checked in Lens Studio's Interactive Preview (SPECS 27) with the mouse as pinch.

1. Preview opens clean: bench, tray with five labelled parts, step card `STEP 1 / 5`, and the
   first ghost are all visible; no lens errors in the console.
2. Dragging part A into its ghost snaps it solid and the card advances to `STEP 2 / 5`; dropping
   it on the bare bench returns it to the tray with no state change.
3. Completing parts A→E in order ends in `DONE` with a Replay chip; Replay returns every part to
   the tray and the card to `STEP 1 / 5`.
4. Next/Back chips and `N`/`B` keys move the active step forward and back; dropping a part that
   is not the active one is rejected with the flash + chime.
5. Readability: light text on translucent deep-teal panels and emissive cyan ghosts stay legible
   against the preview room; no element depends on pure black being visible.

## Out of scope

- Real bench/part recognition, surface meshing, hand tracking beyond SIK pinch/grab.
- Multi-user synchronisation (co-located sharing is a design intent, not a feature here).
- Voice-only control, accounts, progress persistence, network calls, recording.

## Risks and open questions

- Snap feel with a mouse differs from a real pinch; the 12 cm radius is deliberately generous.
  Only real glasses can answer whether the drag should disappear entirely (auto-advance when the
  sensors see the part seated).
- The bench and lamp are obvious primitives — a deliberate stand-in, labelled
  `VIRTUAL BENCH — STAND-IN` on the bench edge, so nobody mistakes it for a scanned room.
- Unaddressed: occlusion of ghosts behind solid parts; accepted for this version because the
  active ghost is always the topmost piece.

## Build notes for CLAD

- Build for **SPECS** so it runs and can be demonstrated in Lens Studio's preview. No SPECS
  device is available; preview target **SPECS 27**, Interactive Preview.
- Use **Spectacles Interaction Kit (SIK)** and **UI Kit** for every interaction, so everything
  works with the mouse in Interactive Preview and can be exercised by LEAF.
- Use real-world scale: sizes/distances given above in centimetres; convert to metres in code.
- Additive display rules: light text on translucent deep-teal panels, emissive cyan ghosts, warm
  grey solids. Never rely on black to be visible.
- Build the stand-in exactly as described, and keep the `VIRTUAL BENCH — STAND-IN` label in the
  scene.
- Every interaction must also work as a plain pinch/click so the whole demo can be completed
  with the mouse alone.
