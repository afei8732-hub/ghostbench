import {Interactable} from "../../Components/Interaction/Interactable/Interactable"
import type {InteractionPlane} from "../../Components/Interaction/InteractionPlane/InteractionPlane"
import {HandInputData} from "../../Providers/HandInputData/HandInputData"
import {HandType} from "../../Providers/HandInputData/HandType"
import TargetProvider, {
  InteractableHitData,
  InteractableHitInfo,
  InteractionCastHitData
} from "../../Providers/TargetProvider/TargetProvider"
import {FrameCache} from "../../Utils/FrameCache"
import NativeLogger from "../../Utils/NativeLogger"
import {InteractorTriggerType, TargetingMode} from "../Interactor/Interactor"
import {createInteractionQuery, InteractionQuery} from "../SpecsInteraction/InteractionQuery"
import {interactionRuntime} from "../SpecsInteraction/InteractionRuntime"
import {
  createProximitySourceFactory,
  ProximityOverlap,
  ProximitySource,
  ProximitySourceFactory
} from "../SpecsInteraction/ProximitySource"
import BaseInteractor from "./BaseInteractor"
import {
  FINGERTIP_FORWARD_OFFSET,
  FINGERTIP_MAINTAIN_RADIUS,
  FINGERTIP_SPHERECAST_RADIUS,
  FINGERTIP_UP_OFFSET
} from "./FingertipConstants"

/**
 * Config for PhysicalInteractionProvider
 */
export type PhysicalInteractionProviderConfig = {
  handType: HandType
  shouldPreventTargetUpdate: () => boolean
  colliderEnterRadius: number
  colliderExitRadius: number
  drawDebug: boolean
}

type PendingProximityOwnership = {
  collider: ColliderComponent
  needsInteractable: boolean
  needsPlane: boolean
}

const POKE_STRENGTH_DISTANCE_THRESHOLD_CM = 2.5
const PUSH_THROUGH_THRESHOLD_CM = 5.0
const POKE_DIRECTION_THRESHOLD = 0.6

// Minimum squared midpoint movement (cm²) before the hover-maintained synthetic hit is
// refreshed. Below this the hand is effectively stationary and the refresh (transform
// reads + localHitPosition recompute) is skipped. 0.05cm movement threshold, squared.
const HOVER_HIT_REFRESH_MIN_DELTA_SQ_CM = 0.0025

function isLiveCollider(collider: ColliderComponent | null): collider is ColliderComponent {
  return collider !== null && !isNull(collider) && collider.getSceneObject() !== null
}

function hasLiveCollider(hit: InteractionCastHitData): hit is InteractableHitData {
  return isLiveCollider(hit.collider)
}

enum PokeXDirection {
  None = 0,
  Right = 1,
  Left = 2,
  All = 3
}

enum PokeYDirection {
  None = 0,
  Up = 1,
  Down = 2,
  All = 3
}

enum PokeZDirection {
  None = 0,
  Forward = 1,
  Back = 2,
  All = 3
}

/**
 * Unified provider for physical interactions (Poke and Direct/Pinch).
 * Combines precise index finger detection (spherecast) with proximity detection (collider).
 *
 * This provider handles both poke and pinch gestures in a single state machine,
 * eliminating async coordination issues between separate providers and enabling
 * seamless transitions between interaction types.
 */
export class PhysicalInteractionProvider extends TargetProvider {
  readonly targetingMode: TargetingMode = TargetingMode.Poke | TargetingMode.Direct

  // Hand tracking
  private handProvider: HandInputData = HandInputData.getInstance()
  private hand = this.handProvider.getHand(this.config.handType)

  // Detection System 1: precise index-finger contact
  private indexFingerTouchedInteractables: Set<Interactable> = new Set()
  private raycastHitMap: Map<Interactable, InteractableHitData> = new Map()
  private destroyed = false
  // Both query backends resolve before the next Update. The shared callback can therefore reject
  // every result queued before reset without allocating a closure for each cast.
  private readonly castState = {generation: 0, pendingGeneration: -1}
  // World-space offset (hit − index/thumb midpoint) cached on the first held pinch frame.
  // Used to translate the synthetic Direct hit with the hand during a sticky pinch so
  // downstream consumers (cursor, Frame corner-scale) get a live grab point.
  private _pinchHitMidpointOffset: vec3 | null = null
  // Value-gate for the hover-maintained synthetic-hit refresh (see CASE 0).
  private readonly _lastHoverRefreshPosition = new vec3(0, 0, 0)
  private _hasHoverRefreshPosition: boolean = false
  private _pokeDepth: number = 0
  private _tipToKnuckleDistance: number = 0
  private _hasPushedThrough: boolean = false
  private initialPokePosition: vec3 | null = null // Where the surface was hit when poke started
  private initialFingerTipPosition: vec3 | null = null // Where the fingertip was when poke started
  private activePokeInteractable: Interactable | null = null
  private invalidPokeInteractables: Set<Interactable> = new Set<Interactable>()

  // Detection System 2: Hand nearby detection (for pinch validation)
  private ownerSceneObject!: SceneObject
  private handNearbySource: ProximitySource | null = null
  private nearbyInteractables: Set<Interactable> = new Set()
  private nearbyInteractionPlanes: Set<InteractionPlane> = new Set()
  private readonly nearbyInteractionPlaneList: InteractionPlane[] = []
  private nearbyInteractionPlaneListDirty = true

  // Collider-granular bookkeeping behind nearbyInteractables: live probe-membership id → owner,
  // and per-owner live-collider counts. See onProximityEnterBatch/onProximityExitBatch.
  private nearbyOverlapOwners: Map<number, Interactable> = new Map()
  private nearbyColliderCounts: Map<Interactable, number> = new Map()
  private nearbyPlaneOverlapOwners: Map<number, InteractionPlane> = new Map()
  private nearbyPlaneColliderCounts: Map<InteractionPlane, number> = new Map()
  private pendingProximityOwnership: Map<number, PendingProximityOwnership> = new Map()

  // Unified state
  private _currentTrigger: InteractorTriggerType = InteractorTriggerType.None
  private recentlyEndedInteractable: Interactable | null = null
  private previousActiveGestureType: InteractorTriggerType = InteractorTriggerType.None // Track what gesture just ended

  // Debug
  private _drawDebug: boolean
  private log: NativeLogger

  // Reusable Set for currentInteractableSet (avoids allocation each call)
  private _currentInteractableSetCache = new Set<Interactable>()
  private _interactableSetDirty = true

  // Reusable buffer for collect-then-delete pattern on invalidPokeInteractables
  private _invalidPokeRemovalBuffer: Interactable[] = []

  // TrackedHand outlives this provider, so release its subscriptions when the owning interactor dies.
  private readonly handEventUnsubscribers: (() => void)[] = []
  private readonly nearbySourceUnsubscribers: (() => void)[] = []

  // Scratch vectors for poke start/end point and midpoint calculations — avoid per-frame allocations
  private readonly _scratchPokeA = new vec3(0, 0, 0)
  private readonly _scratchPokeStart = new vec3(0, 0, 0)
  private readonly _scratchPokeEnd = new vec3(0, 0, 0)
  private readonly _scratchMidpoint = new vec3(0, 0, 0)
  private readonly _scratchVelocity = new vec3(0, 0, 0)

  // Per-frame cached versions of poke start/end point.
  // _scratchPokeStart and _scratchPokeEnd are dedicated (not shared with other methods),
  // so the cached reference remains valid for the entire frame.
  private cachedGetPokeStartPoint: () => vec3
  private cachedGetPokeEndPoint: () => vec3
  private readonly frameCache = FrameCache.getInstance()
  private readonly frameCacheKeys: string[] = []
  private readonly query: InteractionQuery
  private readonly createProximitySource: ProximitySourceFactory

