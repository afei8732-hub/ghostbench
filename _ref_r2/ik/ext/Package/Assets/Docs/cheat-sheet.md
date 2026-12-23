# InteractionKit cheat sheet (load-bearing invariants)

[← Agent usage index](../README.md)

## Use when

Read this **first**, and re-read it right before building. It is a terse index
of the rules that most often break an interactive lens, each with a pointer to
the detail. It is a pointer, not a substitute: read the linked section for the
how.

## The rules

1. **Imports use `InteractionKit.lspkg/<path>` with no extra root.** Entry is
   `import {IK} from "InteractionKit.lspkg/IK"`; components are e.g.
   `InteractionKit.lspkg/Components/Interaction/Interactable/Interactable`.
   Never import `Core/SpecsInteraction/*`. → [components](components.md)
2. **The scene needs the `InteractionKit` prefab, one instance, and a
   World-tracked camera.** Without it visuals render but nothing hovers or
   triggers, silently. In Preview the Device Type Override must be the Specs
   device or `ConfigurationValidator` throws. → [README](../README.md)
3. **Every interactive object = one `Interactable` + a collider with a shape.**
   Colliders are collected when the `Interactable` registers (its `onAwake`):
   create the collider first when building at runtime. A missing collider logs
   an error and creates a shapeless one that cannot be hit. → [lifecycle](lifecycle.md)
4. **Get components in `onAwake`; subscribe to events in `OnStartEvent`.**
   Every helper in this package wires its listeners in `OnStartEvent`.
   `CursorController` lookups are only valid during or after `OnStartEvent`.
   → [lifecycle](lifecycle.md)
5. **Tap = `onTriggerEnd`**, not `onTriggerStart` (pinch-down). `onTriggerEnd`
   fires on release over the target, `onTriggerEndOutside` on release off it,
   `onTriggerCanceled` when the interactor is lost. → [components](components.md)
6. **Events propagate to ancestor `Interactable`s.** A parent's `onTriggerStart`
   also fires for its children's triggers (`propagationPhase` `"TrickleDown"`/
   `"BubbleUp"`). Filter with `event.propagationPhase === "Target"` or
   `event.interactable === event.target`. → [lifecycle](lifecycle.md)
7. **`InteractableManipulation` needs an `Interactable` on the same SceneObject.**
   Without one it only logs a warning and never moves. It also forces
   `keepHoverOnTrigger = true`, `useFilteredPinch = true`, strips Poke from
   `targetingMode`, and stops propagation of the grab's trigger events.
   → [components](components.md)
8. **Keep manipulation hosts on `targetingMode` 3 (Direct/Indirect).** Poke-only
   (`4`) leaves the host with no mode; put poke-only controls on a separate
   `Interactable`. Modes: 1 Direct, 2 Indirect, 3 both (default), 4 Poke, 7 All.
9. **Rotate/scale are two-hand gestures.** `canRotate()` is true with two
   interactors, or one *Direct* interactor; `canScale()` needs two. A
   rotation-only or scale-only host cannot start from a single ray.
10. **One `Interactable` per object; siblings, not nested.** A child with its own
    `Interactable` owns its subtree's colliders and its events bubble to the
    parent. Keep adjacent tappables from overlapping.
11. **Wire required object inputs.** `HandVisual.handType`,
    `InteractorLineVisual.lineMaterial`, `InteractableOutlineFeedback.
    targetOutlineMaterial`, `InteractableSquishFeedback.squishObject` have no
    default; unwired = throw at start. → [troubleshooting](troubleshooting.md)
12. **Feedback helpers need an `Interactable` on the same SceneObject** (they
    throw at start without one). Hands are invisible by default
    (`HandVisual.meshType` = `"None"`); input still works.
13. **Colliders added or moved after registration need
    `IK.InteractionManager.refreshInteractable(interactable)`.** Changing
    `targetingMode`/`targetingVisual` flows through setters automatically.

## Verify (a compile-clean lens can still be inert)

Run Preview with the Specs override and exercise hover, trigger, release on
every interactable: each handler should fire exactly once. Check the log for
`No ColliderComponent`, `InteractableManipulation requires an interactable`,
and `Poke targeting is incompatible` messages. → [troubleshooting](troubleshooting.md)
