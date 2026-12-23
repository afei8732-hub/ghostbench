FIRST: invoke the `lens-studio-router` skill (mode full) so the environment gate runs, then follow this task.

# Build task — Steady (SPECS)

You are the CLAD build agent inside a Lens Studio SPECS project. Do not ask the user questions;
make reasonable decisions and proceed. Read `devpost/design-brief.md` completely before touching
the scene. Build exactly that brief.

## Goal

A SPECS Lens called **Steady**: a hands-free CPR rehearsal coach on a virtual practice manikin.
The core loop is start → 30 compressions at 110 BPM → 10-second breath window → repeat for 5
cycles → summary + AED prompt. Everything is anchored on the manikin's chest; both hands stay free.

## Non-negotiables

- Target **SPECS**, Preview **SPECS 27**. Everything must be demonstrable in Lens Studio's
  Interactive Preview with mouse = pinch. No device.
- Use **Spectacles Interaction Kit (SIK)** and **UI Kit** for every interaction; no custom gesture
  code. Every target ≥ 8 cm at 1.2 m.
- Real-world scale in centimetres. Start pose is kneeling/sitting 60–90 cm from the manikin chest.
- Additive display: light text on translucent deep-teal panels, emissive cyan ring. Never rely on
  black to be visible.
- The manikin is an obvious stand-in: simple abstract torso + head, warm grey, label
  `PRACTICE MANIKIN` on the floor beside it. No realism, no face.
- Beat timing must follow the **audio clock**, not frame time. 110 BPM = 545.45 ms per beat.
- No network, no recording, no identifying people, no medical claims in UI. Add a small line
  `REHEARSAL TOOL — NOT A MEDICAL DEVICE` on the start panel.

## Scene (per the brief)

1. Manikin torso on the floor at 0,0,-0.9, 60×34×18 cm, head to the user's left. A mat under it.
2. Pulse ring: 12 cm outer diameter, flat on the sternum, 2 cm above the chest, emissive cyan;
   inner 4 cm disc marks the heel-of-hand target.
3. Compression counter 12 cm above the ring, tilted 35° to the user: `07 / 30` (8 cm digits).
4. Rate label under it: `110 / MIN · PUSH 5–6 CM`.
5. Cycle arc: 60 cm radius, 35 cm above the chest, fills over 2 minutes; `CYCLE 1 / 5`.
6. Start/Pause chip at 1.2 m to the user's right, 20×10 cm; pinching the ring does the same.
7. Breath prompt replaces the counter for 10 s: `2 BREATHS`, 10 cm countdown ring, large `DONE`
   target; auto-resume after 10 s.
8. After 5 cycles: summary `150 COMPRESSIONS · AVG 110/MIN · 5 CYCLES` and
   `AED? SEND SOMEONE · CALL 911`.

## Behaviour / state machine

States: IDLE → COMPRESSIONS → BREATHS → COMPRESSIONS … (5 cycles) → SUMMARY. PAUSED can be entered
from COMPRESSIONS/BREATHS by pinching the ring or chip; resume returns to the same state and count.

- On entering COMPRESSIONS: click at 110 BPM, ring pulses per beat, counter increments 1..30.
- At 30: stop clicks, hide counter/rate, show breath prompt with 10 s countdown, two-note chime,
  voice `Two breaths`. After 10 s or DONE: back to COMPRESSIONS with count reset to 1 and cycle+1.
- Cycle arc fills continuously across the 2 minutes of compression+breath time; `CYCLE n / 5`.
- At 5 cycles: stop, show summary and AED line, soft completion sound.
- Start panel at launch includes: title `STEADY`, one line `Hands-free CPR rehearsal`, the Start
  chip, and the disclaimer. Nothing else.

## Audio

Create or source short cues in the project: a soft metronome click (one per beat, accented every
10th), a two-note breath chime, and a completion tone. Use existing Lens Studio audio or generate
simple tones with the available tools; keep levels modest. Voice lines can be omitted if audio
generation is unavailable — the on-screen text is authoritative. If you add voice, use the exact
phrases in the brief and ensure each has a visual equivalent.

## LEAF tests (required)

Write scenarios covering done criteria 2–6 from the brief:
`start_and_count`, `breath_window_auto`, `breath_done_early`, `pause_resume`, `summary_after_five`.
Use stable object names and `DefaultLeafInteractor`. Register them in a `@scenariosIndex`.
Run them in Preview and report pass/fail per scenario. If LEAF cannot run in this environment,
say exactly what blocked it and still leave the scenarios in the project.

## Finish

- Save the project in this folder (`.esproj` at the root, `devpost/` inside).
- Write `devpost/BUILD_NOTES.md`: what you built, object names, LEAF results, deviations, limits.
- Take at least 3 preview screenshots into `devpost/screenshots/`.
- Do not publish or upload anything.

