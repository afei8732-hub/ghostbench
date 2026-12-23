import type {InteractionPlane} from "../../Components/Interaction/InteractionPlane/InteractionPlane"
import {HandInputData} from "../../Providers/HandInputData/HandInputData"
import {HandType} from "../../Providers/HandInputData/HandType"
import TrackedHand from "../../Providers/HandInputData/TrackedHand"
import type {HandInteractor} from "../HandInteractor/HandInteractor"
import {InteractionRuntimeProfile} from "../SpecsInteraction/InteractionRuntime"
import {FINGERTIP_UP_OFFSET} from "./FingertipConstants"
import {InteractorTriggerType, TargetingMode} from "./Interactor"
import RaycastProxy from "./raycastAlgorithms/RaycastProxy"
import {RaycastInfo, RayProvider} from "./RayProvider"

const PINCH_STRENGTH_CACHE_THRESHOLD = 0.1
const PINCH_STRENGTH_RELEASE_THRESHOLD = 0.05
const PINCH_STRENGTH_STABLE_THRESHOLD = 0.4
const CLOSING_VELOCITY_THRESHOLD_CM_PER_SEC = 15
const RELEASE_DURATION_SEC = 0.3
const PHYSICAL_ENTRY_LERP_DURATION_SEC = 0.15
const PHYSICAL_EXIT_LERP_DURATION_SEC = 0.15

type TargetingRayReader = () => RaycastInfo | null

/** @internal Construction inputs shared by the selected hand-ray implementation. */
export type HandRayProviderConfig = {
  handType: HandType
  /** Used by the local ray solver; the SpecsInteractionModule implementation ignores it. */
  handInteractor: HandInteractor
  drawDebug?: boolean
}

/** @internal Stable surface consumed by HandInteractor after construction selects one implementation. */
export interface HandRayProvider extends RayProvider {
  drawDebug: boolean
  /** The unmodified far-field targeting ray used by the local field solver, or null when unavailable. */
  getFarFieldRaycastInfo(): RaycastInfo | null
  isTargetingIntentActive(): boolean
  destroy(): void
}

class UnavailableHandRayProvider implements HandRayProvider {
  private readonly unavailableRay: RaycastInfo = {
    locus: vec3.zero(),
    direction: vec3.zero()
  }

  drawDebug = false

  getRaycastInfo(): RaycastInfo {
    return this.unavailableRay
  }

  isAvailable(): boolean {
    return false
  }

  isTargetingIntentActive(): boolean {
    return false
  }

  getFarFieldRaycastInfo(): RaycastInfo | null {
    return null
  }

  reset(): void {}

  destroy(): void {}
}

class ModuleHandRayProvider implements HandRayProvider {
  private readonly unavailableRay: RaycastInfo = {
    locus: vec3.zero(),
    direction: vec3.zero()
  }
  private _drawDebug: boolean
  private readonly raycast: RaycastProxy

  constructor(config: HandRayProviderConfig, raycast?: RaycastProxy) {
    this._drawDebug = config.drawDebug ?? false
    this.raycast = raycast ?? new RaycastProxy(HandInputData.getInstance().getHand(config.handType))
  }

  /** @deprecated Targeting-ray debug rendering is owned by SpecsInteractionModule. */
  set drawDebug(enabled: boolean) {
    this._drawDebug = enabled
  }

  /** @deprecated See the setter. */
  get drawDebug(): boolean {
    return this._drawDebug
  }

  getRaycastInfo(): RaycastInfo {
    return this.getFarFieldRaycastInfo() ?? this.unavailableRay
  }

  isAvailable(): boolean {
    return this.raycast.isTargetingRayAvailable()
  }

  isTargetingIntentActive(): boolean {
    return this.raycast.isTargetingRayAvailable()
  }

  getFarFieldRaycastInfo(): RaycastInfo | null {
    return this.raycast.getRay()
  }

  reset(): void {}

  destroy(): void {
    this.raycast.destroy()
  }
}

/**
 * Produces the legacy local hand ray. Far field forwards hand-tracking targeting data. Near field
 * stabilizes the fingertip locus across pinch intent, physical entry/exit, and plane transitions,
 * while keeping trigger-time offsets frozen through manipulation.
 */
