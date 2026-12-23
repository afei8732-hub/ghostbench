# InteractionKit components

[← Agent usage index](../README.md)

## Use when

Use this as the public import, input, and event index after selecting a
capability in [api-status.md](api-status.md).

All imports use the prefix `InteractionKit.lspkg/` followed by the module path
below (no `Scripts/` segment). Component classes are `@component` scripts:
create or find them with `Cls.getTypeName()`.

## Entry module

| Module | Import | Surface |
|---|---|---|
| `IK` | `import {IK} from "InteractionKit.lspkg/IK"` (also the default export; type `IKAPI`) | getters: `IKLogLevelProvider`, `InteractionConfiguration`, `HandInputData`, `MobileInputData`, `InteractionManager`, `CursorController` |

`IK.InteractionConfiguration.requireType(name)` returns the type name for
`"Billboard"`, `"HandInteractor"`, `"HandVisual"`, `"Headlock"`,
`"Interactable"`, `"InteractableManipulation"`, `"MouseInteractor"`.

## Interaction components

| Component | Module after prefix | Notes |
|---|---|---|
| `Interactable` | `Components/Interaction/Interactable/Interactable` | Also exports `TargetingVisual` (`None` 0, `Cursor` 1, `Ray` 2) and `TargetingPriority` (`Normal` 0, `High` 1) |
| `InteractableManipulation` | `Components/Interaction/InteractableManipulation/InteractableManipulation` | Also exports `RotationAxis` (`"All"`, `"X"`, `"Y"`, `"Z"`) and the event arg types |
| `InteractionPlane` | `Components/Interaction/InteractionPlane/InteractionPlane` | Near-field zone for dense 2D UI |
| `Billboard` | `Components/Interaction/Billboard/Billboard` | Face the camera |
| `Headlock` | `Components/Interaction/Headlock/Headlock` | Follow the head |
| `HandVisual` | `Components/Interaction/HandVisual/HandVisual` | Prefab-wired; exports `HandMeshType` (`None`, `Full`) |
| `InteractorLineVisual` | `Components/Interaction/InteractorLineVisual/InteractorLineVisual` | Deprecated for new work |
| `InteractableAudioFeedback` / `InteractableColorFeedback` / `InteractableOutlineFeedback` / `InteractableSquishFeedback` | `Components/Helpers/<Name>` | Need an `Interactable` on the same SceneObject |
| `ProximitySensor` | `Components/Helpers/ProximitySensor` | Spherical overlap sensor |
| `ScreenTransformAdapter` | `Components/Helpers/ScreenTransformAdapter` | Swaps a Canvas for a ScreenTransform under a Canvas parent |

### Interactable

Inputs (defaults): `targetingMode` 3, `targetingVisual` 1 (Cursor),
`ignoreInteractionPlane` false, `includeCollidersInPhysics` false,
`keepHoverOnTrigger` false, `enableInstantDrag` false, `isScrollable` false,
`allowMultipleInteractors` true, `enablePokeDirectionality` false with
`acceptableXDirections` 0 / `acceptableYDirections` 0 / `acceptableZDirections`
1 (axis values: 0 None, 1 Right/Top/Front, 2 Left/Bottom/Back, 3 All),
`useFilteredPinch` false. Not in the Inspector: `targetingPriority`,
`secondaryTriggerPlaneDistanceThreshold`, `colliders`.

Targeting modes: `1` Direct, `2` Indirect, `3` Direct+Indirect, `4` Poke
(exclusive of 1 and 2), `7` All. The `TargetingMode` enum
(`Core/Interactor/Interactor`) has `None`, `Direct`, `Indirect`, `Poke`, `All`.