  constructor(
    private interactor: BaseInteractor,
    private config: PhysicalInteractionProviderConfig,
    query?: InteractionQuery,
    createProximitySource?: ProximitySourceFactory
  ) {
    super()
    if ((query === undefined) !== (createProximitySource === undefined)) {
      throw new Error(
        "PhysicalInteractionProvider requires both an interaction query and a proximity source factory, or neither."
      )
    }
    if (query !== undefined && createProximitySource !== undefined) {
      this.query = query
      this.createProximitySource = createProximitySource
    } else {
      const profile = interactionRuntime().getRuntimeProfile()
      this.query = query ?? createInteractionQuery(profile)
      this.createProximitySource = createProximitySource ?? createProximitySourceFactory(profile)
    }
    this.log = new NativeLogger(`PhysicalInteractionProvider${this.config.handType}`)
    this._drawDebug = this.config.drawDebug
    this.query.setDebug(this._drawDebug)

    const cachePrefix = this.frameCache.createUniqueKey(`PIP_${this.config.handType}`)
    const startKey = `${cachePrefix}_pokeStartPoint`
    const endKey = `${cachePrefix}_pokeEndPoint`
    this.frameCacheKeys.push(startKey, endKey)
    this.cachedGetPokeStartPoint = this.frameCache.wrapMethod(startKey, this, this.getPokeStartPoint)
    this.cachedGetPokeEndPoint = this.frameCache.wrapMethod(endKey, this, this.getPokeEndPoint)

    this.setupHandNearbyColliders()
  }

  /**
   * Current trigger type (Poke, Pinch, or None)
   * Exposed to HandInteractor for event dispatching
   */
  get currentTrigger(): InteractorTriggerType {
    return this._currentTrigger
  }

  /**
   * InteractionPlanes whose legacy proximity colliders currently contain the hand anchor.
   * The returned provider-owned list is reused; callers must not mutate or retain its contents.
   */
  get currentInteractionPlanes(): readonly InteractionPlane[] {
    if (this.nearbyInteractionPlaneListDirty) {
      this.nearbyInteractionPlaneList.length = 0
      for (const plane of this.nearbyInteractionPlanes) {
        this.nearbyInteractionPlaneList.push(plane)
      }
      this.nearbyInteractionPlaneListDirty = false
    }
    return this.nearbyInteractionPlaneList
  }

  /**
   * Returns the start point for physical interactions.
   *
   * Design: Always uses poke-centric position (spherecast start) for BOTH poke and pinch modes.
   * This ensures zero discontinuity during Poke→Pinch transitions - the position source never changes.
   *
   * For Direct manipulation, this means the anchor point is near the index finger rather than
   * the pinch midpoint, but manipulation still works correctly since offsets are calculated
   * relative to this consistent position.
   *
   * @inheritdoc
   */
  get startPoint(): vec3 {
    return this.cachedGetPokeStartPoint().clone()
  }

  /** @inheritdoc */
  get endPoint(): vec3 {
    return this.cachedGetPokeEndPoint().clone()
  }

  /**
   * Current world-space position of the tracked index fingertip, or null if the
   * hand-tracking landmark isn't available. Distinct from `endPoint` (which is the
   * spherecast envelope's end, ~0.81 cm behind the tip in the tip-back direction)
   * and from `startPoint` (the swept-volume anchor near the upper joint). Use the
   * fingertip when you need the actual physical fingertip location — e.g., for
   * perpendicular projection onto an Interactable's plane that should be invariant
   * to finger rotation.
   */
  get indexTipPosition(): vec3 | null {
    if (this.hand === undefined || this.hand === null || this.hand.indexTip === null) {
      return null
    }
    return this.hand.indexTip.position
  }

  /**
   * Current world-space position of the tracked index MCP (knuckle) joint — the
   * landmark at the base of the index finger where it meets the palm. Distinct
   * from `indexTipPosition` (the fingertip) and `startPoint` (the
   * `getPokeStartPoint`-derived cast anchor that depends on the active interaction
   * mode). Use the knuckle as a STABLE finger-base reference when a consumer
   * needs a knuckle→tip line that's invariant to wrist-rotation noise — e.g.
   * to test whether a finger is still poking through a plane geometrically.
   *
   * Note: returns a stale (last-tracked) position if hand-tracking has just
   * dropped, mirroring the behavior of `indexTipPosition`. Consumers that need
   * to detect hand-loss should additionally check higher-level availability
   * signals.
   */
  get indexKnucklePosition(): vec3 | null {
    if (this.hand === undefined || this.hand === null || this.hand.indexKnuckle === null) {
      return null
    }
    return this.hand.indexKnuckle.position
  }

  set drawDebug(debug: boolean) {
    this._drawDebug = debug
    this.query.setDebug(debug)
    this.handNearbySource?.setDebug(debug)
  }

  get drawDebug(): boolean {
    return this._drawDebug
  }

  /**
   * Whether the current poke gesture is valid for interaction.
   * Returns false if the finger has pushed through the interactable or hand tracking is unavailable.
   */
  get pokeIsValid(): boolean {
    return !this._hasPushedThrough && this.isAvailable()
  }

  /**
   * Whether the finger has pushed through the interactable beyond the threshold.
   * When true, the poke is considered invalid to prevent accidental triggers.
   */
  get hasPushedThrough(): boolean {
    return this._hasPushedThrough
  }

  /**
   * Current poke depth in centimeters.
   * Distance from the hit surface to the fingertip (increases as finger pushes deeper).
   */
  get pokeDepth(): number {
    return this._pokeDepth
  }

  /**
   * Normalized poke depth (0-1).
   * 0 = at surface, 1 = at or beyond max depth threshold (POKE_STRENGTH_DISTANCE_THRESHOLD_CM).
   */
  get normalizedPokeDepth(): number {
    const maxDepth = POKE_STRENGTH_DISTANCE_THRESHOLD_CM
    return Math.min(Math.max(this._pokeDepth / maxDepth, 0), 1)
  }

  /**
   * Direction of the index finger (forward vector).
   * Used for interaction raycasting and visual feedback.
   */
  get direction(): vec3 | null {
    return this.hand.indexTip.forward ?? null
  }

  /**
   * Current interaction strength (0-1).
   *
   * Returns different values based on interaction state:
   * - **Poke**: Normalized poke depth (0 at surface, 1 at max depth)
   * - **Pinch**: Pinch strength from hand tracking
   * - **Direct hover**: Pinch strength for visual feedback (e.g., cursor squish)
   * - **No interaction**: null
   */
  get interactionStrength(): number | null {
    if (this._currentTrigger === InteractorTriggerType.Poke) {
      return this.calculatePokeInteractionStrength()
    } else if (this._currentTrigger === InteractorTriggerType.Pinch) {
      return this.hand?.getPinchStrength() ?? null
    }

    // During Direct hover (trigger=None but hovering an interactable that supports Direct),
    // return pinch strength for visual feedback (e.g., cursor squish).
    // This happens after Poke→Pinch→Release when finger is still touching.
    const currentInteractable = this._currentInteractableHitInfo?.interactable
    if (currentInteractable !== null && currentInteractable !== undefined) {
      const supportsDirect = (currentInteractable.targetingMode & TargetingMode.Direct) !== 0

      if (supportsDirect) {
        return this.hand?.getPinchStrength() ?? null
      }
    }

    return null
  }

  /**
   * Calculate poke interaction strength based on fingertip distance from initial contact.
   * Uses fingertip position (endPoint) instead of spherecast hit position to ensure smooth
   * strength changes when pushing in AND pulling back.
   *
   * Why fingertip instead of hit position:
   * - Spherecast hit position tracks where the ray ENTERS the collider
   * - When finger pushes deep, the ray may enter from a different surface
   * - This causes hit position to jump discontinuously
   * - Fingertip position moves smoothly and predictably
   */
  private calculatePokeInteractionStrength(): number {
    const currentInteractable = this._currentInteractableHitInfo?.interactable
    if (!currentInteractable || this.initialFingerTipPosition === null) {
      return 0
    }

    // Use current fingertip position - this moves smoothly as you poke
    const currentFingerTipPosition = this.cachedGetPokeEndPoint()
    const distance = currentFingerTipPosition.distance(this.initialFingerTipPosition)

    // Normalize by the threshold constant
    const maxDistance = POKE_STRENGTH_DISTANCE_THRESHOLD_CM

    return Math.min(Math.max(distance / maxDistance, 0), 1)
  }

