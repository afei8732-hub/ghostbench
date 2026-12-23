# InteractionKit (IK)

InteractionKit (IK) is a set of tools, components, and assets that simplify building
interactive augmented reality experiences for Specs in Lens Studio. It provides
interactors (hands, Preview mouse, phone), targeting, interaction events,
manipulation, and the scene infrastructure that makes spatial controls
interactive.

## Usage

These instructions ship with the package and describe the exact installed
revision. They are written for both people and coding agents; prefer them over
package APIs remembered from an external skill or an older project, and follow
the links into `Docs/` for the topic you need. Generic Lens scripting, scene
construction, and Specs spatial design live in the Lens Studio documentation
and CLAD skills, not here.

### Package identity

- Package descriptor: `package.native` (package root `InteractionKit.lspkg`)
- Consumer import prefix: `InteractionKit.lspkg/` — modules sit at the package
  root, so there is no extra `Scripts/` segment (UIKit's prefix differs).
- Entry module: `IK.ts` — `import {IK} from "InteractionKit.lspkg/IK"` (also the
  default export; type `IKAPI`) exposes lazy singletons (`IK.InteractionManager`,
  `IK.HandInputData`, `IK.MobileInputData`, `IK.CursorController`,
  `IK.InteractionConfiguration`, `IK.IKLogLevelProvider`). See
  [components](Docs/components.md).
- Primary prefab: `Prefabs/InteractionKit.prefab`, root SceneObject
  `InteractionKit` (children `[REQUIRED] Core`, `[OPTIONAL] Visuals`).
- Companion packages: none required. UIKit depends on this package for
  targeting and interaction.

### Version 4 naming migration

Version 4 renamed the package from the Spectacles Interaction Kit (SIK) to
`InteractionKit`. Older projects and examples use these legacy names; map them:

| Legacy (SIK, 3.x) | Current (4.x) |
|---|---|
| `SpectaclesInteractionKit.lspkg/` | `InteractionKit.lspkg/` |
| `SIK.ts`, `import {SIK}`, type `SIKAPI` | `IK.ts`, `import {IK}`, type `IKAPI` |
| `SIK.SIKLogLevelProvider`, `SIKLogLevelConfiguration` | `IK.IKLogLevelProvider`, `IKLogLevelConfiguration` |
| `SpectaclesInteractionKit.prefab` | `InteractionKit.prefab` |

Serialized Inspector field names are unchanged. Importing the renamed package
next to an old copy can create a second copy; migrate with a workflow that
preserves authored components and verify references before removing the old
package. Changing TypeScript imports alone does not migrate scene assets.
`Core/SpecsInteraction` and LensCore identifiers keep their runtime names.

### Version and API status

This README and `Docs/` describe the installed package revision. Read
[API status](Docs/api-status.md) before using an older example; it lists
Current, Deprecated, Experimental, Removed, and Internal surfaces. The
installed TypeScript sources and their JSDoc are the API reference.

### Applicability

Use InteractionKit for interactors, targeting, gestures, manipulation,
interaction events, head-following and billboarding, and the scene
infrastructure that makes spatial controls interactive. Use UIKit for themed
visual controls, panels, layout, scrolling, text entry, and dialogs.

Only the modules listed in [components](Docs/components.md) are supported for
Lens scripts. Do not import files under `Core/SpecsInteraction/` or the
runtime-selection helpers used by `HandInteractor`; those are implementation
details and may move between package versions. Do not infer support from a
file merely being present in the package.

### Package Docs (ship in `Docs/`)

- [cheat sheet](Docs/cheat-sheet.md) - load-bearing invariants; read first, re-read before building
- [components](Docs/components.md) - public modules, import paths, inputs, events
- [lifecycle](Docs/lifecycle.md) - registration order, event model, propagation, collider discovery
- [API status](Docs/api-status.md) - Current / Deprecated / Experimental / Removed / Internal
- [minimal examples](Docs/examples.md) - package lifecycle and imports only
- [troubleshooting](Docs/troubleshooting.md) - package-specific symptoms and fixes; read before adding a workaround

### Scene setup

For Asset Library installs:

1. Add Device Tracking to the main camera and set Tracking Mode to `World`.
2. In Preview, set Device Type Override to the Specs device. Without it the
   package's `ConfigurationValidator` throws at start in the editor.
3. Add the `InteractionKit` prefab to the Scene Hierarchy.
4. In Project Settings, enable the Specs platform and disable unrelated
   platforms.
5. Build consumers only after the prefab and camera setup are present; visual
   components can render while staying non-interactive when the scene
   infrastructure is missing.

Starter projects may already provide this setup; inspect before adding a
second prefab. The hand mesh is off by default (`HandVisual.meshType` is
`None`); hand input still works with no visible hand.

### Known limitations

- Scene setup is required for hover and trigger events; missing setup fails
  silently while visuals keep rendering.
- Object inputs declared without `@allowUndefined` must be wired. An unwired
  one passes the editor's structural checks but throws at Lens start (`"...
  was not provided"`) and can take down the whole Lens. In this package:
  `HandVisual.handType` (set by the prefab),
  `InteractorLineVisual.lineMaterial`,
  `InteractableOutlineFeedback.targetOutlineMaterial`, and
  `InteractableSquishFeedback.squishObject`. Read a component's source and wire
  every `@input` that lacks `@allowUndefined`.
- Preview device override and project platform settings are separate;
  configure both for representative Specs behavior.

### Manipulation and targeting behavior

Version-specific rules, verified against this revision's source. Confirm
against the installed component if a behavior looks different.

- `Interactable.targetingMode` values are `1` Direct, `2` Indirect, `3`
  Direct/Indirect (the default), `4` Poke, `7` All. Poke is mutually exclusive
  with Direct and Indirect.
- `InteractableManipulation` needs an `Interactable` on the same SceneObject.
  In its start step it looks one up; if there is none it logs a warning
  (`InteractableManipulation requires an interactable to function.`) and
  returns without throwing, so the object silently never moves. Add the
  `Interactable` (with a collider), or call `setNewInteractable(...)` yourself.
  Only `setNewInteractable(null)` throws.
- On attach, `InteractableManipulation` clears the Poke bit of its host's
  `targetingMode` (logging `Poke targeting is incompatible with
  InteractableManipulation...`), sets `keepHoverOnTrigger = true`, and sets
  `useFilteredPinch = true`. A Poke-only (`4`) host is left with no targeting
  mode and cannot be grabbed; an All (`7`) host keeps Direct/Indirect. Keep
  manipulation hosts on `3`, and put poke-only controls on a separate
  `Interactable` without manipulation. Setting `targetingMode` back to include
  Poke after attach is not undone.
- `InteractableManipulation` consumes trigger events on its host: it calls
  `stopPropagation()` on them, so ancestor `Interactable`s do not see the
  grab's trigger start/update/end.
- `Interactable.enableInstantDrag` (default `false`) only controls when a
  trigger begins emitting `onDragStart`/`onDragUpdate`/`onDragEnd`: dragging
  starts after the interactor's drag threshold unless it is `true`.
  `InteractableManipulation` never reads drag events or this flag; it works
  from trigger events and interactor positions. Do not use it to fix a
  manipulation host that does not move (see
  [troubleshooting](Docs/troubleshooting.md)).
- An `Interactable` finds colliders on its own SceneObject and in its
  descendants (stopping at any nested `Interactable`) when it registers in its
  `onAwake`, or uses the ones already in `colliders`. Keep one `Interactable`
  per interactive object so a feedback or affordance child with its own
  `Interactable` does not steal hits from the intended host.

### Verification

1. Confirm exactly one `InteractionKit` prefab instance is active in
   the Scene Hierarchy.
2. Confirm the main camera uses World device tracking.
3. Run Preview with the Specs device override and no TypeScript or startup
   errors (the `ConfigurationValidator` error means the override is missing).
4. Exercise every interactor used by the Lens and verify hover, trigger, drag,
   and release behavior, not just rendering; each handler should fire once per
   action.
5. Resolve every `InteractionKit.lspkg/...` import against this installed
   package revision without `as any` or private-field access.

## Release notes

Check the Lens Studio release notes for this package's version history. The
installed `VersionNumber.ts` holds the package version.
