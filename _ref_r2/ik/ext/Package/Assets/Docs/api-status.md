# InteractionKit API status

[← Agent usage index](../README.md)

## Use when

Check this file before importing an InteractionKit symbol from an older project
or example. It describes the package revision that contains it.

## Current

- The `InteractionKit` prefab (`Prefabs/InteractionKit.prefab`)
  is the supported standard scene entry.
- `IK` (`InteractionKit.lspkg/IK`), `Interactable`, `InteractableManipulation`,
  `InteractionPlane`, `Billboard`, `Headlock`, `HandInputData`, the feedback
  helpers, and the other modules listed in [components](components.md) are the
  supported scripting surface.
- UIKit is the package for themed visual controls built on this interaction
  layer.

## Deprecated

Still present; migrate to the named replacement. Do not use in new examples.

- Palm-tap detection (`PalmTapDetector`, `PalmTapEvent`, `PalmTapDetectionEvent`,
  `isTapping()`); removed in favor of system-level interactions.
- `HandVisual` legacy styling: `HandVisualSelection`, `HandVisualOverride*`,
  `visualSelection`, `overrideMap`, `addOverride/removeOverride`,
  `HandMeshType.IndexThumb` (maps to `None`), `handMeshIndexThumb`. Use
  `meshType` and `handMeshFull`/`handMeshPin`.
- `InteractorLineVisual` ("no longer recommended for new projects"); use the
  cursor/ray visuals from the prefab.
- `InteractionManager.getInteractablesByTargetingMode` -> `getInteractablesThatTarget`.
- `InteractionPlane` zone aliases (`proximityDistance`, `directZoneDistance`,
  `directZoneExitDistance`, and the `isWithin*` fields of `ZoneProjection`) ->
  `nearFieldDepth`, `physicalZoneDepth`, `behindZoneDepth`, `isIn*Zone`.
- `BaseInteractor` spherecast-fallback options (no effect).
- `InteractorCursor` v2 fields (`maxAlpha` etc.); see the `@deprecated` JSDoc.
- `Utils/SceneObjectUtils` search helpers -> the engine's
  `getComponentInDescendants` / `getComponentInAncestors`.

## Experimental

No surface is designated Experimental by this index.

## Removed

Removed symbols are not part of this installed revision (for example the
fingertip glow and Index/Thumb hand mesh, whose types remain only as no-op
compatibility shims). Use the Lens Studio release notes for migrations from
older versions.

## Internal

Not supported for Lens scripts: everything under `Core/SpecsInteraction/`,
the runtime-selection helpers used by `HandInteractor`, `Core/ConfigurationValidator`,
and files not listed in [components](components.md).