Events (all `PublicApi<InteractorEvent>`; drag events carry
`DragInteractorEvent` with `dragVector`, `planecastDragVector`):
`onHoverEnter`, `onHoverUpdate`, `onHoverExit`, `onTriggerStart`,
`onTriggerUpdate`, `onTriggerEnd`, `onTriggerEndOutside`, `onTriggerCanceled`,
`onDragStart`, `onDragUpdate`, `onDragEnd`; per-interactor variants
`onInteractorHoverEnter`, `onInteractorHoverExit`, `onInteractorTriggerStart`,
`onInteractorTriggerEnd`, `onInteractorTriggerEndOutside`; secondary (hold)
variants `onSecondaryTrigger{Start,Update,End,EndOutside,Canceled}` and
`onInteractorSecondaryTrigger{Start,End,EndOutside}`. Each `add(cb)` returns an
unsubscribe function. State: `hoveringInteractor`, `triggeringInteractor`,
`secondaryTriggeringInteractor` (`InteractorInputType` bitmasks),
`isDescendantOf(other)`.

`InteractorEvent` (`Core/Interactor/InteractorEvent`): `interactor`, `target`,
`interactable`, `propagationPhase` (`"TrickleDown"` | `"Target"` | `"BubbleUp"`),
`endedInsideInteractable`, `stopPropagation()`.

### InteractableManipulation

Inputs (defaults): `manipulateRootSceneObject` (optional; blank = own object),
`enableTranslation`/`enableRotation`/`enableScale` true, `minimumScaleFactor`
0.25, `maximumScaleFactor` 20, `enableStretchZ` true, `zStretchFactorMin` 1,
`zStretchFactorMax` 12, `useFilter` true, per-axis translation toggles (world
axes, default true), `rotationAxis` `"All"` (documented as applying to two-hand
rotation). `minCutoff` 2, `beta` 0.015, `dcutoff` 1 are script-only filter
tuning.

Methods: `setNewInteractable(i)`, `getManipulateRoot()`,
`setManipulateRoot(transform)`, `canTranslate()/canRotate()/canScale()`,
`setCanTranslate/Rotate/Scale(bool)`, `enableX/Y/ZTranslation`, `rotationAxis`,
`isManipulating()`, `updateStartTransform()`, `resetPosition/Rotation/Scale/
Transform(local = false)`.

Events (`PublicApi`): `onTranslationStart/Update/End` (`startPosition`,
`currentPosition`), `onRotationStart/Update/End` (`startRotation`,
`currentRotation`), `onScaleStart/Update/End` (`startWorldScale`,
`currentWorldScale`), `onScaleLimitReached`, `onManipulationStart/Update/End`
(`startTransform`, `currentTransform`). All args include `interactors` and
`interactable`.

Behavior: see the README manipulation section and
[lifecycle](lifecycle.md). Rotation requires two interactors or one Direct
interactor; scale requires two. Manipulation starts only when at least one of
translate/rotate/scale is currently possible.

### InteractionPlane

Inputs: `Plane Size` (vec2, default 10x10), `Offset` (vec3), `targetingVisual`
(default 1). Script-level depths (cm): `nearFieldDepth` 17,
`physicalZoneDepth` 3, `behindZoneDepth` 15, with exit hysteresis of +6 cm
(near field) and +1 cm (physical zone). One `InteractionPlane` per SceneObject
and per UI; disabling keeps ownership, destroy it before adding another.
Its `targetingVisual` overrides child `Interactable`s unless they set
`ignoreInteractionPlane`.

### Billboard and Headlock

`Billboard` inputs: X/Y/Z axis enabled (false/true/false), `axisBufferDegrees`
vec3 (0), `axisEasing` vec3 (1), `uprightBandEnabled` (false, needs X axis).
Methods: `snapToOffsetRotation()`, `resetToLookAtCamera()`,
`animateToLookAtCamera(onComplete?)`; matching getters/setters work after
awake.

`Headlock` inputs: `distance` 50 (cm), `xzEnabled`/`yEnabled` true, easings 1,
`translationBuffer` 0, `lockedPitch`/`lockedYaw` true, pitch/yaw easing 1,
offset and buffer degrees 0. Easing: 0.1 delayed follow, 1 instant. Getters
and setters exist for each.