class LegacyHandRayProvider implements HandRayProvider {
  private readonly hand: TrackedHand
  private readonly readTargetingRay: TargetingRayReader
  private readonly unavailableRay: RaycastInfo = {
    locus: vec3.zero(),
    direction: vec3.zero()
  }

  private innerLerpValue = 0
  private offsetDistance = 0
  private locusClampShift = 0
  private cachedLocalOffset: vec3 | null = null
  private previousFingerDistance: number | null = null
  private previousFrameTime: number | null = null
  private cachedVelocityFrameTime: number | null = null
  private cachedClosingVelocity: number | null = null
  private isPinchActive = false
  private isInReleasePhase = false
  private releaseStartTime = 0
  private hasReachedStableThreshold = false
  private physicalEntryStartTime: number | null = null
  private _drawDebug: boolean

  private readonly scratchLerp = vec3.zero()
  private readonly scratchIndexTip = vec3.zero()
  private readonly scratchOffset = vec3.zero()
  private readonly scratchLocusClamp = vec3.zero()

  constructor(
    private readonly config: HandRayProviderConfig,
    readTargetingRay?: TargetingRayReader
  ) {
    this.hand = HandInputData.getInstance().getHand(config.handType)
    this.readTargetingRay = readTargetingRay ?? (() => this.targetingRay())
    this._drawDebug = config.drawDebug ?? false
  }

  set drawDebug(enabled: boolean) {
    this._drawDebug = enabled
  }

  get drawDebug(): boolean {
    return this._drawDebug
  }

  getRaycastInfo(): RaycastInfo {
    const farFieldRay = this.getFarFieldRaycastInfo()
    if (farFieldRay === null) {
      return this.unavailableRay
    }

    const transition = this.config.handInteractor.fieldModeTransitionInfo
    const effectiveMode = transition.shouldUseNewMode ? transition.toMode : transition.fromMode
    const plane = this.config.handInteractor.getEffectiveInteractionPlane()
    if (effectiveMode === SpecsInteractionModule.FieldState.FarField || plane === null) {
      this.clearFarFieldTransientState()
      return farFieldRay
    }

    const indexTipRaw = this.hand.indexTip?.position
    const indexTipUp = this.hand.indexTip?.up
    const thumbTip = this.hand.thumbTip?.position
    if (indexTipRaw === undefined || indexTipUp === undefined || thumbTip === undefined) {
      return this.unavailableRay
    }

    this.scratchIndexTip.copyFrom(indexTipUp)
    this.scratchIndexTip.uniformScaleInPlace(FINGERTIP_UP_OFFSET)
    this.scratchIndexTip.addInPlace(indexTipRaw)
    const indexTip = this.scratchIndexTip
    const projection = this.config.handInteractor.getEffectiveCachedIndexProjection()
    if (projection === null) {
      return this.unavailableRay
    }

    const planeNormal = plane.normal
    const physicalDepth = plane.physicalZoneDepth
    const physicalExitDepth = plane.physicalZoneExitDepth
    const isPhysical = effectiveMode === SpecsInteractionModule.FieldState.Physical
    const transitionsPhysical =
      transition.isTransitioning &&
      (transition.toMode === SpecsInteractionModule.FieldState.Physical ||
        transition.fromMode === SpecsInteractionModule.FieldState.Physical)
    const currentTrigger = this.config.handInteractor.currentTrigger
    const activeMode = this.config.handInteractor.activeTargetingMode
    // A Physical field state alone must not move an active indirect drag to the fingertip. Poke and
    // Direct interactions opt into the fingertip locus explicitly; BehindNearField keeps the
    // stabilized pinch locus because fingertip curl is especially visible after crossing the plane.
    const physicallyEngaged =
      (isPhysical && currentTrigger === InteractorTriggerType.None) ||
      activeMode === TargetingMode.Poke ||
      (activeMode === TargetingMode.Direct && effectiveMode !== SpecsInteractionModule.FieldState.BehindNearField)

    this.updatePhysicalEntry(physicallyEngaged)
    // The field transition owns this blend while it is active. Starting a new physical-entry
    // interpolation when the displayed state flips would restart the blend and jerk the ray locus.
    if (transitionsPhysical) {
      this.innerLerpValue = 1 - transition.blendFactor
    } else if (physicallyEngaged) {
      const elapsed = getTime() - this.physicalEntryStartTime!
      this.innerLerpValue = Math.min(1, elapsed / PHYSICAL_ENTRY_LERP_DURATION_SEC)
    } else if (currentTrigger === InteractorTriggerType.None) {
      this.innerLerpValue = Math.max(0, this.innerLerpValue - getDeltaTime() / PHYSICAL_EXIT_LERP_DURATION_SEC)
    }

    // These plane-relative offsets refresh together while hovering and stay frozen through a
    // trigger. Recomputing them against a plane moving with a manipulated object causes drift;
    // dropping either offset at trigger start makes the grab point jump.
    const refreshFrozenOffsets = physicallyEngaged || currentTrigger === InteractorTriggerType.None
    if (refreshFrozenOffsets) {
      const threshold = isPhysical ? physicalExitDepth : physicalDepth
      this.offsetDistance = projection.distance <= threshold ? threshold - projection.distance : 0
    }

    const palmCenter = this.hand.getPalmCenter()
    if (palmCenter === null) {
      return {direction: vec3.zero(), locus: vec3.zero()}
    }
    const stable = this.stableLocus(
      indexTip,
      palmCenter,
      this.hand.getPinchStrength() ?? 0,
      indexTip.distance(thumbTip),
      projection.localY,
      plane,
      physicallyEngaged
    )

    let indexTipWithOffset = indexTip
    if (this.offsetDistance !== 0) {
      this.scratchOffset.copyFrom(planeNormal)
      this.scratchOffset.uniformScaleInPlace(this.offsetDistance)
      this.scratchOffset.addInPlace(indexTip)
      indexTipWithOffset = this.scratchOffset
    }

    this.scratchLerp.copyFrom(stable.locus)
    this.scratchLerp.lerpInPlace(indexTipWithOffset, this.innerLerpValue)
    const finalLocus = this.scratchLerp
    const direction = planeNormal.uniformScale(-1)

    if (refreshFrozenOffsets) {
      this.scratchLocusClamp.copyFrom(finalLocus)
      this.scratchLocusClamp.subInPlace(plane.planeOrigin)
      const distanceToPlane = this.scratchLocusClamp.dot(planeNormal)
      const minimumDistance = isPhysical ? physicalExitDepth : physicalDepth
      this.locusClampShift = Math.max(0, minimumDistance - distanceToPlane)
    }
    if (this.locusClampShift > 0) {
      this.scratchLocusClamp.copyFrom(planeNormal)
      this.scratchLocusClamp.uniformScaleInPlace(this.locusClampShift)
      finalLocus.addInPlace(this.scratchLocusClamp)
    }

    if (this._drawDebug) {
      this.drawDebugVisualization(finalLocus, indexTip, stable.cachedWorldPosition, palmCenter, thumbTip, direction)
    }
    return {direction, locus: finalLocus.clone()}
  }

