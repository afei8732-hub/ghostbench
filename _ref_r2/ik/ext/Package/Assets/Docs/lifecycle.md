# InteractionKit lifecycle and event model

[← Agent usage index](../README.md)

## Use when

Use this for registration order, when to subscribe, how events propagate, and
how colliders are discovered. All facts are from the installed source.

## Singletons and the entry module

`IK` (`InteractionKit.lspkg/IK`) exposes lazy getters; each call returns the
singleton (`InteractionManager.getInstance()` and so on), creating it on first
use. The prefab supplies the interactors and configuration components; the
singletons alone do not create input.

## Interactable registration

- `Interactable.onAwake` registers it with `InteractionManager`; destroy
  deregisters. On enable/disable it enables/disables its own colliders.
- At registration it uses `interactable.colliders` if already non-empty;
  otherwise it collects every `Physics.ColliderComponent` on its SceneObject
  and descendants, **stopping at any descendant that has its own
  `Interactable`**. If none are found it logs `No ColliderComponent in
  <name>'s hierarchy. Creating temporary collider...` and adds a shapeless
  collider (not hittable).
- Colliders already mapped to another `Interactable` log a warning.
- After reparenting or collider changes call
  `IK.InteractionManager.refreshInteractable(interactable)` (re-derives the
  roster from the hierarchy; manually assigned colliders are dropped). To keep a
  manual roster, edit `colliders` then call
  `notifyInteractableOptionsChanged(interactable)`.
- `targetingMode`, `targetingVisual`, `ignoreInteractionPlane` and
  `includeCollidersInPhysics` are accessors installed in the constructor;
  assigning them (even after a runtime `createComponent`) refreshes
  registration.

## When to subscribe

Event emitters on `Interactable` are created lazily on first `add`, so
subscription itself works any time. Follow the package's own pattern anyway:
get/create components in `onAwake`, add listeners in `OnStartEvent`, which runs
after every `onAwake`. `InteractableManipulation` resolves its `Interactable`
in `OnStartEvent` too, so an `Interactable` added in the same frame's
`onAwake` is found; one added later needs `setNewInteractable`.

## Event order and semantics

Per interactor the sequence is hover enter, hover update*, trigger start,
trigger update* (drag start/update when the drag threshold is crossed),
trigger end / end-outside / canceled, hover exit.

- Aggregate events (`onHoverEnter`, `onTriggerStart`, `onHoverExit`,
  `onTriggerEnd`, `onTriggerEndOutside`) fire for the **first/last** interactor
  only. The `onInteractor*` variants fire for every interactor.
- `onTriggerUpdate` fires every frame while triggered; it also derives
  `onDragStart` (first frame with a drag vector) and `onDragUpdate`.
  `onDragEnd` fires from trigger end/end-outside/canceled if a drag occurred.
  The drag threshold is the interactor's unless `enableInstantDrag` is `true`.
- Secondary trigger (hold) events follow the same shape. The hold timer only
  arms if the **directly targeted** `Interactable` has a listener for
  `onSecondaryTriggerStart`; a listener on an ancestor alone does not arm it.
  The default hold threshold is 800 ms
  (`DEFAULT_SECONDARY_TRIGGER_HOLD_THRESHOLD_MS` in `BaseInteractor`).
- `allowMultipleInteractors = false` drops events from a second interactor type
  while another is hovering.

## Propagation

`InteractionManager.dispatchEvent` runs three phases: `TrickleDown` (from the
outermost `Interactable` ancestor down to the target's parent), `Target`, then
`BubbleUp` (parent up to the outermost ancestor). Each ancestor's own listeners
run with `event.interactable` set to that ancestor and `event.target` the real
target. `event.stopPropagation()` ends the dispatch; later phases and nodes do
not run. `InteractableManipulation` calls it on its host's trigger events.

Event objects are copied per emission; do not rely on mutating them, and do not
retain them across frames expecting live phase values.

## InteractableManipulation state

Idle until a trigger starts with at least one capability active, then Active
until no interactor triggers it or no capability remains. Disabling the
component ends manipulation. The "original" transform used by
`resetPosition/Rotation/Scale/Transform` is cached when the manipulate root is
set (at awake, or each `setManipulateRoot` call), not at grab start.

## Preview

`MouseInteractor` is registered only in the editor and can target any
`Interactable` regardless of its `targetingMode`; the prefab sets its reported
mode to Indirect (`2`). In Preview the interaction runtime uses the legacy
Physics path, so `ProximitySensor` reports any overlapping Physics collider
there, while on device it reports only registered `Interactable` colliders.
