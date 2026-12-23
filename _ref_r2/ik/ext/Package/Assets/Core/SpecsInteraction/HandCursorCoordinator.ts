import {Interactable, TargetingVisual} from "../../Components/Interaction/Interactable/Interactable"
import {InteractableManipulation} from "../../Components/Interaction/InteractableManipulation/InteractableManipulation"
import type {InteractionPlane} from "../../Components/Interaction/InteractionPlane/InteractionPlane"
import {CursorMode, isCursorMode} from "../../Components/Interaction/InteractorCursor/CursorMode"
import WorldCameraFinderProvider from "../../Providers/CameraProvider/WorldCameraFinderProvider"
import {HandType} from "../../Providers/HandInputData/HandType"
import type {PublicApi, unsubscribe} from "../../Utils/Event"
import NativeLogger from "../../Utils/NativeLogger"
import {InteractionManager} from "../InteractionManager/InteractionManager"
import {Interactor, InteractorTriggerType, TargetingMode} from "../Interactor/Interactor"
import {CursorLockArbiter, cursorLockArbiterFor, CursorLockPriority} from "./CursorLockArbiter"
import {CursorVisualStatePublisher} from "./CursorVisualStatePublisher"
import {HandCursorReadback, HandCursorSnapshot} from "./HandCursorReadback"
import {InteractorRegistry, interactorRegistry} from "./InteractorRegistry"

const TAG = "HandCursorCoordinator"
const CURSOR_VISIBILITY_THRESHOLD = 0.01

type HandCursorInteractor = Interactor & {
  readonly fieldState: SpecsInteractionModule.FieldState
  readonly secondaryTriggerHoldThreshold: number
  readonly hand: {
    readonly onHandFound: PublicApi<void>
    readonly onHandLost: PublicApi<void>
  }
  isTracking(): boolean
}

type TriggerLatch = {
  interactable: Interactable
  localHit: vec3
  initialWorld: vec3
  planePoint: vec3
  planeNormal: vec3
}

type TrackingLockState = "available" | "lost" | "awaiting-neutral"

/** @internal */
export type HandCursorFrameState = {
  cursor: HandCursorSnapshot["cursor"]
  ray: HandCursorSnapshot["ray"]
  /** Cursor-channel opacity before SIK's explicit presentation visibility policy. */
  cursorAlpha: number
  /** Whether SIK currently asks SpecsInteractionModule to present the cursor visual. */
  cursorVisible: boolean
  rayAlpha: number
  rayVisible: boolean
  requestedVisible: boolean
}

/** @internal */
type HandCursorCoordinatorDependencies = {
  registry?: InteractorRegistry
  arbiter?: CursorLockArbiter
  readback?: HandCursorReadback
  visualPublisher?: CursorVisualStatePublisher
  interactionManager?: InteractionManager
  log?: NativeLogger
  visualStateFactory?: () => SpecsInteractionModule.CursorVisualState
  manipulationPredicate?: (interactable: Interactable) => boolean
  cameraForward?: () => vec3
}

const defaultManipulationPredicate = (interactable: Interactable): boolean => {
  if (isDestroyedInteractable(interactable)) {
    return false
  }
  const component = interactable.sceneObject.getComponent(
    InteractableManipulation.getTypeName()
  ) as InteractableManipulation | null
  return (
    component !== null &&
    component.enabled &&
    (component.canRotate() || component.canTranslate() || component.canScale())
  )
}

/** Native-backed ScriptComponents must be checked before any of their properties are read. */
const isDestroyedInteractable = (interactable: Interactable): boolean =>
  isNull(interactable) || isNull(interactable.sceneObject)

/**
 * CursorMode is SIK's public cursor policy: it also represents Disabled visibility and Custom
 * TypeScript rendering. CursorVisualMode only selects visuals supported by SpecsInteractionModule,
 * so the two enums remain separate and are translated explicitly at this publication boundary.
 */
const moduleModeFor = (mode: CursorMode): SpecsInteractionModule.CursorVisualMode => {
  switch (mode) {
    case CursorMode.Auto:
    case CursorMode.Disabled:
    case CursorMode.Custom:
      return SpecsInteractionModule.CursorVisualMode.Auto
    case CursorMode.Translate:
      return SpecsInteractionModule.CursorVisualMode.Translate
    case CursorMode.ScaleTopLeft:
      return SpecsInteractionModule.CursorVisualMode.ScaleTopLeft
    case CursorMode.ScaleTopRight:
      return SpecsInteractionModule.CursorVisualMode.ScaleTopRight
    default:
      return SpecsInteractionModule.CursorVisualMode.Auto
  }
}

