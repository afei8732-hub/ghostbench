import type {Interactable} from "../../Components/Interaction/Interactable/Interactable"
import {InteractorInputType} from "../Interactor/Interactor"
import {DispatchableEventArgs, InteractableEventName, InteractorEvent} from "../Interactor/InteractorEvent"

export type SceneObjectMap = Map<SceneObject, Interactable>

export type StoppableEventArgs = DispatchableEventArgs & {
  propagationStopped: boolean
}

/**
 * The single event object reused across all emissions of one dispatch. It is an
 * {@link InteractorEvent} that additionally carries the dispatch's
 * `propagationStopped` flag, so a dispatch needs no separate spread of its args
 * to track stop state — one allocation, not two. Internal to EventDispatcher;
 * the flag is invisible to public {@link InteractorEvent} consumers.
 */
type DispatchEvent = InteractorEvent & {propagationStopped: boolean}

/**
 * Dispatches an event in 3 phases:
 * - Trickle-down: the event descends the hierarchy, from the first
 * interactable ancestor of the target to its parent
 * - Target: the event is sent to the target
 * - Bubble-up: the event ascends the hierarchy, from the target's parent
 * to its first interactable ancestor
 */
export class EventDispatcher {
  constructor(private sceneObjectMap: SceneObjectMap) {}

  /**
   * Triggers the event propagation
   * @param eventArgs - provides the interactor, the target and the callback name
   */
  dispatch(eventArgs: DispatchableEventArgs): void {
    if (
      eventArgs.target.allowMultipleInteractors === false &&
      (eventArgs.target.hoveringInteractor & eventArgs.interactor.inputType) === 0
    ) {
      // Don't dispatch the event if multiple interactors aren't allowed & there's already an active interactor
      if (eventArgs.target.hoveringInteractor !== InteractorInputType.None) {
        return
      }

      // Cover the edge case where an interactable that doesn't allow multiple interactors has multiple possible interactors
      // The active interactor exits so we can dispatch events on the interactor that previously had its events blocked
      // However, we need to send enter events to update the hovering/triggering interactor input type.
      if (eventArgs.target.hoveringInteractor === InteractorInputType.None && eventArgs.eventName === "HoverUpdate") {
        eventArgs.eventName = "HoverEnter"
      } else if (
        eventArgs.target.triggeringInteractor === InteractorInputType.None &&
        eventArgs.eventName === "TriggerUpdate"
      ) {
        eventArgs.eventName = "TriggerStart"
      }
    }

    const ancestors: Interactable[] = []
    this.getInteractableAncestors(eventArgs.target.sceneObject.getParent(), ancestors, eventArgs.origin?.sceneObject)

    // C2: ONE object per dispatch, reused across all (2N+1) emissions. It is the
    // event payload AND the propagationStopped flag in one — so a dispatch does
    // not spread a second copy of its args just to track stop state (one
    // allocation, not two). Only `interactable` (per node) and `propagationPhase`
    // (per phase) are mutated as we walk; interactor/target/endedInsideInteractable
    // stay constant. stopPropagation flips the flag on this same object; a
    // synchronous re-entrant dispatch builds its own object, so no shared state.
    //
    // TRANSIENT — DO NOT RETAIN. Mutated in place across phases, so valid only
    // for the synchronous duration of a single emission. Public subscribers never
    // receive it directly: Interactable's per-emission {...args, interactable: this}
    // spread copies it at the public boundary (the retain firewall). Never forward
    // this reused object straight to subscribers — a cross-frame retainer would
    // observe mutated/stale fields.
    const event: DispatchEvent = {
      interactor: eventArgs.interactor,
      target: eventArgs.target,
      interactable: eventArgs.target, // overwritten per node
      propagationPhase: "Target", // overwritten per phase
      endedInsideInteractable: eventArgs.endedInsideInteractable,
      propagationStopped: false,
      stopPropagation: () => {
        event.propagationStopped = true
      }
    }

    const eventName = eventArgs.eventName
    this.trickleDown(ancestors, event, eventName)
    this.target(event, eventName)
    this.bubbleUp(ancestors, event, eventName)
  }

  private getInteractableAncestors(
    node: SceneObject | null,
    ancestors: Interactable[],
    excludedNode: SceneObject | undefined = undefined
  ) {
    const sceneObjectMap = this.sceneObjectMap
    while (node !== null && node !== excludedNode) {
      const interactable = sceneObjectMap.get(node)
      if (interactable !== undefined) {
        ancestors.push(interactable)
      }

      node = node.getParent()
    }
  }

  private trickleDown(ancestors: Interactable[], event: DispatchEvent, eventName: InteractableEventName) {
    if (ancestors.length === 0) {
      return
    }
    // propagationPhase is constant for the whole phase — set once, not per node.
    // Only written when the phase actually emits, so the reused event is never
    // left advertising a phase that sent nothing.
    event.propagationPhase = "TrickleDown"
    for (let i = ancestors.length - 1; i >= 0; i--) {
      if (event.propagationStopped) {
        break
      }

      const interactable = ancestors[i]
      event.interactable = interactable
      this.invokeEvent(event, interactable, eventName)
    }
  }

  private target(event: DispatchEvent, eventName: InteractableEventName) {
    if (event.propagationStopped) {
      return
    }

    const interactable = event.target
    event.propagationPhase = "Target"
    event.interactable = interactable
    this.invokeEvent(event, interactable, eventName)
  }

  private bubbleUp(ancestors: Interactable[], event: DispatchEvent, eventName: InteractableEventName) {
    if (ancestors.length === 0 || event.propagationStopped) {
      return
    }
    // propagationPhase is constant for the whole phase — set once, not per node.
    // Only written when the phase actually emits, so the reused event is never
    // left advertising a phase that sent nothing.
    event.propagationPhase = "BubbleUp"
    for (let i = 0; i < ancestors.length; i++) {
      if (event.propagationStopped) {
        break
      }

      const interactable = ancestors[i]
      event.interactable = interactable
      this.invokeEvent(event, interactable, eventName)
    }
  }

  private invokeEvent(event: InteractorEvent, interactable: Interactable, eventName: InteractableEventName) {
    switch (eventName) {
      case "HoverEnter":
        interactable.hoverEnter(event)
        break
      case "HoverUpdate":
        interactable.hoverUpdate(event)
        break
      case "HoverExit":
        interactable.hoverExit(event)
        break
      case "TriggerStart":
        interactable.triggerStart(event)
        break
      case "TriggerUpdate":
        interactable.triggerUpdate(event)
        break
      case "TriggerEnd":
        interactable.triggerEnd(event)
        break
      case "TriggerEndOutside":
        interactable.triggerEndOutside(event)
        break
      case "TriggerCanceled":
        interactable.triggerCanceled(event)
        break
      case "SecondaryTriggerStart":
        interactable.secondaryTriggerStart(event)
        break
      case "SecondaryTriggerUpdate":
        interactable.secondaryTriggerUpdate(event)
        break
      case "SecondaryTriggerEnd":
        interactable.secondaryTriggerEnd(event)
        break
      case "SecondaryTriggerEndOutside":
        interactable.secondaryTriggerEndOutside(event)
        break
      case "SecondaryTriggerCanceled":
        interactable.secondaryTriggerCanceled(event)
        break
      default:
        throw new Error(`Callback ${eventName} is not supported`)
    }
  }
}
