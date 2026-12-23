import {Interactable} from "../../Components/Interaction/Interactable/Interactable"
import {Interactor, InteractorInputType, InteractorTriggerType, TargetingMode} from "../Interactor/Interactor"

import {InteractionPlane} from "../../Components/Interaction/InteractionPlane/InteractionPlane"
import {Singleton} from "../../Decorators/Singleton"
import type {InteractionCastHitData} from "../../Providers/TargetProvider/TargetProvider"
import {ColliderUtils} from "../../Utils/ColliderUtils"
import {LensConfig} from "../../Utils/LensConfig"
import NativeLogger from "../../Utils/NativeLogger"
import type {HandInteractor} from "../HandInteractor/HandInteractor"
import BaseInteractor from "../Interactor/BaseInteractor"
import {DispatchableEventArgs} from "../Interactor/InteractorEvent"
import {createInteractableQueryForRuntime, createInteractionQuery} from "../SpecsInteraction/InteractionQuery"
import {createInteractionRegistrar, InteractionRegistrar} from "../SpecsInteraction/InteractionRegistrar"
import {interactionRuntime} from "../SpecsInteraction/InteractionRuntime"
import {EventDispatcher} from "./EventDispatcher"

const TAG = "InteractionManager"

/**
 * A reusable ray- and sphere-cast query over IK Interactables. The selected implementation
 * follows whether SpecsInteractionModule was enabled when this Lens started.
 */
export interface InteractableQuery {
  rayCastAll(start: vec3, end: vec3, callback: InteractableQueryCallback): void
  sphereCastAll(radius: number, start: vec3, end: vec3, callback: InteractableQueryCallback): void
  destroy(): void
}

/** Receives all matching Interactable hits for one completed cast. */
export type InteractableQueryCallback = (hits: readonly InteractableQueryHit[]) => void

/**
 * One cast hit whose collider currently belongs to an enabled IK Interactable in this Lens.
 * The hit fields are read-only and copied into an owned snapshot before delivery.
 */
export type InteractableQueryHit = Readonly<InteractionCastHitData> & {
  readonly collider: ColliderComponent
}

/**
 * Manages interactions between {@link Interactor} and {@link Interactable}, and
 * decides if events need to be transmitted to {@link Interactable}
 */
@Singleton
export class InteractionManager {
  public static getInstance: () => InteractionManager

  // Logging
  private log = new NativeLogger(TAG)

  private interactors = new Set<Interactor>()
  private _interactables = new Set<Interactable>()
  private _interactionPlanes = new Set<InteractionPlane>()
  private planeOwners = new Map<SceneObject, InteractionPlane>()
  private planeSceneObjects = new Map<SceneObject, InteractionPlane>()
  private planeColliders = new Map<InteractionPlane, ColliderComponent>()
  private colliderToPlaneMap = new Map<ColliderComponent, InteractionPlane>()

  /**
   * Snapshot of each Interactable's last registered collider roster. The Interactable exposes a
   * mutable array, so retaining a copy lets roster changes remove the old collider lookup entries.
   */
  private readonly registeredColliderRosterSnapshots = new Map<Interactable, ColliderComponent[]>()

  public get interactables(): ReadonlySet<Interactable> {
    return this._interactables
  }

  public get interactionPlanes(): ReadonlySet<InteractionPlane> {
    return this._interactionPlanes
  }

  private interactableSceneObjects = new Map<SceneObject, Interactable>()
  private colliderToInteractableMap = new Map<ColliderComponent, Interactable>()
  private _parentPlaneMap = new Map<Interactable, InteractionPlane | null>()
  private eventDispatcher = new EventDispatcher(this.interactableSceneObjects)

  private _debugModeEnabled = false

  private updateDispatcher = LensConfig.getInstance().updateDispatcher

  private _multipleActiveCacheFrame: number = -1
  private _multipleActiveCache: boolean = false

  constructor(
    private readonly registrar: InteractionRegistrar = createInteractionRegistrar(
      interactionRuntime().getRuntimeProfile()
    )
  ) {
    this.defineScriptEvents()
  }

  /**
   * Adds an {@link Interactor} to the interaction manager's registry,
   * so it can be used to determine which {interactors} are interacting
   * with interactables.
   * @param interactor The {@link Interactor} to register.
   */
  registerInteractor(interactor: BaseInteractor): void {
    if (isNull(interactor)) {
      this.log.e("Cannot register null or uninitialized interactor.")
      return
    }

    if (this.debugModeEnabled) {
      interactor.drawDebug = this.debugModeEnabled
    }

    this.interactors.add(interactor)
    this.log.d(`Registered interactor "${interactor.sceneObject.name}"`)
  }