### Feedback helpers

- `InteractableColorFeedback`: `defaultColor`, `hoverColor`, `pinchedColor`,
  `disabledColor` (vec4), `meshVisuals: RenderMeshVisual[]`. Clones each mesh
  material and writes `mainPass.baseColor`.
- `InteractableOutlineFeedback`: required `targetOutlineMaterial`,
  `hoveringColor`, `activatingColor`, `outlineWeight` 0.25, `meshVisuals`.
- `InteractableSquishFeedback`: required `squishObject`, `verticalSquish` 0.5,
  `horizontalSquish` 0.5.
- `InteractableAudioFeedback`: `playAudioOnTriggerStart` false,
  `playAudioOnTriggerEnd` true, optional tracks (bundled defaults used when
  empty); `triggerStartAudioComponent` / `triggerEndAudioComponent` for volume.
- `ProximitySensor`: `radius` 1 cm (must be finite and positive),
  `trackDistances` false; `getOverlappingColliders()`, `overlapCount`,
  `getOverlaps()`, `setRadius()`.

## Scene-level modules

| Module after prefix | Export | Use |
|---|---|---|
| `Core/InteractionManager/InteractionManager` | `InteractionManager` (`getInstance()`) | `interactables`, `getInteractableByCollider`, `getInteractableBySceneObject`, `getInteractablesThatTarget(mode)`, `getInteractorsByType(type)`, `getTargetingInteractors()`, `refreshInteractable`, `notifyInteractableOptionsChanged`, `createInteractableQuery()`, `dispatchEvent`, `debugModeEnabled` |
| `Core/Interactor/Interactor` | `Interactor`, `InteractorInputType` (`LeftHand`, `RightHand`, `BothHands`, `Mobile`, `BtController`, `CustomController`, `Mouse`, `All`), `TargetingMode`, `InteractorTriggerType` (`Pinch`, `Poke`, `Select`), `DragType` | Interactor interface: `currentInteractable`, `isTriggering`, `startPoint`, `endPoint`, `direction`, `targetHitPosition`, `interactionStrength`, `onTriggerStart/Update/End/Canceled` |
| `Core/Interactor/InteractorEvent` | `InteractorEvent`, `DragInteractorEvent`, `EventPropagationPhase` | Event types |
| `Core/HandInteractor/HandInteractor`, `Core/MouseInteractor/MouseInteractor`, `Core/MobileInteractor/MobileInteractor` | components | Prefab-wired. `MouseInteractor` inputs: `mouseTargetingMode` 2, `moveInDepth` false, `moveInDepthAmount` 5; it is disabled outside the editor |
| `Providers/HandInputData/HandInputData` | `HandInputData` | `getHand("left" \| "right")`, `getDominantHand()` (default right), `getNonDominantHand()`, `setDominantHand`, `enabled` setter |
| `Providers/HandInputData/TrackedHand` | default `TrackedHand` | `onPinchDown/Up/Cancel`, `onHandFound/Lost`, `isPinching()`, `getPinchStrength()`, `isTracked()`, joint `Keypoint`s (`wrist`, `indexTip`, ...), `isFacingCamera()` |
| `Providers/CameraProvider/WorldCameraFinderProvider` | default (`getInstance()`) | `getWorldPosition()`, `forward()`, `right()`, `up()`, `getTransform()`, `inFoV(pos)` |
| `Providers/CursorControllerProvider/CursorControllerProvider` | `CursorControllerProvider` | Cursor lookup; only during/after `OnStartEvent` |
| `Utils/Event` | default `Event`, `PublicApi`, `unsubscribe` | `add`, `remove`, `invoke`, `hasListeners` |
| `Utils/springAnimate` | `SpringAnimate`, `SpringAnimate1D` | Spring helpers |
| `Utils/NativeLogger` | default `NativeLogger` | Logging |

Palm-tap APIs are deprecated; see [api-status](api-status.md).