  isAvailable(): boolean {
    return (this.hand.isInTargetingPose() && this.hand.isTracked()) || this.hand.isPinching()
  }

  /** Preserves the legacy provider-selection signal published by hand targeting data. */
  isTargetingIntentActive(): boolean {
    return this.hand.targetingData?.intendsToTarget ?? false
  }

  getFarFieldRaycastInfo(): RaycastInfo | null {
    return this.readTargetingRay()
  }

  reset(): void {
    // IndirectTargetProvider calls reset on tracking/blocking edges; discard the local solver's
    // transition, velocity, and pinch history before the next usable ray.
    this.resetNearFieldState()
  }

  destroy(): void {}

  private updatePhysicalEntry(physicallyEngaged: boolean): void {
    if (physicallyEngaged) {
      if (this.physicalEntryStartTime !== null) {
        return
      }
      // Resume from the current blend so brief physical-engagement flicker cannot restart the
      // entry animation from zero and snap the locus backward.
      this.physicalEntryStartTime = getTime() - this.innerLerpValue * PHYSICAL_ENTRY_LERP_DURATION_SEC
      if (this.isInReleasePhase) {
        // A releasing wrist-relative cache would pull the locus backward before the physical-entry
        // interpolation can move it to the fingertip, so physical entry starts from live geometry.
        this.cachedLocalOffset = null
        this.isPinchActive = false
        this.isInReleasePhase = false
        this.releaseStartTime = 0
        this.hasReachedStableThreshold = false
      }
      return
    }
    if (this.physicalEntryStartTime !== null) {
      this.cachedLocalOffset = null
      this.isPinchActive = false
      this.isInReleasePhase = false
      this.releaseStartTime = 0
      this.hasReachedStableThreshold = false
    }
    this.physicalEntryStartTime = null
  }