  /**
   * Removes an {@link Interactor} from the interaction manager's registry,
   * so that it will no longer be considered when determining which
   * interactors are interacting with interactables.
   * @param interactor The {@link Interactor} to deregister.
   */
  deregisterInteractor(interactor: BaseInteractor): void {
    if (isNull(interactor)) {
      this.log.e("Cannot deregister null or uninitialized interactor.")
      return
    }
    if (this.interactors.delete(interactor)) {
      this.log.d(`Deregistered interactor "${interactor.sceneObject.name}"`)
    }
  }

  /**
   * Returns all interactors of matching interactor type
   * @param inputType The {@link InteractorInputType} to filter interactors by.
   * @returns An array of interactors that match the input type.
   */
  getInteractorsByType(inputType: InteractorInputType): Interactor[] {
    const returnValue: Interactor[] = []
    this.interactors.forEach((interactor: Interactor) => {
      if ((interactor.inputType & inputType) !== 0) {
        returnValue.push(interactor)
      }
    })

    return returnValue
  }

  /**
   * Returns all interactors that are currently targeting
   * @returns An array of interactors that are targeting.
   */
  getTargetingInteractors(): Interactor[] {
    const returnValue: Interactor[] = []
    this.interactors.forEach((interactor: Interactor) => {
      if (interactor.isTargeting()) {
        returnValue.push(interactor)
      }
    })

    return returnValue
  }

  /**
   * Checks if there are multiple interactors that are both active and targeting.
   * Result is cached per frame.
   * @returns True if there are 2 or more active and targeting interactors.
   */
  hasMultipleActiveTargetingInteractors(): boolean {
    const frame = this.updateDispatcher.frameCount
    if (frame === this._multipleActiveCacheFrame) {
      return this._multipleActiveCache
    }
    this._multipleActiveCacheFrame = frame

    let count = 0
    for (const interactor of this.interactors) {
      if (interactor.isActive() && interactor.isTargeting()) {
        if (++count > 1) {
          this._multipleActiveCache = true
          return true
        }
      }
    }
    this._multipleActiveCache = false
    return false
  }

  /**
   * Adds an {@link InteractionPlane} to the interaction manager's registry,
   * so it can be used to determine which {interactors} are interacting
   * with interaction planes. A SceneObject can own only one InteractionPlane; disabling that
   * component preserves ownership until it is destroyed.
   * @param interactionPlane The {@link InteractionPlane} to register.
   */
  registerInteractionPlane(interactionPlane: InteractionPlane): ColliderComponent | null {
    if (isNull(interactionPlane)) {
      this.log.e("Cannot register null or uninitialized interaction plane.")
      return null
    }
    const owner = this.planeOwners.get(interactionPlane.sceneObject)
    if (owner !== undefined && owner !== interactionPlane) {
      this.log.e(
        `SceneObject "${interactionPlane.sceneObject.name}" already owns an InteractionPlane. ` +
          "Remove the duplicate component or place it on a different SceneObject."
      )
      return null
    }
    this.planeOwners.set(interactionPlane.sceneObject, interactionPlane)
    this._interactionPlanes.add(interactionPlane)
    this.planeSceneObjects.set(interactionPlane.sceneObject, interactionPlane)
    // Coarse-grained invalidation — acceptable because plane registration is infrequent
    // (setup time and enable/disable transitions, not per-frame).
    this._parentPlaneMap.clear()

    const collider = this.registrar.registerInteractionPlane(interactionPlane)
    if (collider !== null) {
      const previousCollider = this.planeColliders.get(interactionPlane)
      if (previousCollider !== undefined && previousCollider !== collider) {
        this.colliderToPlaneMap.delete(previousCollider)
      }
      this.planeColliders.set(interactionPlane, collider)
      this.colliderToPlaneMap.set(collider, interactionPlane)
      if (previousCollider === collider) {
        const handInteractors = this.getInteractorsByType(InteractorInputType.BothHands) as HandInteractor[]
        for (let i = 0; i < handInteractors.length; i++) {
          handInteractors[i].restoreInteractionPlane(interactionPlane)
        }
      }
    }

    interactionPlane.drawDebug = this.debugModeEnabled
    this.registrar.setInteractionPlaneDebug(interactionPlane.sceneObject, this.debugModeEnabled)

    this.log.d(`Registered interaction plane "${interactionPlane.sceneObject.name}"`)
    return collider
  }

  /**
   * Removes an {@link InteractionPlane} from the interaction manager's registry.
   * @param interactionPlane The {@link InteractionPlane} to deregister.
   */
  deregisterInteractionPlane(interactionPlane: InteractionPlane): void {
    if (isNull(interactionPlane)) {
      this.log.e("Cannot deregister null or uninitialized interaction plane.")
      return
    }
    if (!this._interactionPlanes.has(interactionPlane)) {
      return
    }

    const sceneObject = interactionPlane.sceneObject
    const ownsSceneRegistration = this.planeSceneObjects.get(sceneObject) === interactionPlane
    const collider = ownsSceneRegistration ? this.planeColliders.get(interactionPlane) : undefined
    try {
      const handInteractors = this.getInteractorsByType(InteractorInputType.BothHands) as HandInteractor[]
      for (let i = 0; i < handInteractors.length; i++) {
        handInteractors[i].clearInteractionPlane(interactionPlane)
      }
      if (ownsSceneRegistration) {
        this.registrar.deregisterInteractionPlane(sceneObject)
      }
    } finally {
      this._interactionPlanes.delete(interactionPlane)
      if (collider !== undefined) {
        this.colliderToPlaneMap.delete(collider)
      }
      if (ownsSceneRegistration) {
        this.planeSceneObjects.delete(sceneObject)
      }
      // Coarse-grained invalidation — see registerInteractionPlane comment.
      this._parentPlaneMap.clear()
    }

    this.log.d(`Deregistered interaction plane "${sceneObject.name}"`)
  }