/**
 * Owns the hand-only cursor policy that remains in TypeScript: visual treatment, explicit
 * visibility, Ray selection, and higher-priority cursor locks. SpecsInteractionModule read-back
 * supplies the rendered cursor position and opacity; this class never solves or writes a hand
 * cursor transform.
 *
 * @internal
 */
export class HandCursorCoordinator {
  private readonly readback: HandCursorReadback
  private readonly visualPublisher: CursorVisualStatePublisher
  private readonly ownsVisualPublisher: boolean
  private readonly arbiter: CursorLockArbiter
  private readonly interactionManager: InteractionManager
  private readonly log: NativeLogger
  private readonly manipulationPredicate: (interactable: Interactable) => boolean
  private readonly cameraForward: () => vec3

  private readonly triggerSource = {}
  private readonly overrideSource = {}
  private readonly triggerIntent = {
    kind: "plane" as const,
    origin: vec3.zero(),
    normal: vec3.zero(),
    fallback: vec3.zero()
  }
  private readonly overrideIntent = {kind: "position" as const, position: vec3.zero()}
  private readonly manipulationIntent = {
    kind: "collider" as const,
    collider: null as unknown as ColliderComponent,
    worldPosition: vec3.zero()
  }
  private readonly publishState = {
    mode: SpecsInteractionModule.CursorVisualMode.Auto,
    holdProgress: 0,
    holdThresholdMs: 0,
    secondaryTriggering: false,
    poking: false,
    nearField: false
  }

  private readonly frame: HandCursorFrameState
  private triggerLatch: TriggerLatch | null = null
  private manipulationTarget: Interactable | null = null
  private manipulationCollider: ColliderComponent | null = null
  private lockedTrigger = InteractorTriggerType.None
  private triggerCursorSuppressed = false
  private requestedVisible = true
  private _cursorMode = CursorMode.Auto
  private warnedCustom = false
  private trackingLockState: TrackingLockState
  private suspended = false
  private destroyed = false
  private actionTimerHoldProgressOverride: number | null = null
  private actionTimerHoldThresholdOverrideMs = 0
  private readonly unsubscribeHandFound: unsubscribe
  private readonly unsubscribeHandLost: unsubscribe

  positionOverride: vec3 | null = null

  constructor(
    hand: HandType,
    private readonly interactor: HandCursorInteractor,
    dependencies: HandCursorCoordinatorDependencies = {}
  ) {
    const registry = dependencies.registry ?? interactorRegistry()
    this.arbiter = dependencies.arbiter ?? cursorLockArbiterFor(hand)
    this.readback = dependencies.readback ?? new HandCursorReadback(hand, registry)
    this.ownsVisualPublisher =
      dependencies.visualPublisher === undefined && dependencies.visualStateFactory !== undefined
    this.visualPublisher =
      dependencies.visualPublisher ??
      (dependencies.visualStateFactory === undefined
        ? registry.cursorVisualStatePublisherFor(hand)
        : new CursorVisualStatePublisher(hand, registry, dependencies.visualStateFactory))
    this.interactionManager = dependencies.interactionManager ?? InteractionManager.getInstance()
    this.log = dependencies.log ?? new NativeLogger(TAG)
    this.manipulationPredicate = dependencies.manipulationPredicate ?? defaultManipulationPredicate
    this.cameraForward = dependencies.cameraForward ?? (() => WorldCameraFinderProvider.getInstance().forward())

    const snapshot = this.readback.refresh(false)
    this.frame = {
      cursor: snapshot.cursor,
      ray: snapshot.ray,
      cursorAlpha: 0,
      cursorVisible: false,
      rayAlpha: 0,
      rayVisible: false,
      requestedVisible: true
    }
    this.trackingLockState = interactor.isTracking() ? "available" : "lost"
    this.unsubscribeHandFound = interactor.hand.onHandFound.add(() => this.handleHandFound())
    this.unsubscribeHandLost = interactor.hand.onHandLost.add(() => this.handleHandLost())
  }

  get cursorMode(): CursorMode {
    return this._cursorMode
  }

