import {interactionRuntime} from "../../Core/SpecsInteraction/InteractionRuntime"
import {
  createProximitySourceFactory,
  ProximitySource,
  ProximitySourceFactory
} from "../../Core/SpecsInteraction/ProximitySource"
import {LensConfig} from "../../Utils/LensConfig"
import {OverlapTracker} from "../../Utils/OverlapTracker"
import {IUpdateDispatcher} from "../../Utils/UpdateDispatcher"

/**
 * One collider currently inside a {@link ProximitySensor}.
 *
 * Object identity belongs to the selected interaction runtime and distance may refresh in place.
 * Read it during the current frame rather than retaining or mutating it. Module-backed distances
 * are current-frame accurate in LateUpdate; legacy distances refresh when {@link getOverlaps} is
 * first called in a frame.
 */
export type ProximitySensorOverlap = Readonly<{
  id: SpecsInteractionModule.Overlap["id"]
  collider: SpecsInteractionModule.Overlap["collider"]
  distance: SpecsInteractionModule.Overlap["distance"]
}>

const EMPTY_OVERLAPS: readonly ProximitySensorOverlap[] = []

/**
 * Creates a spherical proximity sensor whose result scope is selected with the interaction
 * runtime profile at Lens startup:
 *
 * - The module-backed profiles report only registered IK Interactable colliders on the
 *   interaction-owned layer. Ordinary, unregistered Physics colliders are not reported.
 * - The legacy profile preserves pre-migration behavior and reports any overlapping Physics
 *   collider. Lens Studio Preview uses this profile.
 *
 * This profile-dependent result scope is intentional. `ProximitySensor` is not a backend-neutral
 * generic Physics-overlap API. Cross-profile callers that need registered IK Interactables can
 * resolve or filter returned colliders with `InteractionManager.getInteractableByCollider()`.
 * Callers that need arbitrary Physics colliders must keep those colliders Physics-participating
 * and use a Physics-specific query.
 *
 * Maintains the set of colliders inside its radius from edge-triggered enter/exit events supplied
 * by the selected interaction runtime.
 *
 * Disabling the component destroys its proximity source and clears membership. Re-enabling
 * creates a fresh source; membership remains hidden through the first Update and becomes readable
 * in LateUpdate after the new source has evaluated its current position.
 */
@component
export class ProximitySensor extends BaseScriptComponent {
  @ui.separator
  @ui.label('<span style="color: #60A5FA;">Sensor Configuration</span>')
  @ui.label(
    '<span style="color: #94A3B8; font-size: 11px;">Configure the spherical detection volume for tracking nearby colliders</span>'
  )

  /**
   * The radius of the spherical sensor in centimeters.
   */
  @input
  @label("Radius")
  @hint("The finite, positive radius of the spherical sensor in centimeters.")
  radius: number = 1.0

  /**
   * When enabled, refreshes each overlapping collider's closest-point distance, readable via
   * {@link getOverlaps} as `Overlap.distance`. This adds per-overlap distance work in the selected
   * runtime, so enable it only when the distances are consumed.
   */
  @input
  @label("Track Distances")
  @hint(
    "Refresh each overlapping collider's closest-point distance to the sensor center once per frame (Overlap.distance via getOverlaps())."
  )
  private _trackDistances: boolean = false

  /** @returns whether overlapping colliders' distances refresh each frame (see the setter). */
  get trackDistances(): boolean {
    return this._trackDistances
  }

  /**
   * Enables or disables per-frame distance tracking. Distance tracking is fixed at probe
   * creation, so changing it while the sensor is live rebuilds the underlying source:
   * membership cold-restarts from the new source's enter batches over the next frames.
   */
  set trackDistances(enabled: boolean) {
    if (this._trackDistances === enabled) {
      return
    }
    this._trackDistances = enabled
    if (this.overlapTracker !== null) {
      this.destroySource()
      this.createSource()
    }
  }

  /**
   * Display debug rendering for the proximity sensor.
   * @internal
   */
  debugModeEnabled = false

  private source: ProximitySource | null = null
  private overlapTracker: OverlapTracker | null = null
  private transform!: Transform
  private updateDispatcher!: IUpdateDispatcher
  private lastDistanceRefreshFrame = -1
  private membershipReadable = false
  private resumeMembershipUpdateEvent!: SceneEvent
  private resumeMembershipLateUpdateEvent!: SceneEvent

  private createProximitySource!: ProximitySourceFactory