  /**
   * Permanently releases resources retained for an InteractionPlane. Disabling a plane only
   * deactivates its local Physics volume so callers can keep the same collider reference when
   * the component is enabled again; destruction releases that retained volume.
   * @internal
   */
  releaseInteractionPlane(interactionPlane: InteractionPlane): void {
    if (isNull(interactionPlane)) {
      this.log.e("Cannot release null or uninitialized interaction plane.")
      return
    }

    const sceneObject = interactionPlane.sceneObject
    if (this.planeOwners.get(sceneObject) !== interactionPlane) {
      return
    }

    try {
      this.deregisterInteractionPlane(interactionPlane)
    } finally {
      try {
        const handInteractors = this.getInteractorsByType(InteractorInputType.BothHands) as HandInteractor[]
        for (let i = 0; i < handInteractors.length; i++) {
          handInteractors[i].forgetInteractionPlane(interactionPlane)
        }
      } finally {
        const collider = this.planeColliders.get(interactionPlane)
        if (collider !== undefined) {
          this.planeColliders.delete(interactionPlane)
          this.colliderToPlaneMap.delete(collider)
        }

        this.planeOwners.delete(sceneObject)
        this.registrar.releaseInteractionPlane(sceneObject)
      }
    }
  }

  /**
   * Adds an {@link Interactable} to the interaction manager's registry.
   * This registry helps speed up calculations when raycasting
   * objects in the scene.
   * @param interactable The {@link Interactable} to register.
   */
  registerInteractable(interactable: Interactable): void {
    if (isNull(interactable)) {
      this.log.e("Cannot register null or uninitialized interactable.")
      return
    }
    const registeredForSceneObject = this.interactableSceneObjects.get(interactable.sceneObject)
    if (registeredForSceneObject !== undefined && registeredForSceneObject !== interactable) {
      this.log.e(`Cannot register more than one Interactable on SceneObject "${interactable.sceneObject.name}".`)
      return
    }

    const colliders = this.findOrCreateColliderForInteractable(interactable)
    if (this._interactables.has(interactable)) {
      this.synchronizeRegisteredColliders(interactable, colliders)
    } else {
      this._interactables.add(interactable)
      this.interactableSceneObjects.set(interactable.sceneObject, interactable)
      for (let i = 0; i < colliders.length; i++) {
        this.colliderToInteractableMap.set(colliders[i], interactable)
      }
      this.registeredColliderRosterSnapshots.set(interactable, colliders.slice())
    }

    this.registrar.registerInteractable(interactable, colliders)

    if (this.debugModeEnabled) {
      for (const collider of colliders) {
        collider.debugDrawEnabled = this.debugModeEnabled
      }
    }

    this.log.d(`Registered interactable "${interactable.sceneObject.name}" with ${colliders.length} colliders`)
  }

  /**
   * Resolves a registered {@link InteractionPlane} from its host SceneObject — the module's
   * engaged-plane read-back reports the HOST SceneObject, and consumers need the component.
   */
  getInteractionPlaneBySceneObject(sceneObject: SceneObject): InteractionPlane | null {
    return this.planeSceneObjects.get(sceneObject) ?? null
  }

  /** Resolves the legacy proximity volume collider to its registered InteractionPlane. */
  getInteractionPlaneByCollider(collider: ColliderComponent): InteractionPlane | null {
    return this.colliderToPlaneMap.get(collider) ?? null
  }

  /**
   * Setter-driven notify hook: pushes an updated options snapshot for an already-registered
   * {@link InteractionPlane} to SpecsInteractionModule. Early-returns while unregistered; the
   * next registration snapshots the component's current values.
   */
  notifyInteractionPlaneOptionsChanged(interactionPlane: InteractionPlane): void {
    if (!this._interactionPlanes.has(interactionPlane)) {
      return
    }
    const previousCollider = this.planeColliders.get(interactionPlane)
    const collider = this.registrar.notifyInteractionPlaneOptionsChanged(interactionPlane)
    if (previousCollider !== undefined && previousCollider !== collider) {
      this.colliderToPlaneMap.delete(previousCollider)
      this.planeColliders.delete(interactionPlane)
    }
    if (collider !== null) {
      this.planeColliders.set(interactionPlane, collider)
      this.colliderToPlaneMap.set(collider, interactionPlane)
    }
  }