  set cursorMode(mode: CursorMode) {
    if (!isCursorMode(mode)) {
      this.log.w("Ignoring an unsupported cursor mode.")
      return
    }
    this._cursorMode = mode
    if (mode === CursorMode.Custom && !this.warnedCustom) {
      this.warnedCustom = true
      this.log.w("Custom hand cursors are not rendered by SpecsInteractionModule; using the module's Auto visual.")
    }
  }

  setVisible(visible: boolean): void {
    this.requestedVisible = visible
  }

  /** @internal Supplies a cursor-only action-timer state owned by InteractorCursor. */
  setActionTimerOverride(holdProgress: number | null, holdThresholdMs: number): void {
    this.actionTimerHoldProgressOverride = holdProgress
    this.actionTimerHoldThresholdOverrideMs = holdProgress === null ? 0 : holdThresholdMs
  }

  /**
   * Retires persistent cursor ownership while the component that owns this coordinator is disabled.
   * The owner's visibility request is preserved so resume can restore the same policy.
   */
  suspend(): void {
    if (this.destroyed || this.suspended) {
      return
    }
    this.suspended = true
    this.clearTriggerClaims()
    this.arbiter.release(this.overrideSource)
    this.visualPublisher.setVisible(false)
    this.frame.cursorAlpha = 0
    this.frame.cursorVisible = false
    this.frame.rayAlpha = 0
    this.frame.rayVisible = false
  }

  /** Allows the next update to rebuild cursor ownership from the interactor's current state. */
  resume(): void {
    if (!this.destroyed) {
      this.suspended = false
    }
  }

  /** Refreshes module read-back, publishes policy edges, and returns one reused frame view. */
  update(): HandCursorFrameState {
    if (this.destroyed) {
      return this.frame
    }
    if (this.suspended) {
      // Disabled cursors retain this lightweight revision check so a hidden claim cannot disappear
      // if the module replaces its interactor handle while the owning component is suspended.
      this.visualPublisher.reconcile()
      return this.frame
    }

    this.updateLocks()
    this.publishVisualState()

    const policyVisible =
      this.requestedVisible && this._cursorMode !== CursorMode.Disabled && !this.triggerCursorSuppressed
    const targetVisual = this.currentTargetingVisual()
    // Resolve Ray-versus-cursor selection independently from built-in presentation visibility.
    // Lens-owned cursor visuals still need an accurate cursorAlpha while SIK's visual is hidden.
    const rayRequested =
      this.positionOverride === null &&
      (this.interactor.activeTargetingMode & TargetingMode.Indirect) !== 0 &&
      targetVisual === TargetingVisual.Ray
    const snapshot = this.readback.refresh(rayRequested)
    const canDrawRay = snapshot.cursor.isTracked && snapshot.ray.isTracked
    const logicalRayVisible = rayRequested && canDrawRay
    const cursorVisible = policyVisible && !logicalRayVisible
    const rayVisible = policyVisible && logicalRayVisible
    this.visualPublisher.setVisible(cursorVisible)

    this.frame.cursorAlpha = !logicalRayVisible && snapshot.cursor.isTracked ? snapshot.cursor.opacity : 0
    this.frame.cursorVisible = cursorVisible && this.frame.cursorAlpha > CURSOR_VISIBILITY_THRESHOLD
    this.frame.rayAlpha = rayVisible ? snapshot.cursor.opacity : 0
    this.frame.rayVisible = rayVisible
    this.frame.requestedVisible = this.requestedVisible
    return this.frame
  }

  destroy(): void {
    if (this.destroyed) {
      return
    }
    this.triggerLatch = null
    this.manipulationTarget = null
    this.manipulationCollider = null
    this.lockedTrigger = InteractorTriggerType.None
    this.triggerCursorSuppressed = false
    this.unsubscribeHandFound()
    this.unsubscribeHandLost()
    this.arbiter.removeSource(this.triggerSource)
    this.arbiter.removeSource(this.overrideSource)
    this.positionOverride = null
    if (this.ownsVisualPublisher) {
      this.visualPublisher.destroy()
    } else {
      this.visualPublisher.resetToHidden()
    }
    this.frame.cursorAlpha = 0
    this.frame.cursorVisible = false
    this.frame.rayAlpha = 0
    this.frame.rayVisible = false
    this.destroyed = true
  }