  /**
   * Reset all internal state
   */
  reset(): void {
    this.castState.generation++
    this.indexFingerTouchedInteractables.clear()
    this.raycastHitMap.clear()
    this.nearbyInteractables.clear()
    this.nearbyOverlapOwners.clear()
    this.nearbyColliderCounts.clear()
    this.nearbyInteractionPlanes.clear()
    this.nearbyInteractionPlaneListDirty = true
    this.nearbyPlaneOverlapOwners.clear()
    this.nearbyPlaneColliderCounts.clear()
    this.pendingProximityOwnership.clear()
    // Drop the proximity source so it stops reporting while state is void. When update() next
    // runs with a live hand, the new source cold-starts with everything already inside.
    this.destroyHandNearbySource()
    this._currentInteractableHitInfo = null
    this._currentTrigger = InteractorTriggerType.None
    this.previousActiveGestureType = InteractorTriggerType.None
    this._interactableSetDirty = true
    this.recentlyEndedInteractable = null
    this._pinchHitMidpointOffset = null
    this.clearPokeValidation()
    this.invalidPokeInteractables.clear()
  }

  /**
   * Destroy the provider and clean up resources
   */
  destroy(): void {
    if (this.destroyed) {
      return
    }
    this.destroyed = true
    this.query.destroy()
    for (let i = 0; i < this.handEventUnsubscribers.length; i++) {
      this.handEventUnsubscribers[i]()
    }
    this.handEventUnsubscribers.length = 0
    this.destroyHandNearbySource()
    if (this.ownerSceneObject) {
      this.ownerSceneObject.destroy()
    }
    for (let i = 0; i < this.frameCacheKeys.length; i++) {
      this.frameCache.remove(this.frameCacheKeys[i])
    }
    this.frameCacheKeys.length = 0
  }

  /**
   * Check if the provider is available for interaction
   */
  private isAvailable(): boolean {
    return this.hand.indexTip !== null && this.hand.enabled && (this.hand.isTracked() || this.hand.isPinching())
  }

  /**
   * @inheritdoc
   */
  override update(): void {
    if (this.destroyed) {
      return
    }
    this._interactableSetDirty = true

    if (!this.isAvailable()) {
      this.reset()
      if (this.ownerSceneObject) {
        this.ownerSceneObject.enabled = false
      }
      return
    }

    // Position the hand-nearby anchor and ensure its proximity source is live.
    if (this.ownerSceneObject) {
      this.ownerSceneObject.getTransform().setWorldPosition(this.getHandNearbyPosition())
      this.ownerSceneObject.enabled = true
      this.ensureHandNearbySource()
    }
    this.resolvePendingProximityOwnership()

    // Queue the precise fingertip cast. Hand-nearby membership arrives through proximity batches.
    this.updateIndexFingerDetection()

    // Unified decision making
    this.updateInteractionState()

    // State tracking cleanup
    this.clearRecentlyEndedStateIfNeeded()
  }

  // ============================================================================
  // Detection System 1: Index Finger (Precise) - Spherecast
  // ============================================================================

  /**
   * Update index finger detection using spherecast
   * Tracks ALL touched Interactables (regardless of targeting mode)
   */
  private updateIndexFingerDetection(): void {
    const startPoint = this.cachedGetPokeStartPoint()
    const endPoint = this.cachedGetPokeEndPoint()

    // Bistability: Use larger radius when actively interacting to maintain contact through hand tracking noise.
    // Includes Pinch because a direct pinch can evolve from a poke and must maintain the same contact zone.
    const radius =
      this._currentTrigger !== InteractorTriggerType.None ? FINGERTIP_MAINTAIN_RADIUS : FINGERTIP_SPHERECAST_RADIUS

    this.castState.pendingGeneration = this.castState.generation
    this.query.sphereCastAll(radius, startPoint, endPoint, this.onSphereCast)
  }