  private targetingRay(): RaycastInfo | null {
    const data = this.hand.targetingData
    return data === null
      ? null
      : {
          locus: data.targetingLocusInWorld,
          direction: data.targetingDirectionInWorld
        }
  }

  private stableLocus(
    dynamicLocus: vec3,
    palmCenter: vec3,
    pinchStrength: number,
    fingerDistance: number,
    indexLocalY: number | null,
    plane: InteractionPlane,
    suppressCache: boolean
  ): {
    locus: vec3
    cachedWorldPosition: vec3 | null
  } {
    const now = getTime()
    const closingVelocity = this.closingVelocity(fingerDistance, now)
    const wristRotation = this.hand.wrist.rotation

    if (suppressCache) {
      if (this.cachedLocalOffset === null) {
        return {locus: dynamicLocus, cachedWorldPosition: null}
      }
      const cached = wristRotation.multiplyVec3(this.cachedLocalOffset)
      cached.addInPlace(palmCenter)
      return {locus: cached, cachedWorldPosition: cached}
    }

    if (this.cachedLocalOffset === null) {
      const velocityIntent =
        closingVelocity !== null &&
        pinchStrength < PINCH_STRENGTH_CACHE_THRESHOLD &&
        closingVelocity > CLOSING_VELOCITY_THRESHOLD_CM_PER_SEC
      if (velocityIntent || pinchStrength > PINCH_STRENGTH_CACHE_THRESHOLD) {
        const offset = dynamicLocus.sub(palmCenter)
        this.cachedLocalOffset = wristRotation.invert().multiplyVec3(offset)
        this.isPinchActive = true
        this.isInReleasePhase = false
        this.releaseStartTime = 0
      }
    }

    if (this.cachedLocalOffset === null) {
      return {locus: dynamicLocus, cachedWorldPosition: null}
    }

    const cached = wristRotation.multiplyVec3(this.cachedLocalOffset)
    cached.addInPlace(palmCenter)
    if (pinchStrength >= PINCH_STRENGTH_STABLE_THRESHOLD && !this.hasReachedStableThreshold) {
      this.hasReachedStableThreshold = true
    }
    if (!this.hasReachedStableThreshold && !this.isInReleasePhase && pinchStrength < PINCH_STRENGTH_RELEASE_THRESHOLD) {
      this.isInReleasePhase = true
      this.releaseStartTime = now
    }
    if (!this.isInReleasePhase && this.hasReachedStableThreshold) {
      let shouldRelease = false
      if (pinchStrength < PINCH_STRENGTH_STABLE_THRESHOLD && indexLocalY !== null) {
        const cachedLocalY = cached.sub(plane.planeOrigin).dot(plane.up)
        shouldRelease = indexLocalY >= cachedLocalY
      }
      if (!shouldRelease && pinchStrength < PINCH_STRENGTH_CACHE_THRESHOLD) {
        shouldRelease = true
      }
      if (shouldRelease) {
        this.isInReleasePhase = true
        this.releaseStartTime = now
      }
    }

    let blend = 1
    if (this.isInReleasePhase) {
      if (pinchStrength >= PINCH_STRENGTH_CACHE_THRESHOLD) {
        this.isInReleasePhase = false
        this.releaseStartTime = 0
      } else {
        const progress = Math.min(1, (now - this.releaseStartTime) / RELEASE_DURATION_SEC)
        blend = 1 - progress
        if (progress >= 1) {
          this.isPinchActive = false
          this.isInReleasePhase = false
          this.releaseStartTime = 0
          this.hasReachedStableThreshold = false
          this.cachedLocalOffset = null
          return {locus: dynamicLocus, cachedWorldPosition: null}
        }
      }
    }
    this.scratchLerp.copyFrom(dynamicLocus)
    this.scratchLerp.lerpInPlace(cached, blend)
    return {locus: this.scratchLerp, cachedWorldPosition: cached}
  }