  private updateLocks(): void {
    const currentTrigger = this.interactor.currentTrigger
    if (!this.interactor.isActive() || this.trackingLockState !== "available") {
      this.clearTriggerClaims()
      this.arbiter.release(this.overrideSource)
      if (
        this.trackingLockState === "awaiting-neutral" &&
        !this.isCursorLockTrigger(currentTrigger) &&
        !this.interactor.isSecondaryTriggering
      ) {
        // Hand tracking events may arrive between regular Update and this LateUpdate. Consume one
        // neutral frame before rearming so a trigger value from the previous tracking epoch cannot
        // recreate a persistent module lock later in the same frame.
        this.trackingLockState = "available"
      }
      return
    }

    // Reconcile an earlier publication failure. A fresh native handle waits for the current
    // frame's renewal below rather than restoring a claim from the previous frame.
    this.arbiter.reconcile()

    if (
      (this.triggerLatch !== null && isDestroyedInteractable(this.triggerLatch.interactable)) ||
      (this.manipulationTarget !== null && isDestroyedInteractable(this.manipulationTarget))
    ) {
      this.triggerLatch = null
      this.manipulationTarget = null
      this.manipulationCollider = null
      this.triggerCursorSuppressed = true
      this.arbiter.release(this.triggerSource)
    }

    // Interactables may replace their collider roster while a pinch is held. Re-resolve the claim
    // instead of leaving the module locked to a collider it no longer owns.
    let manipulationClaimInvalidated = false
    if (
      this.manipulationTarget !== null &&
      (this.manipulationCollider === null ||
        isNull(this.manipulationCollider) ||
        !this.interactionManager.isColliderRegisteredToInteractable(this.manipulationTarget, this.manipulationCollider))
    ) {
      this.manipulationTarget = null
      this.manipulationCollider = null
      this.lockedTrigger = InteractorTriggerType.None
      manipulationClaimInvalidated = true
    }
    const hasPrimaryLockTrigger = this.isCursorLockTrigger(currentTrigger)
    if (this.triggerCursorSuppressed && hasPrimaryLockTrigger && currentTrigger !== this.lockedTrigger) {
      this.triggerCursorSuppressed = false
      this.lockedTrigger = InteractorTriggerType.None
    }
    // Secondary activation suppresses the primary trigger after its cursor claim has latched. Keep
    // that claim until the secondary interaction ends so the module cursor follows SIK's held target.
    if (!hasPrimaryLockTrigger && !this.interactor.isSecondaryTriggering) {
      this.clearTriggerClaims()
    } else if (
      hasPrimaryLockTrigger &&
      !this.triggerCursorSuppressed &&
      (this.lockedTrigger !== currentTrigger || (this.triggerLatch === null && this.manipulationTarget === null))
    ) {
      this.latchCurrentTrigger(currentTrigger)
    }
    if (manipulationClaimInvalidated && this.triggerLatch === null && this.manipulationTarget === null) {
      this.arbiter.release(this.triggerSource)
    }

    if (this.triggerLatch !== null) {
      this.refreshTriggerPlane()
      const intent = this.triggerIntent
      intent.origin.copyFrom(this.triggerLatch.planePoint)
      intent.normal.copyFrom(this.triggerLatch.planeNormal)
      intent.fallback.copyFrom(this.triggerLatch.initialWorld)
      this.arbiter.claim(this.triggerSource, CursorLockPriority.Trigger, intent)
    } else if (this.manipulationTarget !== null && this.manipulationCollider !== null) {
      const intent = this.manipulationIntent
      intent.collider = this.manipulationCollider
      this.arbiter.claim(this.triggerSource, CursorLockPriority.Trigger, intent)
    }

    if (this.positionOverride === null) {
      this.arbiter.release(this.overrideSource)
    } else {
      this.overrideIntent.position.copyFrom(this.positionOverride)
      this.arbiter.claim(this.overrideSource, CursorLockPriority.Override, this.overrideIntent)
    }
  }

  private handleHandFound(): void {
    if (this.trackingLockState === "lost") {
      this.trackingLockState = "awaiting-neutral"
    }
  }

  private handleHandLost(): void {
    this.trackingLockState = "lost"
    this.clearTriggerClaims()
    this.arbiter.release(this.overrideSource)
  }