  /**
   * Setter-driven notify hook: pushes an updated options snapshot for an already-registered
   * {@link Interactable} to SpecsInteractionModule. Early-returns while unregistered; the next
   * registration snapshots current values. SpecsInteractionModule upserts by SceneObject key, so this
   * is an idempotent re-register.
   */
  notifyInteractableOptionsChanged(interactable: Interactable): void {
    if (!this._interactables.has(interactable)) {
      return
    }
    const colliders = interactable.colliders
    this.synchronizeRegisteredColliders(interactable, colliders)
    this.registrar.notifyInteractableOptionsChanged(interactable, colliders)
  }

  /**
   * Re-registers an {@link Interactable} with a fresh collider walk. Use after runtime
   * reparenting or collider-topology changes (plain option changes flow through the setter
   * notify hooks automatically). No-ops when not registered.
   *
   * The refreshed roster is RE-DERIVED from the SceneObject hierarchy: colliders that were
   * assigned to `colliders` manually from outside the hierarchy are dropped by a refresh.
   * To keep a manual roster, update `colliders` and call
   * {@link notifyInteractableOptionsChanged} instead.
   */
  refreshInteractable(interactable: Interactable): void {
    if (isNull(interactable) || !this._interactables.has(interactable)) {
      return
    }
    this.deregisterInteractable(interactable)
    interactable.colliders = []
    this.registerInteractable(interactable)
  }

  /** Re-registers an {@link InteractionPlane} with a fresh options snapshot. No-ops when absent. */
  refreshInteractionPlane(interactionPlane: InteractionPlane): void {
    if (isNull(interactionPlane) || !this._interactionPlanes.has(interactionPlane)) {
      return
    }
    this.deregisterInteractionPlane(interactionPlane)
    this.registerInteractionPlane(interactionPlane)
  }

  /**
   * Removes an {@link Interactable} from the interaction manager's registry.
   * @param interactable The {@link Interactable} to deregister.
   */
  deregisterInteractable(interactable: Interactable): void {
    if (isNull(interactable)) {
      this.log.e("Cannot deregister null or uninitialized interactable.")
      return
    }
    if (!this._interactables.has(interactable)) {
      return
    }

    const sceneObject = interactable.sceneObject
    const ownsSceneRegistration = this.interactableSceneObjects.get(sceneObject) === interactable
    const registeredRoster = this.registeredColliderRosterSnapshots.get(interactable) ?? interactable.colliders
    try {
      /*
       * When an Interactable is deregistered, check our list of Interactors and clear their current Interactable
       * if it is the same as the Interactable that was just deregistered
       */
      for (const interactor of this.interactors) {
        if (interactor.currentInteractable !== null && interactable === interactor.currentInteractable) {
          interactor.clearCurrentInteractable()
        }
      }

      if (ownsSceneRegistration) {
        this.registrar.deregisterInteractable(sceneObject)
      }
    } finally {
      this._interactables.delete(interactable)
      if (ownsSceneRegistration) {
        this.interactableSceneObjects.delete(sceneObject)
      }
      this._parentPlaneMap.delete(interactable)
      this.registeredColliderRosterSnapshots.delete(interactable)
      this.removeColliderMappings(interactable, registeredRoster)
    }

    this.log.d(`Deregistered interactable "${sceneObject.name}"`)
  }

  /**
   * Returns the nearest ancestor {@link InteractionPlane} for the given interactable,
   * or null if none exists. Results are lazily cached; the cache is invalidated when
   * an InteractionPlane is registered or deregistered.
   */
  getParentPlane(interactable: Interactable): InteractionPlane | null {
    if (isNull(interactable)) {
      this._parentPlaneMap.delete(interactable)
      return null
    }
    let cached = this._parentPlaneMap.get(interactable)
    if (cached !== undefined) {
      if (cached === null || !isNull(cached)) {
        return cached
      }
      this._parentPlaneMap.delete(interactable)
    }
    const sceneObject = interactable.sceneObject
    if (isNull(sceneObject)) {
      return null
    }
    cached = sceneObject.getComponentInAncestors(InteractionPlane.getTypeName(), false, true) as InteractionPlane | null
    this._parentPlaneMap.set(interactable, cached)
    return cached
  }

  /**
   * Creates a cast query over colliders registered to enabled IK Interactables in this Lens.
   * IK automatically selects SpecsInteractionModule or Physics for the Lens's startup runtime
   * profile; the result scope, ordering, and callback shape remain the same in either case.
   *
   * The query continues to see module-registered Interactables whose colliders are excluded from
   * Physics. Destroy the returned query when its owning script or component is destroyed.
   */
  createInteractableQuery(): InteractableQuery {
    return createInteractableQueryForRuntime(this, createInteractionQuery(interactionRuntime().getRuntimeProfile()))
  }