  private closingVelocity(currentDistance: number, currentTime: number): number | null {
    if (this.cachedVelocityFrameTime !== null && Math.abs(currentTime - this.cachedVelocityFrameTime) < 0.0001) {
      return this.cachedClosingVelocity
    }
    if (this.previousFingerDistance === null || this.previousFrameTime === null) {
      this.previousFingerDistance = currentDistance
      this.previousFrameTime = currentTime
      this.cachedVelocityFrameTime = currentTime
      this.cachedClosingVelocity = null
      return null
    }
    const deltaTime = currentTime - this.previousFrameTime
    if (deltaTime <= 0) {
      this.cachedVelocityFrameTime = currentTime
      this.cachedClosingVelocity = null
      return null
    }
    const velocity = -(currentDistance - this.previousFingerDistance) / deltaTime
    this.previousFingerDistance = currentDistance
    this.previousFrameTime = currentTime
    this.cachedVelocityFrameTime = currentTime
    this.cachedClosingVelocity = velocity
    return velocity
  }

  private resetNearFieldState(): void {
    this.clearFarFieldTransientState()
    // Unlike a temporary FarField read, an explicit lifecycle reset must not compare the next hand
    // sample with velocity history captured before tracking loss or interaction blocking.
    this.previousFingerDistance = null
    this.previousFrameTime = null
    this.cachedVelocityFrameTime = null
    this.cachedClosingVelocity = null
    this.innerLerpValue = 0
    this.offsetDistance = 0
  }

  /**
   * Clears gesture-local state after a temporary FarField read without discarding the near-field
   * blend. Retaining the blend avoids a visible jump if the hand re-enters the plane immediately.
   */
  private clearFarFieldTransientState(): void {
    this.locusClampShift = 0
    if (
      this.isPinchActive ||
      this.cachedLocalOffset !== null ||
      this.physicalEntryStartTime !== null ||
      this.isInReleasePhase ||
      this.hasReachedStableThreshold
    ) {
      this.isPinchActive = false
      this.cachedLocalOffset = null
      this.physicalEntryStartTime = null
      this.isInReleasePhase = false
      this.releaseStartTime = 0
      this.hasReachedStableThreshold = false
      this.previousFingerDistance = null
      this.previousFrameTime = null
      this.cachedVelocityFrameTime = null
      this.cachedClosingVelocity = null
    }
  }

  private drawDebugVisualization(
    locus: vec3,
    indexTip: vec3,
    cached: vec3 | null,
    palm: vec3,
    thumbTip: vec3,
    direction: vec3
  ): void {
    this.drawCross(locus, 0.75, new vec4(0, 1, 0, 1))
    this.drawCross(indexTip, 0.5, new vec4(1, 1, 0, 1))
    this.drawCross(palm, 0.375, new vec4(1, 0, 1, 1))
    this.drawCross(thumbTip, 0.25, new vec4(1, 0, 0.5, 1))
    if (cached !== null) {
      this.drawCross(cached, 0.6, new vec4(0, 1, 1, 1))
    }
    global.debugRenderSystem.drawLine(locus, locus.add(direction.uniformScale(20)), new vec4(0, 0.5, 1, 1))
  }

  private drawCross(position: vec3, size: number, color: vec4): void {
    global.debugRenderSystem.drawLine(position.add(new vec3(-size, 0, 0)), position.add(new vec3(size, 0, 0)), color)
    global.debugRenderSystem.drawLine(position.add(new vec3(0, -size, 0)), position.add(new vec3(0, size, 0)), color)
    global.debugRenderSystem.drawLine(position.add(new vec3(0, 0, -size)), position.add(new vec3(0, 0, size)), color)
  }
}

type HandRayProviderDependencies = {
  moduleRaycast?: RaycastProxy
  readLegacyTargetingRay?: TargetingRayReader
}

/** @internal Creates one hand-ray implementation fixed to the Lens's interaction runtime profile. */
export function createHandRayProvider(
  profile: InteractionRuntimeProfile,
  config: HandRayProviderConfig,
  dependencies: HandRayProviderDependencies = {}
): HandRayProvider {
  switch (profile.kind) {
    case "specs":
      return new ModuleHandRayProvider(config, dependencies.moduleRaycast)
    case "preview":
      return new UnavailableHandRayProvider()
    case "legacy":
      return new LegacyHandRayProvider(config, dependencies.readLegacyTargetingRay)
  }
}