  private latchCurrentTrigger(trigger: InteractorTriggerType): void {
    const interactable = this.interactor.currentInteractable
    const hit = this.interactor.targetHitPosition
    if (interactable === null || hit === null || isDestroyedInteractable(interactable)) {
      return
    }

    if (trigger === InteractorTriggerType.Pinch && this.manipulationPredicate(interactable)) {
      const collider = this.registeredManipulationCollider(interactable)
      if (collider === null) {
        return
      }
      this.triggerLatch = null
      this.manipulationTarget = interactable
      this.manipulationCollider = collider
      this.manipulationIntent.collider = collider
      this.manipulationIntent.worldPosition.copyFrom(hit)
      this.lockedTrigger = trigger
      return
    }

    const transform = interactable.sceneObject.getTransform().getWorldTransform()
    const parentPlane = interactable.ignoreInteractionPlane ? null : this.enabledParentPlane(interactable)
    this.manipulationTarget = null
    this.manipulationCollider = null
    this.triggerLatch = {
      interactable,
      localHit: transform.inverse().multiplyPoint(hit),
      initialWorld: hit.clone(),
      planePoint: hit.clone(),
      planeNormal: (parentPlane === null ? this.cameraForward() : parentPlane.normal).clone()
    }
    this.lockedTrigger = trigger
  }

  private refreshTriggerPlane(): void {
    const latch = this.triggerLatch!
    if (isDestroyedInteractable(latch.interactable)) {
      return
    }
    const transform = latch.interactable.sceneObject.getTransform().getWorldTransform()
    const worldPoint = transform.multiplyPoint(latch.localHit)
    latch.planePoint.copyFrom(worldPoint)
    const parentPlane = this.enabledParentPlane(latch.interactable)
    if (parentPlane !== null && !latch.interactable.ignoreInteractionPlane) {
      const normal = parentPlane.normal
      latch.planeNormal.copyFrom(normal)
    }
  }

  private clearTriggerClaims(): void {
    this.triggerLatch = null
    this.manipulationTarget = null
    this.manipulationCollider = null
    this.lockedTrigger = InteractorTriggerType.None
    this.triggerCursorSuppressed = false
    this.arbiter.release(this.triggerSource)
  }

  private isCursorLockTrigger(trigger: InteractorTriggerType): boolean {
    return trigger === InteractorTriggerType.Pinch || trigger === InteractorTriggerType.Poke
  }

  private registeredManipulationCollider(interactable: Interactable): ColliderComponent | null {
    const hitCollider = this.interactor.targetHitInfo?.hit.collider
    if (
      hitCollider !== null &&
      hitCollider !== undefined &&
      !isNull(hitCollider) &&
      this.interactionManager.isColliderRegisteredToInteractable(interactable, hitCollider)
    ) {
      return hitCollider
    }
    const colliders = interactable.colliders
    for (let i = 0; i < colliders.length; i++) {
      const collider = colliders[i]
      if (!isNull(collider) && this.interactionManager.isColliderRegisteredToInteractable(interactable, collider)) {
        return collider
      }
    }
    return null
  }

  private publishVisualState(): void {
    const hasOverride = this.actionTimerHoldProgressOverride !== null
    const holdProgress = this.actionTimerHoldProgressOverride ?? this.interactor.holdTimerProgress
    const state = this.publishState
    state.mode = moduleModeFor(this._cursorMode)
    state.holdProgress = holdProgress
    state.holdThresholdMs = hasOverride
      ? this.actionTimerHoldThresholdOverrideMs
      : holdProgress > 0 || this.interactor.isSecondaryTriggering
        ? this.interactor.secondaryTriggerHoldThreshold
        : 0
    state.secondaryTriggering = this.interactor.isSecondaryTriggering
    state.poking = this.interactor.currentTrigger === InteractorTriggerType.Poke
    state.nearField = this.interactor.fieldState !== SpecsInteractionModule.FieldState.FarField
    this.visualPublisher.publish(state)
  }

  private currentTargetingVisual(): number {
    const interactable =
      this.triggerLatch?.interactable ?? this.manipulationTarget ?? this.interactor.currentInteractable
    if (interactable === null || isDestroyedInteractable(interactable)) {
      return TargetingVisual.None
    }
    const plane = this.enabledParentPlane(interactable)
    if (plane !== null && !interactable.ignoreInteractionPlane) {
      return plane.targetingVisual
    }
    return interactable.targetingVisual
  }

  private enabledParentPlane(interactable: Interactable): InteractionPlane | null {
    const plane = this.interactionManager.getParentPlane(interactable)
    return plane !== null && plane.enabled && plane.sceneObject.isEnabledInHierarchy ? plane : null
  }
}