  private readonly onSphereCast = (hits: InteractionCastHitData[]): void => {
    if (this.destroyed || this.castState.pendingGeneration !== this.castState.generation) {
      return
    }
    this.indexFingerTouchedInteractables.clear()
    this.raycastHitMap.clear()

    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i]
      if (!hasLiveCollider(hit)) {
        continue
      }
      const interactable = this.interactionManager.getInteractableByCollider(hit.collider)
      if (interactable) {
        this.indexFingerTouchedInteractables.add(interactable)
        const currentHit = this.raycastHitMap.get(interactable)
        if (currentHit === undefined || hit.distance < currentHit.distance) {
          this.raycastHitMap.set(interactable, hit)
        }
      }
    }

    if (this.invalidPokeInteractables.size > 0) {
      this._invalidPokeRemovalBuffer.length = 0
      for (const invalidInteractable of this.invalidPokeInteractables) {
        if (!this.indexFingerTouchedInteractables.has(invalidInteractable)) {
          this._invalidPokeRemovalBuffer.push(invalidInteractable)
        }
      }
      for (let i = 0; i < this._invalidPokeRemovalBuffer.length; i++) {
        this.invalidPokeInteractables.delete(this._invalidPokeRemovalBuffer[i])
      }
    }
    this.updatePokeValidation(hits)
  }

  /**
   * Get interactable from a raycast hit
   */
  private getInteractableFromHit(hit: InteractionCastHitData): Interactable | null {
    if (!hasLiveCollider(hit)) {
      return null
    }

    // Use InteractionManager's collider-to-Interactable mapping which handles
    // cases where the collider is on a child SceneObject (e.g., UIKit Element)
    return this.interactionManager.getInteractableByCollider(hit.collider)
  }

  /**
   * Update poke validation state (push-through, depth, etc.)
   */
  private updatePokeValidation(hits: InteractionCastHitData[]): void {
    if (hits.length === 0) {
      this.clearPokeValidation()
      return
    }

    // Find the geometrically nearest hit that has an Interactable supporting Poke. Cast result
    // ordering is not part of poke validation: depth is measured against the surface actually
    // being poked, so scan for the minimum distance explicitly.
    let closestHit: InteractionCastHitData | null = null
    let interactable: Interactable | null = null

    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i]
      if (closestHit !== null && hit.distance >= closestHit.distance) {
        continue
      }
      const candidate = this.getInteractableFromHit(hit)
      if (candidate !== null && (candidate.targetingMode & TargetingMode.Poke) !== 0) {
        closestHit = hit
        interactable = candidate
      }
    }

    if (closestHit === null || interactable === null) {
      this.clearPokeValidation()
      return
    }

    // Update active poke interactable
    if (this.activePokeInteractable !== interactable) {
      this.activePokeInteractable = interactable
      this.initialPokePosition = closestHit.position
      this.initialFingerTipPosition = this.endPoint
    }

    // Calculate poke depth: distance from hit surface to finger tip (endPoint)
    // This increases as the finger pushes deeper past the surface
    this._pokeDepth = closestHit.position.distance(this.cachedGetPokeEndPoint())

    // Check for push-through with hysteresis to prevent flickering
    // Use a lower threshold for recovery (when coming back out)
    const PUSH_THROUGH_RECOVERY_CM = PUSH_THROUGH_THRESHOLD_CM * 0.5
    if (this._pokeDepth > PUSH_THROUGH_THRESHOLD_CM) {
      this._hasPushedThrough = true
    } else if (this._hasPushedThrough && this._pokeDepth < PUSH_THROUGH_RECOVERY_CM) {
      // Reset when finger has come back significantly above the threshold
      this._hasPushedThrough = false
    }

    // Update tip to knuckle distance
    const indexTipPos = this.hand.indexTip.position
    const indexKnucklePos = this.hand.indexKnuckle.position
    this._tipToKnuckleDistance = indexTipPos.distance(indexKnucklePos)
  }

  private clearPokeValidation(): void {
    this._pokeDepth = 0
    this._tipToKnuckleDistance = 0
    this._hasPushedThrough = false
    this.initialPokePosition = null
    this.initialFingerTipPosition = null
    this.activePokeInteractable = null
  }

  /**
   * Get the start point for poke spherecast.
   *
   * @returns a scratch vector — do not store the reference. Use immediately or clone.
   */
  private getPokeStartPoint(): vec3 {
    // Poke geometry is visual-independent: always use the calibrated fingertip offsets from
    // FingertipConstants, regardless of the hand-visual mesh mode or material.
    const upOffset = FINGERTIP_UP_OFFSET

    // Extend the collider length when actively interacting (Poke or Pinch that evolved from Poke).
    // Using _currentInteractableHitInfo caused oscillation: hover sets it, which changes
    // the spherecast position, which loses the target, which clears it, repeat.
    const isActivelyInteracting = this._currentTrigger !== InteractorTriggerType.None
    const indexUpperJointPos = this.hand.indexUpperJoint.position
    const indexTipUp = this.hand.indexTip.up

    if (isActivelyInteracting) {
      // Extend, but avoid changing the original raycast angle
      const indexTipPos = this.hand.indexTip.position
      const indexKnucklePos = this.hand.indexKnuckle.position
      const tipToKnuckleDistance = indexTipPos.distance(indexKnucklePos)

      // tipToUpperJointDir = normalize(indexUpperJointPos - indexTipPos)
      this._scratchPokeA.copyFrom(indexUpperJointPos)
      this._scratchPokeA.subInPlace(indexTipPos)
      this._scratchPokeA.normalizeInPlace()

      // result = indexTipPos + indexTipUp * upOffset + tipToUpperJointDir * tipToKnuckleDistance
      this._scratchPokeStart.copyFrom(indexTipUp)
      this._scratchPokeStart.uniformScaleInPlace(upOffset)
      this._scratchPokeStart.addInPlace(indexTipPos)
      this._scratchPokeA.uniformScaleInPlace(tipToKnuckleDistance)
      this._scratchPokeStart.addInPlace(this._scratchPokeA)
      return this._scratchPokeStart
    } else {
      // result = indexUpperJointPos + indexTipUp * upOffset
      this._scratchPokeStart.copyFrom(indexTipUp)
      this._scratchPokeStart.uniformScaleInPlace(upOffset)
      this._scratchPokeStart.addInPlace(indexUpperJointPos)
      return this._scratchPokeStart
    }
  }

  /**
   * Get the end point for poke spherecast.
   *
   * @returns a scratch vector — do not store the reference. Use immediately or clone.
   */
  private getPokeEndPoint(): vec3 {
    // Visual-independent poke geometry — see getPokeStartPoint.
    const upOffset = FINGERTIP_UP_OFFSET
    const forwardOffset = FINGERTIP_FORWARD_OFFSET

    const indexTipPos = this.hand.indexTip.position
    const indexTipUp = this.hand.indexTip.up

    // Evaluate startPoint before mutating _scratchPokeA — cachedGetPokeStartPoint()
    // may trigger getPokeStartPoint() which also uses _scratchPokeA internally.
    const startPoint = this.cachedGetPokeStartPoint()

    // indexTipBack = normalize(indexTipPos - startPoint)
    this._scratchPokeA.copyFrom(indexTipPos)
    this._scratchPokeA.subInPlace(startPoint)
    this._scratchPokeA.normalizeInPlace()

    // result = indexTipPos + indexTipUp * upOffset - indexTipBack * (radius - forwardOffset)
    this._scratchPokeEnd.copyFrom(indexTipUp)
    this._scratchPokeEnd.uniformScaleInPlace(upOffset)
    this._scratchPokeEnd.addInPlace(indexTipPos)
    this._scratchPokeA.uniformScaleInPlace(FINGERTIP_SPHERECAST_RADIUS - forwardOffset)
    this._scratchPokeEnd.subInPlace(this._scratchPokeA)
    return this._scratchPokeEnd
  }

  /**
   * Get the index finger velocity from hand tracking data
   * Used for poke directionality checks
   */
  private getIndexFingerVelocity(): vec3 {
    const objectSpecificData = this.hand.objectTracking3D.objectSpecificData
    if (objectSpecificData) {
      return (objectSpecificData as any)["index-3"]
    }
    return vec3.zero()
  }

  /**
   * Check if poke direction is valid for the given Interactable
   *
   * @param interactable - The interactable to check
   * @returns true if direction is valid, false otherwise
   */
  private isValidPokeDirection(interactable: Interactable): boolean {
    const velocity = this.getIndexFingerVelocity()

    // First check: If directionality is disabled, accept all directions
    if (!interactable.enablePokeDirectionality) {
      return true
    }

    // Second check: Test against acceptable directions
    const transform = interactable.getTransform()
    this._scratchVelocity.copyFrom(velocity)
    this._scratchVelocity.normalizeInPlace()
    const normalizedVelocity = this._scratchVelocity

    // Check X directions
    if (
      ((interactable.acceptableXDirections & PokeXDirection.Left) !== 0 &&
        transform.left.dot(normalizedVelocity) <= -POKE_DIRECTION_THRESHOLD) ||
      ((interactable.acceptableXDirections & PokeXDirection.Right) !== 0 &&
        transform.right.dot(normalizedVelocity) <= -POKE_DIRECTION_THRESHOLD)
    ) {
      return true
    }

    // Check Y directions
    if (
      ((interactable.acceptableYDirections & PokeYDirection.Up) !== 0 &&
        transform.up.dot(normalizedVelocity) <= -POKE_DIRECTION_THRESHOLD) ||
      ((interactable.acceptableYDirections & PokeYDirection.Down) !== 0 &&
        transform.down.dot(normalizedVelocity) <= -POKE_DIRECTION_THRESHOLD)
    ) {
      return true
    }

    // Check Z directions
    if (
      ((interactable.acceptableZDirections & PokeZDirection.Forward) !== 0 &&
        transform.forward.dot(normalizedVelocity) <= -POKE_DIRECTION_THRESHOLD) ||
      ((interactable.acceptableZDirections & PokeZDirection.Back) !== 0 &&
        transform.back.dot(normalizedVelocity) <= -POKE_DIRECTION_THRESHOLD)
    ) {
      return true
    }

    // No valid direction found
    return false
  }

  // ============================================================================
  // Detection System 2: Hand Nearby (For Pinch Validation) - Proximity Source
  // ============================================================================

  /**
   * Creates the hand-nearby anchor SceneObject. Its proximity source is created lazily while the
   * hand is live and follows this anchor. Separate enter and exit radii provide hysteresis for the
   * nearby-Interactable cache used by pinch validation.
   */
  private setupHandNearbyColliders(): void {
    const handName = this.config.handType === "left" ? "Left" : "Right"
    this.ownerSceneObject = global.scene.createSceneObject(`${handName}PhysicalInteractionProvider`)
    this.ownerSceneObject.setParent(this.interactor.sceneObject)

    // Start disabled - enabled in update() when hand is available
    this.ownerSceneObject.enabled = false
    this.handEventUnsubscribers.push(
      this.hand.onHandFound.add(() => {
        this.ownerSceneObject.enabled = true
      }),
      this.hand.onHandLost.add(() => {
        this.ownerSceneObject.enabled = false
        this.destroyHandNearbySource()
      })
    )
  }

  private ensureHandNearbySource(): void {
    if (this.handNearbySource !== null) {
      return
    }
    const source = this.createProximitySource(
      this.ownerSceneObject,
      this.config.colliderEnterRadius,
      this.config.colliderExitRadius,
      false
    )
    source.setDebug(this._drawDebug)
    this.nearbySourceUnsubscribers.push(
      source.onEnter.add(this.onProximityEnterBatch),
      source.onExit.add(this.onProximityExitBatch)
    )
    this.handNearbySource = source
  }

  private destroyHandNearbySource(): void {
    for (let i = 0; i < this.nearbySourceUnsubscribers.length; i++) {
      this.nearbySourceUnsubscribers[i]()
    }
    this.nearbySourceUnsubscribers.length = 0
    if (this.handNearbySource !== null) {
      this.handNearbySource.destroy()
      this.handNearbySource = null
    }
  }

  // Probe membership is COLLIDER-granular (one Overlap.id per collider membership), while
  // `nearbyInteractables` is Interactable-granular: an Interactable owning several colliders
  // must stay nearby until its LAST live membership exits. Owners are recorded by membership id
  // at enter time so exits resolve even when the collider is already destroyed.
  private onProximityEnterBatch = (overlaps: readonly ProximityOverlap[]): void => {
    for (let i = 0; i < overlaps.length; i++) {
      const overlap = overlaps[i]
      const collider = overlap.collider
      if (collider === null || isNull(collider)) {
        continue
      }
      let needsPlane = false
      if (!this.nearbyPlaneOverlapOwners.has(overlap.id)) {
        const plane = this.interactionManager.getInteractionPlaneByCollider(collider)
        if (plane === null) {
          needsPlane = true
        } else {
          this.addPlaneMembership(overlap.id, plane)
        }
      }
      let needsInteractable = false
      if (!this.nearbyOverlapOwners.has(overlap.id)) {
        const interactable = this.getInteractableFromCollider(collider)
        if (interactable === null) {
          needsInteractable = true
        } else {
          this.addInteractableMembership(overlap.id, interactable)
        }
      }
      if (needsPlane || needsInteractable) {
        this.pendingProximityOwnership.set(overlap.id, {collider, needsInteractable, needsPlane})
      } else {
        this.pendingProximityOwnership.delete(overlap.id)
      }
    }
  }

  private onProximityExitBatch = (overlaps: readonly ProximityOverlap[]): void => {
    for (let i = 0; i < overlaps.length; i++) {
      const overlap = overlaps[i]
      this.pendingProximityOwnership.delete(overlap.id)
      const plane = this.nearbyPlaneOverlapOwners.get(overlap.id)
      if (plane !== undefined) {
        this.nearbyPlaneOverlapOwners.delete(overlap.id)
        const liveColliders = this.nearbyPlaneColliderCounts.get(plane) ?? 0
        if (liveColliders <= 1) {
          this.nearbyPlaneColliderCounts.delete(plane)
          this.nearbyInteractionPlanes.delete(plane)
          this.nearbyInteractionPlaneListDirty = true
        } else {
          this.nearbyPlaneColliderCounts.set(plane, liveColliders - 1)
        }
      }
      const owner = this.nearbyOverlapOwners.get(overlap.id)
      if (owner !== undefined) {
        this.nearbyOverlapOwners.delete(overlap.id)
        const liveColliders = this.nearbyColliderCounts.get(owner) ?? 0
        if (liveColliders <= 1) {
          this.nearbyColliderCounts.delete(owner)
          this.nearbyInteractables.delete(owner)
        } else {
          this.nearbyColliderCounts.set(owner, liveColliders - 1)
        }
      }
    }
  }

  /**
   * An overlap can arrive immediately before its owner is registered. Retry each missing owner
   * type on the next update, then discard the pending record instead of polling for the lifetime
   * of the overlap.
   */
  private resolvePendingProximityOwnership(): void {
    if (this.pendingProximityOwnership.size === 0) {
      return
    }
    for (const [id, pending] of this.pendingProximityOwnership) {
      this.pendingProximityOwnership.delete(id)
      const collider = pending.collider
      if (!collider || isNull(collider) || collider.getSceneObject() === null) {
        continue
      }
      if (pending.needsPlane && !this.nearbyPlaneOverlapOwners.has(id)) {
        const plane = this.interactionManager.getInteractionPlaneByCollider(collider)
        if (plane !== null) {
          this.addPlaneMembership(id, plane)
        }
      }
      if (pending.needsInteractable && !this.nearbyOverlapOwners.has(id)) {
        const interactable = this.getInteractableFromCollider(collider)
        if (interactable !== null) {
          this.addInteractableMembership(id, interactable)
        }
      }
    }
  }

  private addPlaneMembership(id: number, plane: InteractionPlane): void {
    this.nearbyPlaneOverlapOwners.set(id, plane)
    const liveColliders = this.nearbyPlaneColliderCounts.get(plane) ?? 0
    this.nearbyPlaneColliderCounts.set(plane, liveColliders + 1)
    if (liveColliders === 0) {
      this.nearbyInteractionPlanes.add(plane)
      this.nearbyInteractionPlaneListDirty = true
    }
  }

  private addInteractableMembership(id: number, interactable: Interactable): void {
    this.nearbyOverlapOwners.set(id, interactable)
    const liveColliders = this.nearbyColliderCounts.get(interactable) ?? 0
    this.nearbyColliderCounts.set(interactable, liveColliders + 1)
    if (liveColliders === 0) {
      this.nearbyInteractables.add(interactable)
    }
    this.log.d(`Proximity ENTER: ${interactable.sceneObject.name}`)
  }

  /** Suppresses a plane while retaining live overlap ids for a possible re-registration. */
  clearInteractionPlane(plane: InteractionPlane): void {
    if (this.nearbyInteractionPlanes.delete(plane)) {
      this.nearbyInteractionPlaneListDirty = true
    }
    this.nearbyPlaneColliderCounts.delete(plane)
  }

  /** Restores retained memberships when a disabled plane is registered again. */
  restoreInteractionPlane(plane: InteractionPlane): void {
    if (this.nearbyPlaneColliderCounts.has(plane)) {
      return
    }
    let liveColliders = 0
    for (const owner of this.nearbyPlaneOverlapOwners.values()) {
      if (owner === plane) {
        liveColliders++
      }
    }
    if (liveColliders > 0) {
      this.nearbyPlaneColliderCounts.set(plane, liveColliders)
      this.nearbyInteractionPlanes.add(plane)
      this.nearbyInteractionPlaneListDirty = true
    }
  }

  /** Permanently releases retained memberships for a plane that cannot be re-enabled. */
  forgetInteractionPlane(plane: InteractionPlane): void {
    this.clearInteractionPlane(plane)
    for (const [id, owner] of this.nearbyPlaneOverlapOwners) {
      if (owner === plane) {
        this.nearbyPlaneOverlapOwners.delete(id)
      }
    }
  }

  /**
   * Get interactable from a collider
   */
  private getInteractableFromCollider(collider: ColliderComponent): Interactable | null {
    if (!collider || !collider.getSceneObject()) {
      return null
    }

    // Use InteractionManager's collider-to-Interactable mapping which handles
    // cases where the collider is on a child SceneObject (e.g., UIKit Element)
    return this.interactionManager.getInteractableByCollider(collider)
  }

  /**
   * Create an InteractableHitInfo object for a given Interactable with actual raycast data
   * Used when we have real raycast data from spherecast
   */
  private createInteractableHitInfoFromRaycast(
    interactable: Interactable,
    hit: InteractableHitData,
    targetMode: TargetingMode
  ): InteractableHitInfo {
    const interactableTransform = interactable.sceneObject.getTransform()

    return {
      interactable: interactable,
      localHitPosition: interactableTransform.getInvertedWorldTransform().multiplyPoint(hit.position),
      hit: hit, // Use actual raycast hit!
      targetMode: targetMode
    }
  }

  /**
   * Creates a Direct hit at the index/thumb midpoint while preserving the exact collider from
   * the nearest precise fingertip spherecast.
   */
  private createSyntheticDirectHitInfo(interactable: Interactable): InteractableHitInfo | null {
    const contactHit = this.raycastHitMap.get(interactable)
    if (contactHit === undefined || !isLiveCollider(contactHit.collider)) {
      return null
    }

    // Clone the scratch vector — getHandNearbyPosition returns _scratchMidpoint which will
    // be overwritten on the next call. The hit info is stored in _currentInteractableHitInfo
    // and exposed via a public getter, so callers must get a stable snapshot.
    const position = this.getHandNearbyPosition().clone()
    const interactableTransform = interactable.sceneObject.getTransform()

    const syntheticHit: InteractableHitData = {
      collider: contactHit.collider,
      distance: position.distance(interactableTransform.getWorldPosition()),
      normal: vec3.zero(),
      position: position,
      t: 0,
      triangle: null
    }

    return {
      interactable: interactable,
      localHitPosition: interactableTransform.getInvertedWorldTransform().multiplyPoint(position),
      hit: syntheticHit,
      targetMode: TargetingMode.Direct
    }
  }

  /**
   * Updates the synthetic Direct hit to a new world position. Replaces (not mutates)
   * hit.position so previously read targetHitPosition references remain stable
   * snapshots. The synthetic hit literal owns its fields — only engine-produced hits
   * are genuinely readonly, hence the narrow casts (kept in exactly one place here).
   *
   * @param newPosition - must be a caller-owned vec3 (not a scratch); stored directly.
   * @param updateLocalHit - also refresh localHitPosition (hover). Pinch passes false:
   * the grab-time local point stays latched for trigger-time consumers.
   */
  private refreshSyntheticDirectHit(
    hitInfo: InteractableHitInfo,
    interactable: Interactable,
    newPosition: vec3,
    updateLocalHit: boolean
  ): void {
    const interactableTransform = interactable.sceneObject.getTransform()
    ;(hitInfo.hit as {position: vec3}).position = newPosition
    ;(hitInfo.hit as {distance: number}).distance = newPosition.distance(interactableTransform.getWorldPosition())
    if (updateLocalHit) {
      hitInfo.localHitPosition = interactableTransform.getInvertedWorldTransform().multiplyPoint(newPosition)
    }
  }

  /**
   * Get the hand nearby position (midpoint between index and thumb).
   * This is used for positioning the pinch validation colliders.
   *
   * @returns a scratch vector — do not store the reference. Use immediately or clone.
   */
  private getHandNearbyPosition(): vec3 {
    this._scratchMidpoint.copyFrom(this.hand.indexTip.position)
    this._scratchMidpoint.addInPlace(this.hand.thumbTip.position)
    this._scratchMidpoint.uniformScaleInPlace(0.5)
    return this._scratchMidpoint
  }

  // ============================================================================
  // Unified State Machine
  // ============================================================================

  /**
   * Update interaction state using combined detection data
   * This is the core state machine that decides what to do each frame
   */
  private updateInteractionState(): void {
    const isPinching = this.hand.isPinching()

    // Store the gesture type before changing
    // This allows currentInteractableSet to distinguish between poke and pinch endings
    this.previousActiveGestureType = this._currentTrigger

    // CASE 0: Maintaining hover after interaction ended
    if (this._currentTrigger === InteractorTriggerType.None && this._currentInteractableHitInfo !== null) {
      this.maintainHoverAfterInteractionEnd(isPinching)
      return
    }

    // CASE 1: No active interaction - looking for new target
    if (this._currentTrigger === InteractorTriggerType.None) {
      this.checkForNewInteraction(isPinching)
      return
    }

    // CASE 2: Active poke interaction
    if (this._currentTrigger === InteractorTriggerType.Poke) {
      this.validatePokeInteraction(isPinching)
      return
    }

    // CASE 3: Active pinch interaction
    if (this._currentTrigger === InteractorTriggerType.Pinch) {
      this.validatePinchInteraction(isPinching)
      return
    }
  }

  /**
   * CASE 0: Maintain hover after interaction ends
   * Prevents HoverExit → HoverEnter flicker when unpinching while index still touching
   */
  private maintainHoverAfterInteractionEnd(isPinching: boolean): void {
    const hoveredInteractable = this._currentInteractableHitInfo?.interactable
    if (!hoveredInteractable) {
      return
    }

    // Check if dual validation still passes
    const indexStillTouching = this.indexFingerTouchedInteractables.has(hoveredInteractable)
    const stillNearby = this.nearbyInteractables.has(hoveredInteractable)

    const supportsDirect = (hoveredInteractable.targetingMode & TargetingMode.Direct) !== 0

    // If poke-only, clear hover if index is not touching.
    // If supports direct, clear hover if not nearby or index is not touching.

    const shouldClearHover = supportsDirect ? !stillNearby || !indexStillTouching : !indexStillTouching
    if (shouldClearHover) {
      this._currentInteractableHitInfo = null
      this.previousActiveGestureType = InteractorTriggerType.None // Reset
      return
    }

    // At least one validation check passes - maintain hover
    // Check if user wants to start a new interaction
    if (isPinching && stillNearby && indexStillTouching) {
      // User pinched while hovering - start new pinch interaction
      const supportsDirect = (hoveredInteractable.targetingMode & TargetingMode.Direct) !== 0

      if (supportsDirect && hoveredInteractable !== this.recentlyEndedInteractable) {
        // Start new pinch interaction (clears recently ended state)
        // Note: This is NOT a target update (same target, just gesture evolution),
        // so shouldPreventTargetUpdate() check is not needed here.
        this._currentTrigger = InteractorTriggerType.Pinch
        this.recentlyEndedInteractable = null
        this.log.d(`CASE 0: Starting new pinch from hover`)
        return
      }
    }

    // Swap to a touched Poke-capable candidate if the current hover is Direct-only
    // and the user isn't pinching. Background: when the finger crosses a layered
    // Direct-only collider (e.g. a PinchButton overlay) one frame before reaching
    // the Poke-capable surface behind it (e.g. a ScrollWindow plane), CASE 1's
    // priority-only selection picks the Direct-only candidate first and lands us
    // here, where currentInteractableHitInfo would otherwise stick — starving the
    // poke even after the Poke-capable joins indexFingerTouchedInteractables on
    // the next frame.
    //
    // Guarded by !isPinching so the direct-pinch path above keeps priority: if the
    // user pinches the front button, that wins. The swap only fires when the user
    // has clearly poked through into a Poke-capable surface AND isn't pinching the
    // Direct-only target. currentInteractableSet already gates Poke-capable
    // candidates on being spherecast-touched, so we don't need an extra touched check.
    const hoveredSupportsPoke = (hoveredInteractable.targetingMode & TargetingMode.Poke) !== 0
    if (!isPinching && !hoveredSupportsPoke) {
      let pokeCandidate: Interactable | null = null
      for (const candidate of this.currentInteractableSet) {
        if (candidate === hoveredInteractable) continue
        const supportsPoke = (candidate.targetingMode & TargetingMode.Poke) !== 0
        if (!supportsPoke) continue
        // Skip candidates the user is touching from an invalid direction —
        // selecting one here would clear the Direct-only hover, re-enter CASE 1
        // which would also reject the invalid Poke, and the hover would re-
        // acquire next frame → infinite flicker loop.
        if (this.invalidPokeInteractables.has(candidate)) continue
        if (pokeCandidate === null || (candidate.targetingPriority ?? 0) > (pokeCandidate.targetingPriority ?? 0)) {
          pokeCandidate = candidate
        }
      }
      if (pokeCandidate !== null) {
        this.log.d(`CASE 0: Direct-only hover preempted by touched Poke-capable ${pokeCandidate.sceneObject.name}`)
        // Clear the Direct-only hover and re-enter CASE 1 immediately so the new
        // selection runs against the current candidate set. With the intent-aware
        // selector in checkForNewInteraction (Pass 1 prefers touched Poke-capable
        // when !isPinching), the Poke-capable candidate wins and a poke starts.
        this._currentInteractableHitInfo = null
        this.previousActiveGestureType = InteractorTriggerType.None
        this.checkForNewInteraction(isPinching)
        return
      }
    }

    // Refresh the synthetic Direct-hover hit to the live index/thumb midpoint so the visible
    // hover cursor (and anything latching this hit at pinch start) tracks the hand instead of
    // the acquisition-time snapshot. Only synthetic Direct hits are refreshed — Poke hits are
    // real spherecast results and stay latched by design. No trigger is active in this branch,
    // so no consumer holds mid-interaction state derived from the previous value.
    // Value-gated: a stationary hand skips the refresh entirely (transform reads and the
    // localHitPosition mat4 recompute are the per-frame cost, not the comparison).
    const hitInfo = this._currentInteractableHitInfo
    if (hitInfo !== null && hitInfo.targetMode === TargetingMode.Direct) {
      const livePosition = this.getHandNearbyPosition()
      if (
        !this._hasHoverRefreshPosition ||
        livePosition.distanceSquared(this._lastHoverRefreshPosition) > HOVER_HIT_REFRESH_MIN_DELTA_SQ_CM
      ) {
        this._lastHoverRefreshPosition.copyFrom(livePosition)
        this._hasHoverRefreshPosition = true
        this.refreshSyntheticDirectHit(hitInfo, hoveredInteractable, livePosition.clone(), true)
      }
    }

    // Otherwise: continue hovering, no interaction
  }

  /**
   * CASE 1: Check for new interaction
   * Decides whether to start a poke or show hover for Direct-only Interactables
   */
  private checkForNewInteraction(isPinching: boolean): void {
    // Don't acquire new targets while pinching in empty space
    if (isPinching && this._currentInteractableHitInfo === null) {
      this.log.d(`CASE 1: Blocking acquisition - pinching without interaction`)
      return
    }

    // Intent-aware candidate selection.
    //
    // When the user isn't pinching, a layered Direct-only Interactable in front of a
    // Poke-capable one (e.g. a PinchButton overlayed on a ScrollWindow's poke plane,
    // or any direct-only widget sitting in front of a scrollable surface) would
    // otherwise win selection in the priority/insertion-order loop below and starve
    // the poke entirely — the finger touches both colliders, but `bestCandidate` is
    // the Direct-only one, which falls through to the "Direct-only hover (awaiting
    // pinch)" branch. `currentInteractableHitInfo` sticks on that hover target and
    // subsequent ticks keep CASE 0 alive instead of starting a poke.
    //
    // Fix: when `!isPinching`, give Poke-capable candidates a lexicographic priority
    // bump — but only if they're *spherecast-touched* (in indexFingerTouchedInteractables).
    // A Poke-capable Interactable that's only proximity-nearby (in nearbyInteractables
    // but not in the spherecast hit set) is NOT preferred over a touched Direct-only
    // one, so a button beside a ScrollWindow still gets its hover-awaiting-pinch when
    // the finger is on the button but only near the ScrollWindow.
    //
    // When `isPinching`, use the priority-only loop because the
    // pinch is what activates Direct-only targets — preempting them here would break
    // the standard direct-pinch flow.
    let bestCandidate: Interactable | null = null
    if (!isPinching) {
      for (const candidate of this.currentInteractableSet) {
        const supportsPoke = (candidate.targetingMode & TargetingMode.Poke) !== 0
        if (!supportsPoke) continue
        if (!this.indexFingerTouchedInteractables.has(candidate)) continue
        // Skip candidates the user is touching from an invalid direction.
        // Without this, an invalid Poke candidate keeps winning the priority
        // bump over a co-touched Direct-only target, fails the direction
        // validation downstream, and starves the Direct-only target frame
        // after frame.
        if (this.invalidPokeInteractables.has(candidate)) continue
        if (bestCandidate === null || (candidate.targetingPriority ?? 0) > (bestCandidate.targetingPriority ?? 0)) {
          bestCandidate = candidate
        }
      }
    }
    if (bestCandidate === null) {
      // Fallback: no touched Poke-capable winner found (or we ARE pinching). Use the
      // priority-only loop over the full set, which preserves the
      // direct-only hover-awaiting-pinch and direct-pinch acquisition paths below.
      for (const candidate of this.currentInteractableSet) {
        if (bestCandidate === null || (candidate.targetingPriority ?? 0) > (bestCandidate.targetingPriority ?? 0)) {
          bestCandidate = candidate
        }
      }
    }

    if (bestCandidate === null) {
      this._currentInteractableHitInfo = null
      return
    }

    // Block re-interaction with recently ended interactable (prevents re-poke after pinch release)
    if (bestCandidate === this.recentlyEndedInteractable) {
      this._currentInteractableHitInfo = null
      this.log.d(`CASE 1: Best candidate is recently ended - blocking`)
      return
    }

    // Check targeting mode support
    const supportsPoke = (bestCandidate.targetingMode & TargetingMode.Poke) !== 0
    const supportsDirect = (bestCandidate.targetingMode & TargetingMode.Direct) !== 0

    // Skip interactables that don't support physical interaction
    if (!supportsPoke && !supportsDirect) {
      return
    }

    // Check if we should prevent target update
    if (this.config.shouldPreventTargetUpdate()) {
      return
    }

    if (supportsPoke) {
      // Check poke directionality
      const isValidDirection = this.isValidPokeDirection(bestCandidate)

      if (!isValidDirection || this.invalidPokeInteractables.has(bestCandidate)) {
        // Invalid poke direction detected
        this.invalidPokeInteractables.add(bestCandidate)
        this.log.d(`CASE 1: Invalid poke direction for ${bestCandidate.sceneObject.name}`)

        // If interactable also supports Direct, fall through to Direct logic
        // If Poke-only, block interaction entirely
        if (!supportsDirect) {
          this._currentInteractableHitInfo = null
          this.log.d(`CASE 1: Blocking Poke-only with invalid direction`)
          return
        }

        // supportsDirect is true - fall through to Direct logic
        this.log.d(`CASE 1: Invalid poke direction, but supports Direct - falling through`)
        // Don't return here - let execution continue to Direct logic
      } else {
        // Use actual raycast hit for accurate hit position/normal
        const raycastHit = this.raycastHitMap.get(bestCandidate)
        if (raycastHit === undefined || !isLiveCollider(raycastHit.collider)) {
          this._currentInteractableHitInfo = null
          return
        }

        // Valid poke direction - start interaction immediately
        this._currentTrigger = InteractorTriggerType.Poke
        this._currentInteractableHitInfo = this.createInteractableHitInfoFromRaycast(
          bestCandidate,
          raycastHit,
          TargetingMode.Poke
        )

        this.log.d(`CASE 1: Starting POKE on ${bestCandidate.sceneObject.name}`)
        return // Early return after starting valid poke
      }
    }

    if (supportsDirect && isPinching) {
      const hitInfo = this.createSyntheticDirectHitInfo(bestCandidate)
      if (hitInfo === null) {
        this._currentInteractableHitInfo = null
        return
      }
      // Direct-only + already pinching - start in pinch mode
      this._currentTrigger = InteractorTriggerType.Pinch
      this._currentInteractableHitInfo = hitInfo
      this.log.d(`CASE 1: Starting PINCH on ${bestCandidate.sceneObject.name}`)
      return
    }

    if (supportsDirect && !isPinching && this.nearbyInteractables.has(bestCandidate)) {
      // Direct-capable interactable, not pinching yet: show hover without starting interaction
      // Setting currentInteractableHitInfo enables HoverEnter, but _currentTrigger stays None
      this._currentInteractableHitInfo = this.createSyntheticDirectHitInfo(bestCandidate)
      this.log.d(`CASE 1: Direct-only hover (awaiting pinch) on ${bestCandidate.sceneObject.name}`)
      return
    }

    // Fallback - no interaction
    this._currentInteractableHitInfo = null
  }

  /**
   * CASE 2: Validate active poke interaction
   * Checks if poke should continue, transition to pinch, or end
   */
  private validatePokeInteraction(isPinching: boolean): void {
    const currentInteractable = this._currentInteractableHitInfo?.interactable
    if (!currentInteractable) {
      this._currentTrigger = InteractorTriggerType.None
      this.log.d(`CASE 2: No current interactable - ending`)
      return
    }

    const indexStillTouching = this.indexFingerTouchedInteractables.has(currentInteractable)
    const supportsDirect = (currentInteractable.targetingMode & TargetingMode.Direct) !== 0

    // Check for Poke → Pinch transition
    if (isPinching && supportsDirect && indexStillTouching) {
      // Dual validation passes - transition to Pinch
      this._currentTrigger = InteractorTriggerType.Pinch
      // Keep same _currentInteractableHitInfo
      // HandInteractor will see this as TriggerUpdate (not new TriggerStart)
      this.log.d(`CASE 2: TRANSITION Poke → Pinch on ${currentInteractable.sceneObject.name}`)
      return
    }

    // Check if poke should continue
    if (!indexStillTouching) {
      // Finger left interactable - end poke
      this.log.d(`CASE 2: Index left - ending poke on ${currentInteractable.sceneObject.name}`)
      this.endInteraction()
      return
    }

    // Poke continues - no state change needed
  }

  /**
   * CASE 3: Validate active pinch interaction
   * Checks if pinch should continue or end
   */
  private validatePinchInteraction(isPinching: boolean): void {
    const currentInteractable = this._currentInteractableHitInfo?.interactable
    if (!currentInteractable) {
      this._currentTrigger = InteractorTriggerType.None
      this.log.d(`CASE 3: No current interactable - ending`)
      return
    }

    // Sticky pinch: Pinch maintains interaction regardless of distance
    // Only end when pinch releases
    if (!isPinching) {
      this.log.d(`CASE 3: Pinch released - ending on ${currentInteractable.sceneObject.name}`)
      this.endInteraction()
      return
    }

    // Follow the hand: the synthetic Direct hit is latched at acquisition, but consumers
    // (cursor positioning, Frame corner-scale) need a live grab point during the pinch.
    // Cache the hit's offset from the index/thumb midpoint on the first held frame, then
    // translate the hit with the hand using that constant offset. Poke-mode hits are real
    // spherecast results and stay latched by design. localHitPosition is NOT refreshed
    // here: it stays the grab-time local point, which is what trigger-time consumers
    // latched.
    const hitInfo = this._currentInteractableHitInfo
    if (hitInfo !== null && hitInfo.targetMode === TargetingMode.Direct) {
      const midpoint = this.getHandNearbyPosition()
      if (this._pinchHitMidpointOffset === null) {
        this._pinchHitMidpointOffset = hitInfo.hit.position.sub(midpoint)
      }
      this.refreshSyntheticDirectHit(hitInfo, currentInteractable, midpoint.add(this._pinchHitMidpointOffset), false)
    }

    // Pinch continues - no state change needed
    // Note: Hover state (HoverExit) can still occur when hand moves far
    // This is determined by isHoveringInteractable() checking nearbyInteractables
  }

  /**
   * End the current interaction
   * Handles state tracking and hover maintenance
   */
  private endInteraction(): void {
    const endedInteractable = this._currentInteractableHitInfo?.interactable

    // Set the current trigger to none to indicate that the interaction has ended
    // previousActiveGestureType is used to distinguish between poke and pinch endings
    this._currentTrigger = InteractorTriggerType.None
    this._pinchHitMidpointOffset = null

    // Keep _currentInteractableHitInfo for the rest of this frame so:
    // 1. HandInteractor can set currentInteractable
    // 2. InteractionManager can dispatch TriggerEnd properly
    // Case 0 (maintainHoverAfterInteractionEnd) will handle cleanup in the next frame.

    // Mark as recently ended to prevent immediate re-poke
    this.recentlyEndedInteractable = endedInteractable ?? null

    if (this.recentlyEndedInteractable) {
      this.log.d(`endInteraction: Marked as recently ended: ${this.recentlyEndedInteractable.sceneObject.name}`)
    }

    // Cleanup will happen in Case 0 when:
    // - Both index touching AND nearby checks fail, OR
    // - User starts a new interaction
  }

  /**
   * Clear the "recently ended" state when appropriate
   * Prevents unwanted poke restarts after pinch release
   */
  private clearRecentlyEndedStateIfNeeded(): void {
    if (this.recentlyEndedInteractable === null) {
      return
    }

    // Clear "recently ended" state when finger leaves the specific interactable
    if (!this.indexFingerTouchedInteractables.has(this.recentlyEndedInteractable)) {
      this.log.d(`Clearing recently ended state (finger left): ${this.recentlyEndedInteractable.sceneObject.name}`)
      this.recentlyEndedInteractable = null
      return
    }

    // Clear "recently ended" state when user starts new pinch (intentional gesture)
    if (this.hand.isPinching() && this._currentTrigger === InteractorTriggerType.None) {
      this.log.d(`Clearing recently ended state (new pinch): ${this.recentlyEndedInteractable.sceneObject.name}`)
      this.recentlyEndedInteractable = null
      return
    }
  }

  // ============================================================================
  // Hover Logic
  // ============================================================================

  /**
   * Check if an Interactable is currently being hovered
   * Different logic for Poke vs Pinch gestures
   */
  override isHoveringInteractable(interactable: Interactable): boolean {
    return this.currentInteractableSet.has(interactable)
  }

  /**
   * Returns whether the index-finger spherecast (knuckle → past fingertip) is
   * currently intersecting the given Interactable's collider. This is the raw
   * geometric hit set, independent of which Interactable PIP has chosen as the
   * active poke target and independent of the Poke/Direct targeting-mode filter
   * applied by `currentInteractableSet`.
   *
   * Most consumers asking "is the user still engaged with this surface?" want
   * the higher-level `Interactor.isHoveringInteractableHierarchy(interactable)`
   * instead — it's hierarchy-aware (handles the case where a child collider is
   * hit but the parent isn't), works across all interactor types, and uses the
   * same `currentInteractableSet` IK already maintains internally. This method
   * exists for lower-level needs that specifically want the raw spherecast hit
   * set, e.g. diagnostics or filters that need targeting-mode-unfiltered access.
   */
  isIndexFingerTouching(interactable: Interactable): boolean {
    return this.indexFingerTouchedInteractables.has(interactable)
  }

  /**
   * Get the set of currently hovered Interactables
   * Poke hover requires single validation (index touching)
   * Direct-only hover requires dual validation (index touching and nearby)
   * @inheritdoc
   */
  override get currentInteractableSet(): Set<Interactable> {
    if (this._interactableSetDirty) {
      this._currentInteractableSetCache.clear()

      for (const interactable of this.indexFingerTouchedInteractables) {
        const supportsPoke = (interactable.targetingMode & TargetingMode.Poke) !== 0
        const supportsDirect = (interactable.targetingMode & TargetingMode.Direct) !== 0

        if (supportsPoke) {
          this._currentInteractableSetCache.add(interactable)
        } else if (supportsDirect && this.nearbyInteractables.has(interactable)) {
          this._currentInteractableSetCache.add(interactable)
        }
      }

      // For poke end, consider the currentInteractable as a member of the set
      if (
        this._currentTrigger === InteractorTriggerType.None &&
        this.previousActiveGestureType === InteractorTriggerType.Poke
      ) {
        const currentInteractable = this._currentInteractableHitInfo?.interactable
        if (currentInteractable) {
          this._currentInteractableSetCache.add(currentInteractable)
        }
      }

      this._interactableSetDirty = false
    }

    return this._currentInteractableSetCache
  }
}