  onAwake(): void {
    this.assertValidRadius(this.radius)
    this.createProximitySource = createProximitySourceFactory(interactionRuntime().getRuntimeProfile())
    this.transform = this.getTransform()
    this.updateDispatcher = LensConfig.getInstance().updateDispatcher
    this.resumeMembershipUpdateEvent = this.createEvent("UpdateEvent")
    this.resumeMembershipUpdateEvent.bind(() => this.beginResume())
    this.resumeMembershipUpdateEvent.enabled = false
    this.resumeMembershipLateUpdateEvent = this.createEvent("LateUpdateEvent")
    this.resumeMembershipLateUpdateEvent.bind(() => this.finishResume())
    this.resumeMembershipLateUpdateEvent.enabled = false

    if (this.isEnabledInHierarchy) {
      this.createSource()
      this.membershipReadable = true
    }
    this.createEvent("OnDestroyEvent").bind(() => this.onDestroyed())
    this.createEvent("OnDisableEvent").bind(() => this.onDisabled())
    this.createEvent("OnEnableEvent").bind(() => this.onEnabled())
  }

  /**
   * Updates the radius at runtime. The next overlap query uses the new value.
   * @param newRadius - The new radius in centimeters.
   */
  setRadius(newRadius: number): void {
    this.assertValidRadius(newRadius)
    this.radius = newRadius
    if (this.source !== null) {
      this.source.setRadii(this.radius, this.radius)
    }
  }

  /**
   * Returns a list of all colliders currently inside the sensor's volume.
   * @returns An array of the overlapping ColliderComponents (owned copy — safe to retain).
   */
  getOverlappingColliders(): ColliderComponent[] {
    if (!this.membershipReadable) {
      return []
    }
    if (this.debugModeEnabled) {
      const sensorCenter = this.transform.getWorldPosition()
      global.debugRenderSystem.drawSphere(sensorCenter, this.radius, new vec4(0.7, 0.7, 0.7, 1))
    }
    return this.overlapTracker !== null ? this.overlapTracker.getColliders().slice() : []
  }

  /** Number of colliders currently inside the sensor. Allocation-free. */
  get overlapCount(): number {
    return this.membershipReadable ? (this.overlapTracker?.count ?? 0) : 0
  }

  /**
   * The overlaps currently inside the sensor's volume. Shared, tracker-owned buffer: do NOT
   * mutate or retain it; the call is allocation-free and safe every frame. With
   * {@link trackDistances} enabled, each overlap's `distance` holds the closest-point distance
   * (cm) from its collider to the sensor center (`-1` when not tracked). Read module-backed
   * distances in LateUpdate for the current frame; the legacy source refreshes on this call.
   */
  getOverlaps(): readonly ProximitySensorOverlap[] {
    if (!this.membershipReadable || this.overlapTracker === null || this.source === null) {
      return EMPTY_OVERLAPS
    }
    this.refreshDistancesOncePerFrame()
    return this.overlapTracker.getOverlaps()
  }

  /** Whether this frame's overlaps carry refreshed distances. */
  isTrackingDistances(): boolean {
    return this.membershipReadable && this.source !== null && this.source.tracksDistances
  }

  private onDisabled(): void {
    this.membershipReadable = false
    this.resumeMembershipUpdateEvent.enabled = false
    this.resumeMembershipLateUpdateEvent.enabled = false
    this.destroySource()
  }

  private onEnabled(): void {
    this.createSource()
    this.membershipReadable = false
    this.resumeMembershipUpdateEvent.enabled = true
    this.resumeMembershipLateUpdateEvent.enabled = false
  }

  private beginResume(): void {
    this.resumeMembershipUpdateEvent.enabled = false
    this.resumeMembershipLateUpdateEvent.enabled = true
  }

  private finishResume(): void {
    this.membershipReadable = this.source !== null
    this.resumeMembershipLateUpdateEvent.enabled = false
  }

  private onDestroyed(): void {
    this.membershipReadable = false
    this.resumeMembershipUpdateEvent.enabled = false
    this.resumeMembershipLateUpdateEvent.enabled = false
    this.destroySource()
  }

  private createSource(): void {
    if (this.source !== null) {
      return
    }
    this.assertValidRadius(this.radius)
    this.source = this.createProximitySource(this.getSceneObject(), this.radius, this.radius, this._trackDistances)
    this.lastDistanceRefreshFrame = -1
    this.source.setDebug(this.debugModeEnabled)
    this.overlapTracker = new OverlapTracker(this.source)
  }

  /**
   * Proximity sources require finite, positive radii. Validate both public updates and source
   * rebuilds so the component cannot report geometry that its active source rejected.
   */
  private assertValidRadius(radius: number): void {
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new Error("ProximitySensor radius must be finite and positive.")
    }
  }

  private refreshDistancesOncePerFrame(): void {
    if (this.source === null || !this.source.tracksDistances) {
      return
    }
    const frameCount = this.updateDispatcher.frameCount
    if (frameCount === this.lastDistanceRefreshFrame) {
      return
    }
    this.source.refreshDistances()
    this.lastDistanceRefreshFrame = frameCount
  }

  private destroySource(): void {
    if (this.overlapTracker !== null) {
      this.overlapTracker.destroy()
      this.overlapTracker = null
      this.source = null
    }
  }
}