  /**
   * Returns an {@link Interactable} by the collider attached to it.
   * This is an optimization to reduce expensive getComponent calls.
   * @param collider The {@link ColliderComponent} to filter interactables by.
   * @returns The interactable that matches the collider.
   */
  getInteractableByCollider(collider: ColliderComponent): Interactable | null {
    const interactable = this.colliderToInteractableMap.get(collider) ?? null
    if (interactable === null) {
      return null
    }
    if (isNull(interactable)) {
      this.colliderToInteractableMap.delete(collider)
      return null
    }
    const sceneObject = interactable.sceneObject
    if (isNull(sceneObject)) {
      this.colliderToInteractableMap.delete(collider)
      return null
    }
    return sceneObject.enabled ? interactable : null
  }

  /**
   * Whether the collider belongs to the roster most recently registered for this Interactable.
   * Cursor locks use this check because SpecsInteractionModule ignores collider locks that arrive
   * before the matching Interactable registration.
   */
  isColliderRegisteredToInteractable(interactable: Interactable, collider: ColliderComponent): boolean {
    const roster = this.registeredColliderRosterSnapshots.get(interactable)
    if (roster === undefined) {
      return false
    }
    for (let i = 0; i < roster.length; i++) {
      if (roster[i] === collider) {
        return true
      }
    }
    return false
  }

  /**
   * Returns the interactable of the passed {@link SceneObject}.
   * @param sceneObject The {@link SceneObject} to filter interactables by.
   * @returns The interactable that matches the scene object.
   */
  getInteractableBySceneObject(sceneObject: SceneObject): Interactable | null {
    const interactable = this.interactableSceneObjects.get(sceneObject) ?? null

    if (!interactable) {
      return null
    }

    if (isNull(interactable) || isNull(interactable.sceneObject)) {
      this.interactableSceneObjects.delete(sceneObject)
      return null
    }

    return interactable
  }

  /**
   * @deprecated use `getInteractablesThatTarget(targetingMode) instead.`
   * @param targetingMode the targeting mode that the interactable(s) are configured to
   */
  getInteractablesByTargetingMode(targetingMode: TargetingMode): Interactable[] {
    return this.getInteractablesThatTarget(targetingMode)
  }

  /**
   * Returns all interactables that are set to the passed targeting mode.
   * @param targetingMode - {@link TargetingMode} to filter interactables by
   * @returns an array of interactables that match the targeting mode
   */
  getInteractablesThatTarget(targetingMode: TargetingMode): Interactable[] {
    const returnArray: Interactable[] = []
    this._interactables.forEach((interactable: Interactable) => {
      if ((interactable.targetingMode & targetingMode) !== 0) {
        returnArray.push(interactable)
      }
    })
    return returnArray
  }

  /**
   * Dispatches an event in 3 phases:
   * - Trickle-down: the event descends the hierarchy, from the first
   * interactable ancestor of the target to its parent
   * - Target: the event is sent to the target
   * - Bubble-up: the event ascends the hierarchy, from the target's parent
   * to its first interactable ancestor
   *
   * The {@link DispatchableEventArgs | eventArgs.origin} is not included in the propagation path and
   * the dispatch starts at {@link DispatchableEventArgs | eventArgs.origin} child.
   * @param eventArgs The event arguments to dispatch.
   */
  dispatchEvent(eventArgs: DispatchableEventArgs): void {
    this.eventDispatcher.dispatch(eventArgs)
  }

  set debugModeEnabled(enabled: boolean) {
    this._debugModeEnabled = enabled

    for (const interactor of this.interactors.keys()) {
      interactor.drawDebug = enabled
    }

    for (const collider of this.colliderToInteractableMap.keys()) {
      collider.debugDrawEnabled = enabled
    }

    for (const plane of this._interactionPlanes.keys()) {
      plane.drawDebug = enabled
      this.registrar.setInteractionPlaneDebug(plane.sceneObject, enabled)
    }
  }

  get debugModeEnabled(): boolean {
    return this._debugModeEnabled
  }

  private defineScriptEvents(): void {
    this.updateDispatcher.createUpdateEvent("InteractionManagerUpdateEvent").bind(() => this.update())
  }

  /**
   * Iterates through all the interactors, determine which interactables
   * are being interacted with, and send events to them
   */
  private update() {
    // Update interactors
    this.updateInteractors()

    // Process interactor events
    this.interactors.forEach((interactor) => this.processEvents(interactor))
  }

