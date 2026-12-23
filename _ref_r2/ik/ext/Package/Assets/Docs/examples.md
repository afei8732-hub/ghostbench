# InteractionKit minimal examples

[← Agent usage index](../README.md)

## Use when

Copy only the smallest example that establishes the package lifecycle and
imports. Compose larger experiences with the CLAD planning, scripting, scene,
and spatial-design skills rather than treating this file as an application
template. Every import below resolves in this package revision.

## Tap on an existing Interactable

```ts
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {InteractorEvent} from "InteractionKit.lspkg/Core/Interactor/InteractorEvent"

@component
export class TapTarget extends BaseScriptComponent {
  private interactable!: Interactable

  onAwake() {
    // Get in onAwake, subscribe in OnStartEvent.
    this.interactable = this.sceneObject.getComponent(Interactable.getTypeName()) as Interactable
    this.createEvent("OnStartEvent").bind(() => {
      // onTriggerEnd = released while still over the target (a tap).
      this.interactable.onTriggerEnd.add((e: InteractorEvent) => print("tapped " + e.interactable.sceneObject.name))
    })
  }
}
```

## Build an Interactable at runtime (collider first)

```ts
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"

function makeInteractive(obj: SceneObject, size: vec3): Interactable {
  // The collider must exist, with a shape, before the Interactable registers.
  const collider = obj.createComponent("Physics.ColliderComponent")
  const shape = Shape.createBoxShape()
  shape.size = size
  collider.shape = shape

  const interactable = obj.createComponent(Interactable.getTypeName()) as Interactable
  interactable.targetingMode = 3 // Direct + Indirect
  return interactable
}
```

## Grab and move

```ts
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {InteractableManipulation} from "InteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation"

@component
export class Grabbable extends BaseScriptComponent {
  onAwake() {
    // Interactable (with a collider) must be on this same SceneObject, targetingMode 3.
    const manipulation = this.sceneObject.createComponent(
      InteractableManipulation.getTypeName()
    ) as InteractableManipulation
    manipulation.setCanRotate(false)
    manipulation.setCanScale(false)

    this.createEvent("OnStartEvent").bind(() => {
      manipulation.onTranslationEnd.add((e) => print("dropped at " + e.currentPosition))
    })
  }
}
```

Single-ray translation works; rotate and scale need two hands (see
[cheat sheet](cheat-sheet.md)).

## Ignore bubbled child events on a parent

```ts
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"

function onlyDirectHits(parent: Interactable, cb: () => void) {
  parent.onTriggerEnd.add((e) => {
    if (e.interactable === e.target) cb() // skip events bubbling from children
  })
}
```

## Hand data and scene singletons

```ts
import {IK} from "InteractionKit.lspkg/IK"

@component
export class PinchWatcher extends BaseScriptComponent {
  onAwake() {
    this.createEvent("OnStartEvent").bind(() => {
      const hand = IK.HandInputData.getDominantHand()
      hand.onPinchDown.add(() => print("pinch strength " + hand.getPinchStrength()))
    })
  }
}
```

Raw hand data comes from tracking; for object targets prefer `Interactable`
events, which the Preview mouse also drives.

## Head-follow and billboard

```ts
import {Billboard} from "InteractionKit.lspkg/Components/Interaction/Billboard/Billboard"
import {Headlock} from "InteractionKit.lspkg/Components/Interaction/Headlock/Headlock"

function followHead(obj: SceneObject) {
  const lock = obj.createComponent(Headlock.getTypeName()) as Headlock
  lock.distance = 60 // cm
  lock.xzEasing = 0.3
  const board = obj.createComponent(Billboard.getTypeName()) as Billboard
  board.yAxisEnabled = true
}
```
