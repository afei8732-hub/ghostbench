# Devpost submission — GhostBench (Learn AR with SPECS, Round 3)

> **Status 2026-12-24 05:0x CST — repo + video published, copy ready to paste.**
>
> Challenge: Learn AR with SPECS **Round 3** (Devpost challenge id **32423**).
> Deadline: **2027-01-25 17:00 EST** = **2027-01-26 06:00 CST**.
> Left before submit: public YouTube video (< 2:00) and public GitHub repo, then paste the fields below into
> <https://devpost.com/submit-to/32423-learn-ar-with-specs/manage/submissions> → *Submit project*.

## Project name

GhostBench

## Tagline (≤ 120 chars)

Cyan ghosts mark where each part belongs, right on the bench — so both hands stay free. A Snap SPECS assembly lens.

<!-- 115 chars -->

## Thumbnail / gallery

- Thumbnail: `devpost/screenshots/ghostbench-thumb-1200x800.png` (1200×800)
- Gallery:
  - `devpost/screenshots/gb_overview.png`
  - `devpost/screenshots/gb_drag.png`
  - `devpost/screenshots/gb_snap.png`
  - `devpost/screenshots/gb_done.png`
- Concept/extra still: `devpost/screenshots/concept.jpg` (pending, optional)

## Inspiration / What it does

GhostBench is a Snap SPECS Lens that guides a bench-top assembly without taking either hand off the parts.
A translucent **cyan ghost outline** hangs exactly where the next part belongs, floating just above the real
bench surface, with a thin arrow pointing from the tray to the ghost. You look at the ghost, put the part in,
it turns solid, and the next ghost fades in — five parts (base plate, pole, arm, shade, bulb), one at a time,
with a world-space step card that names the part and the instruction (`Drag it onto the cyan ghost`). Nothing
to press, nothing to swipe: a chip row at the bottom edge lets a co-worker advance or replay by glance, and
both hands never leave the work. A wrong part flashes the ghost red; a correct placement gives a soft ok tone
and moves on by itself. When all five are seated the card reads **ALL DONE** and the lamp stands assembled.
The point is that a phone manual costs you a hand and lives across the room; GhostBench puts the drawing on
the bench itself, so instruction and workpiece share one focal plane.

## How we built it

Everything is TypeScript inside Lens Studio 5.25 for SPECS, authored through the Lens Studio MCP and verified
in Interactive Preview on the **SPECS 27** device profile with `CapturePanelScreenshotTool` (the same tool that
produced the screenshots above). The scene is one root object with a bench top, a tray, five parts, five ghost
outlines and a tilted world-space step card; the script `GhostBench/Assets/Scripts/GhostBenchMain.ts` owns the
layout in centimetres, a small state machine (`play` → `between` → `done`), the ghost pulse and fade, the
screen-space snap test and the per-part feedback. Three things had to be fixed on the way: the snap test had to
be measured in **screen space** (world-space distance made tall parts drift past the ghost), the ghost had to be
re-lit after every placement so only the active one glows, and the drag interaction needed a generous radius
because SIK manipulation lands slightly off the fingertip. All animations in the video are the Lens running in
preview, not a mock-up.

## Challenges

- Screen-space vs world-space snapping: the first version compared world positions and tall parts snapped from
  far away; switching to `worldSpaceToScreenSpace` for both points fixed false positives.
- Keeping one ghost lit at a time while parts return to rest, so the eye is never pulled to two targets.
- Driving the interaction from the MCP during verification (drag primitives + panel capture) without losing
  the preview session mid-run.

## What we learned

On glasses the instruction has to be **in the workpiece's plane**, not in a corner of the view. A cyan ghost
outline plus a single arrow is enough information to act on, and removing the need to hold or tap anything is
what makes the hands-free claim real rather than cosmetic.

## What's next

Replace the labelled A–E stand-ins with real part recognition (hand tracking + shape matching) so the Lens knows
which part is actually in the hand, and add a misplacement count plus completion time to the summary card for
training use.

## Built with

`lens-studio` · `typescript` · `snap-specs` · `augmented-reality` · `interaction-kit`

## Try it out

- GitHub repo (public): https://github.com/afei8732-hub/ghostbench
- YouTube video (< 2:00, public): https://www.youtube.com/watch?v=YurHYXHmahg

## Honesty notes (also in the video)

- The preview uses a virtual bench and five primitive parts A–E; the vision/hand-tracking of the real version
  is represented by which part is dragged.
- The demo recording is a Lens Studio panel capture, with an added narration track; no post-production puppetry.

## Additional info / submission checklist

| Field | Value | Status |
|---|---|---|
| Project name | GhostBench | ✅ |
| Tagline | above (115 chars) | ✅ |
| Thumbnail 1200×800 | `devpost/screenshots/ghostbench-thumb-1200x800.png` | ✅ |
| Gallery ≥ 3 | 4 PNGs in `devpost/screenshots/` | ✅ |
| YouTube video (< 2:00) | https://www.youtube.com/watch?v=YurHYXHmahg (36.4s) | ✅ |
| GitHub repo (public) | https://github.com/afei8732-hub/ghostbench | ✅ |
| Built with | 5 tags above | ✅ |
| Story (Inspiration…What's next) | above | ✅ |
| Additional info | this section | ✅ |