  private processEvents(interactor: Interactor) {
    if (!interactor.enabled) {
      /**
       * Check to see if we were triggering an interactable before
       * losing tracking / being disabled. If we were, send a cancel
       * event to keep the interactable up to date.
       */

      if (interactor.previousInteractable && !isNull(interactor.previousInteractable)) {
        if ((InteractorTriggerType.Select & interactor.previousTrigger) !== 0) {
          this.dispatchEvent({
            target: interactor.previousInteractable,
            interactor: interactor,
            eventName: "TriggerCanceled"
          })
        }

        // [Secondary Trigger] Cancel secondary trigger if the interactor was disabled mid-secondary-trigger.
        if (interactor.previousSecondaryTrigger !== InteractorTriggerType.None) {
          this.dispatchEvent({
            target: interactor.previousInteractable,
            interactor: interactor,
            eventName: "SecondaryTriggerCanceled"
          })
        }

        if ((interactor.inputType & interactor.previousInteractable.hoveringInteractor) !== 0) {
          this.dispatchEvent({
            target: interactor.previousInteractable,
            interactor: interactor,
            eventName: "HoverExit"
          })
        }
      }

      return
    }

    // Process events
    if (interactor.currentInteractable && !isNull(interactor.currentInteractable)) {
      this.processHoverEvents(interactor)

      // [Secondary Trigger] Skip primary trigger processing when secondary trigger is active.
      // On the frame the hold timer elapses, BaseInteractor.processSecondaryTriggerEvents() already
      // canceled the primary trigger (interactor-level), and processSecondaryTriggerEvents() below
      // dispatches TriggerCanceled + SecondaryTriggerStart to the Interactable.
      if (!interactor.isSecondaryTriggering) {
        this.processTriggerEvents(interactor)
      }

      // [Secondary Trigger] Dispatches SecondaryTriggerStart/Update/End/EndOutside to the Interactable
      // based on the interactor's currentSecondaryTrigger vs previousSecondaryTrigger state.
      this.processSecondaryTriggerEvents(interactor)
    } else if (interactor.previousInteractable) {
      if ((interactor.inputType & interactor.previousInteractable.hoveringInteractor) !== 0) {
        this.dispatchEvent({
          target: interactor.previousInteractable,
          interactor: interactor,
          eventName: "HoverExit"
        })
      }

      // If the interactor is no longer interacting with an interactable that it was previously interacting,
      // the trigger has been cancelled rather than ending fully.
      if (interactor.previousTrigger !== InteractorTriggerType.None) {
        this.dispatchEvent({
          target: interactor.previousInteractable,
          interactor: interactor,
          eventName: "TriggerCanceled"
        })
      }

      // [Secondary Trigger] Cancel secondary trigger if the Interactable was lost (disabled/destroyed)
      // while secondary trigger was active.
      if (interactor.previousSecondaryTrigger !== InteractorTriggerType.None) {
        this.dispatchEvent({
          target: interactor.previousInteractable,
          interactor: interactor,
          eventName: "SecondaryTriggerCanceled"
        })
      }
    }
  }

  private updateInteractors() {
    this.interactors.forEach((interactor: Interactor) => {
      interactor.updateState()

      const interactable = interactor.currentInteractable
      // Flush any disabled Interactables from Interactors.
      if (interactable !== null) {
        if (isNull(interactable)) {
          interactor.clearCurrentInteractable()
        } else {
          const sceneObject = interactable.sceneObject
          if (isNull(sceneObject) || !sceneObject.isEnabledInHierarchy || !interactable.enabled) {
            interactor.clearCurrentInteractable()
          }
        }
      }

      if (interactor.currentInteractable !== interactor.previousInteractable) {
        interactor.currentInteractableChanged()
      }

      if (!interactor.isActive()) {
        /**
         * Check to see if we were triggering an interactable before
         * losing tracking / being disabled. If we were, send a cancel
         * event to keep the interactable up to date.
         */
        if (interactor.previousInteractable && !isNull(interactor.previousInteractable)) {
          if ((InteractorTriggerType.Select & interactor.previousTrigger) !== 0) {
            this.dispatchEvent({
              target: interactor.previousInteractable,
              interactor: interactor,
              eventName: "TriggerCanceled"
            })
          }

          // [Secondary Trigger] Cancel secondary trigger if the interactor lost tracking
          // (e.g. hand lost) while secondary trigger was active.
          if (interactor.previousSecondaryTrigger !== InteractorTriggerType.None) {
            this.dispatchEvent({
              target: interactor.previousInteractable,
              interactor: interactor,
              eventName: "SecondaryTriggerCanceled"
            })
          }

          if ((interactor.inputType & interactor.previousInteractable.hoveringInteractor) !== 0) {
            this.dispatchEvent({
              target: interactor.previousInteractable,
              interactor: interactor,
              eventName: "HoverExit"
            })
          }
        }
        return
      }
    })
  }

  private processHoverEvents(interactor: Interactor) {
    if (!interactor.currentInteractable || isNull(interactor.currentInteractable)) {
      return
    }

    // If first time targeted
    if (interactor.previousInteractable !== interactor.currentInteractable) {
      // Alert previous interactable that we've left it
      if (interactor.previousInteractable && !isNull(interactor.previousInteractable)) {
        if ((interactor.inputType & interactor.previousInteractable.hoveringInteractor) !== 0) {
          this.dispatchEvent({
            target: interactor.previousInteractable,
            interactor: interactor,
            eventName: "HoverExit"
          })
        }
      }

      this.dispatchEvent({
        target: interactor.currentInteractable,
        interactor: interactor,
        eventName: "HoverEnter"
      })
    } else {
      this.dispatchEvent({
        target: interactor.currentInteractable,
        interactor: interactor,
        eventName: "HoverUpdate"
      })
    }
  }

