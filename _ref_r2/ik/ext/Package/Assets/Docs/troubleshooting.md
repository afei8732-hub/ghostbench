# InteractionKit troubleshooting

[← Agent usage index](../README.md)

## Use when

Use this table for package-specific failures. Generic Lens scripting, scene
placement, rendering, and TypeScript issues belong to the relevant CLAD skill.

## Known limitations

| Symptom | Package cause | Package fix |
|---|---|---|
| Import under `InteractionKit.lspkg/` is unresolved | Invented path, wrong casing, or a legacy name (`SpectaclesInteractionKit.lspkg`, `SIK`, `SIKLogLevelProvider`) | Use `InteractionKit.lspkg/<path>` exactly as in [components.md](components.md); there is no `Scripts/` segment; do not import `Core/SpecsInteraction/*` |
| Preview throws `To run InteractionKit in the Lens Studio Preview, set the Preview Panel's Device Type Override to SPECS...` | `ConfigurationValidator` runs in the editor when the device is not a Specs device | Set Device Type Override (or Simulation Mode) to the Specs device |
| Objects render but never hover or trigger, no error | The `InteractionKit` prefab is missing, duplicated, or the camera lacks World device tracking | Exactly one prefab instance; World tracking on the main camera |
| Lens fails at start with `... was not provided` | A required object input is unwired: `HandVisual.handType`, `InteractorLineVisual.lineMaterial`, `InteractableOutlineFeedback.targetOutlineMaterial`, `InteractableSquishFeedback.squishObject` | Wire it in the Inspector (or add the prefab instead of rebuilding its parts) |
| Log: `No ColliderComponent in <name>'s hierarchy. Creating temporary collider` and the object cannot be hit | The `Interactable` registered with no collider, so IK added a shapeless one | Add a collider with a shape before the `Interactable` registers; if added later call `IK.InteractionManager.refreshInteractable(interactable)` |
| Warning: `Some colliders ... were already registered with an Interactable` | A collider is reachable from two Interactables (nested hierarchy) | One `Interactable` per object; split colliders per interactable |
| Child tap also fires the parent's handler | Events trickle down and bubble up through ancestor Interactables | Filter on `e.propagationPhase === "Target"` or `e.interactable === e.target` |
| Child never receives a trigger | An ancestor `InteractableManipulation` stopped propagation, or a sibling collider overlaps and wins the hit | Keep tappables outside the manipulation host's subtree or as siblings; separate overlapping hit zones; remove large occluding colliders between viewer and target |
| Manipulation host never moves; log `InteractableManipulation requires an interactable to function.` | No `Interactable` on the same SceneObject (a warning, not an exception; `setNewInteractable(null)` is the only call that throws) | Add the `Interactable`, or call `setNewInteractable(...)` |
| Log: `Poke targeting is incompatible with InteractableManipulation...`; a Poke-only host cannot be grabbed | The attach step removes the Poke bit | Use `targetingMode` 3 on the host; put poke-only controls on a separate `Interactable` |
| Rotation or scale does nothing with one hand/ray | `canRotate()` needs two interactors or one Direct interactor; `canScale()` needs two; with only rotation enabled the grab never starts | Keep translation enabled, or test with two hands / Direct targeting |
| Hover/trigger feedback plays but the host does not translate in Preview or with a ray | `InteractableManipulation` disabled, `enableTranslation` false, or per-axis translation disabled. Not a drag-threshold issue: manipulation works from trigger events and never reads `enableInstantDrag` | Check `canTranslate()`, per-axis toggles, that the component is enabled, and the log for `Failed to retrieve interactors` / `interactors found for manipulation` errors |
| Direct grab engages late or not on the first frames | Manipulation forces `useFilteredPinch = true`, which can delay the grab | Do not assert grab state on the first frames; keep colliders large enough for a Direct pinch |
| `onDragStart` never fires on trigger | Dragging begins only after the interactor's drag threshold | Move past the threshold, or set `enableInstantDrag = true` for drag events specifically |
| `onSecondaryTriggerStart` never fires | The hold timer only arms when the directly targeted `Interactable` has a listener (ancestor listeners do not arm it); default hold is 800 ms | Subscribe on the target `Interactable` itself |
| Feedback helper throws at start (`Could not find Interactable component on this SceneObject`, `No interactable was found`, `... requires Interactable.`) | Audio/Color/Outline/Squish feedback look for an `Interactable` on their own SceneObject | Put the helper on the `Interactable`'s SceneObject |
| No hand visible on device or Preview | `HandVisual.meshType` defaults to `None`; input does not depend on it | Set `meshType = HandMeshType.Full` if a visible hand is wanted |
| `CursorController` lookup returns nothing | Looked up before `OnStartEvent` | Query cursors during or after `OnStartEvent` |
| Cursor error `Multiple cursors for a single Interactor` | `CursorController` and `InteractorCursor` components both present before runtime | Use one or the other |
| `ProximitySensor` reports unexpected colliders in Preview | Preview uses the legacy Physics path (any collider); device reports only registered Interactable colliders | Filter with `InteractionManager.getInteractableByCollider()` |

## Verification

After applying a fix, reproduce it in Preview and on device and confirm each
handler fires once per action. If behavior differs from this installed guide,
record the package version (`VersionNumber.ts`) and update the package docs
with the API change.