  private processTriggerEvents(interactor: Interactor) {
    if (!interactor.currentInteractable || isNull(interactor.currentInteractable)) {
      return
    }

    const previousTrigger = interactor.previousTrigger
    const currentTrigger = interactor.currentTrigger

    const eventArgs = {
      target: interactor.currentInteractable,
      interactor: interactor
    }

    if (previousTrigger === InteractorTriggerType.None && (InteractorTriggerType.Select & currentTrigger) !== 0) {
      this.dispatchEvent({
        ...eventArgs,
        eventName: "TriggerStart"
      })
    } else if (previousTrigger !== InteractorTriggerType.None && currentTrigger !== InteractorTriggerType.None) {
      const wasHoveringCurrentInteractable = interactor.wasHoveringCurrentInteractable
      const isHoveringCurrentInteractable = interactor.isHoveringCurrentInteractable

      // Whenever we detect a change in hover during a trigger, send HoverEnter and HoverExit events.
      if (isHoveringCurrentInteractable && !wasHoveringCurrentInteractable) {
        this.dispatchEvent({
          target: interactor.currentInteractable,
          interactor: interactor,
          eventName: "HoverEnter"
        })
      } else if (!isHoveringCurrentInteractable && wasHoveringCurrentInteractable) {
        this.dispatchEvent({
          target: interactor.currentInteractable,
          interactor: interactor,
          eventName: "HoverExit"
        })
      }

      this.dispatchEvent({
        ...eventArgs,
        eventName: "TriggerUpdate"
      })
    } else if (
      previousTrigger !== InteractorTriggerType.None &&
      // This check ensures that the interactor being in a 'triggering' state only invokes onTriggerEnd of an Interactable
      // if the trigger was actually applied to the Interactable in a previous update.
      !isNull(interactor.previousInteractable)
    ) {
      if (interactor.isHoveringCurrentInteractable) {
        this.dispatchEvent({
          ...eventArgs,
          eventName: "TriggerEnd",
          endedInsideInteractable: (interactor as BaseInteractor).endedInsideInteractable ?? undefined
        })
      } else {
        this.dispatchEvent({
          ...eventArgs,
          eventName: "TriggerEndOutside",
          endedInsideInteractable: (interactor as BaseInteractor).endedInsideInteractable ?? undefined
        })
      }
    }
  }

  /**
   * [Secondary Trigger] Mirrors processTriggerEvents() for the secondary trigger lifecycle.
   * Dispatches SecondaryTriggerStart/Update/End/EndOutside to the Interactable based on
   * the interactor's currentSecondaryTrigger vs previousSecondaryTrigger transition.
   *
   * On the start frame, also dispatches TriggerCanceled to the Interactable (on previousInteractable)
   * to formally end the primary trigger that was active before the hold timer elapsed.
   */
  private processSecondaryTriggerEvents(interactor: Interactor) {
    const previousSecondary = interactor.previousSecondaryTrigger
    const currentSecondary = interactor.currentSecondaryTrigger

    if (previousSecondary === InteractorTriggerType.None && currentSecondary === InteractorTriggerType.None) {
      return
    }

    // SecondaryTriggerStart: first cancel the primary trigger on the Interactable (the hold timer
    // just elapsed, so the primary trigger needs a formal TriggerCanceled), then dispatch
    // SecondaryTriggerStart to begin the secondary trigger lifecycle.
    if (previousSecondary === InteractorTriggerType.None && currentSecondary !== InteractorTriggerType.None) {
      // Dispatch TriggerCanceled on previousInteractable to end the primary trigger.
      // Uses previousInteractable because the primary trigger was started on that target.
      if (interactor.previousInteractable && !isNull(interactor.previousInteractable)) {
        this.dispatchEvent({
          target: interactor.previousInteractable,
          interactor: interactor,
          eventName: "TriggerCanceled"
        })
      }

      // Dispatch SecondaryTriggerStart on currentInteractable to begin secondary trigger.
      if (interactor.currentInteractable && !isNull(interactor.currentInteractable)) {
        this.dispatchEvent({
          target: interactor.currentInteractable,
          interactor: interactor,
          eventName: "SecondaryTriggerStart"
        })
      }
    }
    // SecondaryTriggerUpdate: secondary trigger held for another frame.
    else if (previousSecondary !== InteractorTriggerType.None && currentSecondary !== InteractorTriggerType.None) {
      if (interactor.currentInteractable && !isNull(interactor.currentInteractable)) {
        this.dispatchEvent({
          target: interactor.currentInteractable,
          interactor: interactor,
          eventName: "SecondaryTriggerUpdate"
        })
      }
    }
    // SecondaryTriggerEnd / SecondaryTriggerEndOutside: user released while secondary trigger was active.
    // Uses currentInteractable if available, falls back to previousInteractable.
    else if (previousSecondary !== InteractorTriggerType.None && currentSecondary === InteractorTriggerType.None) {
      const target = interactor.currentInteractable ?? interactor.previousInteractable
      if (target && !isNull(target)) {
        if (interactor.isHoveringCurrentInteractable) {
          this.dispatchEvent({
            target: target,
            interactor: interactor,
            eventName: "SecondaryTriggerEnd"
          })
        } else {
          this.dispatchEvent({
            target: target,
            interactor: interactor,
            eventName: "SecondaryTriggerEndOutside"
          })
        }
      }
    }
  }

  /**
   * Looks for colliders in the descendants of the param {@link Interactable}
   * if not collider is found, one is created.
   * @param interactable the interactable for which to find or create the collider
   * @returns an array of {@link ColliderComponent}
   */
  private findOrCreateColliderForInteractable(interactable: Interactable): ColliderComponent[] {
    let colliders = interactable.colliders
    const sceneObject = interactable.sceneObject
    if (colliders.length === 0) {
      colliders = this.findCollidersForSceneObject(sceneObject, colliders, true)
    }
    if (colliders.length === 0) {
      this.log.e(
        `No ColliderComponent in ${sceneObject.name}'s hierarchy. Creating temporary collider. Please create a ColliderComponent for this SceneObject.`
      )

      colliders.push(sceneObject.createComponent("Physics.ColliderComponent"))
    }
    interactable.colliders = colliders
    return colliders
  }

  /** Reconciles IK hit lookup with the collider roster most recently sent to SpecsInteractionModule. */
  private synchronizeRegisteredColliders(interactable: Interactable, colliders: ColliderComponent[]): void {
    const registeredRoster = this.registeredColliderRosterSnapshots.get(interactable) ?? []
    let unchanged = registeredRoster.length === colliders.length
    for (let i = 0; unchanged && i < registeredRoster.length; i++) {
      unchanged = registeredRoster[i] === colliders[i]
    }
    if (unchanged) {
      return
    }

    this.removeColliderMappings(interactable, registeredRoster)
    for (let i = 0; i < colliders.length; i++) {
      this.colliderToInteractableMap.set(colliders[i], interactable)
    }
    this.registeredColliderRosterSnapshots.set(interactable, colliders.slice())
  }

  private removeColliderMappings(interactable: Interactable, colliders: ColliderComponent[]): void {
    for (let i = 0; i < colliders.length; i++) {
      const collider = colliders[i]
      if (this.colliderToInteractableMap.get(collider) === interactable) {
        this.colliderToInteractableMap.delete(collider)
      }
    }
    for (let i = 0; i < colliders.length; i++) {
      const collider = colliders[i]
      ColliderUtils.invalidateCacheEntry(collider)
    }
  }

  /**
   * Finds all colliders in the descendants of an {@link SceneObject} with the following rules:
   * - If the current {@link SceneObject} is not root and has an {@link Interactable} component,
   * we stop the search as we do not want to associate this child's colliders.
   * - Else we accumulate all {@link ColliderComponent} and return them
   * @param sceneObject the {@link SceneObject} for which to look for colliders
   * - If some colliders are already registered
   * @param colliders the current array of colliders
   * @param isRoot whether the sceneObject is the root of the search
   * @returns an array of {@link ColliderComponent}
   */
  private findCollidersForSceneObject(
    sceneObject: SceneObject,
    colliders: ColliderComponent[],
    isRoot: boolean = false
  ): ColliderComponent[] {
    const interactable = sceneObject.getComponent(Interactable.getTypeName())
    const interactionPlane = sceneObject.getComponent(InteractionPlane.getTypeName())

    // Nested Interactables always own their subtree. The module profile also excludes nested
    // InteractionPlane geometry because those planes are registered independently; the legacy
    // Physics path retains the historical collider walk.
    if (
      !isRoot &&
      (interactable !== null || (interactionPlane !== null && this.registrar.excludeNestedInteractionPlanes))
    ) {
      return colliders
    }

    const foundColliders = sceneObject.getComponents("Physics.ColliderComponent")
    const collidersRegistered =
      foundColliders.find((collider: ColliderComponent) => this.colliderToInteractableMap.has(collider)) !== undefined

    if (collidersRegistered) {
      this.log.w(`Some colliders in ${sceneObject.name} were already registered with an Interactable object.`)
    }

    colliders.push(...foundColliders)

    const childrenCount = sceneObject.getChildrenCount()
    for (let i = 0; i < childrenCount; i++) {
      this.findCollidersForSceneObject(sceneObject.getChild(i), colliders)
    }

    return colliders
  }
}
