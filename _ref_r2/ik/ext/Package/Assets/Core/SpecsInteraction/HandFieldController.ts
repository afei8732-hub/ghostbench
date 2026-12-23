import {
  InteractionPlane,
  XY_HYSTERESIS_MARGIN_CM,
  ZoneProjection
} from "../../Components/Interaction/InteractionPlane/InteractionPlane"
import {HandType} from "../../Providers/HandInputData/HandType"
import type {FieldModeTransitionInfo} from "../HandInteractor/HandInteractor"
import {RaycastInfo} from "../Interactor/RayProvider"
import {HandFieldReadback} from "./HandFieldReadback"
import {InteractionRuntimeProfile} from "./InteractionRuntime"

/** @internal */
export type HandFieldFrame = {
  state: SpecsInteractionModule.FieldState
  plane: InteractionPlane | null
  projection: ZoneProjection | null
}

/** @internal Field-state behavior selected once for a hand's runtime profile. */
export interface HandFieldController {
  update(allowTargetUpdate: boolean, isActive?: boolean): void
  read(): HandFieldFrame
  transitionInfo(): FieldModeTransitionInfo
  effectivePlane(transitionInfo?: FieldModeTransitionInfo): InteractionPlane | null
  effectiveProjection(transitionInfo?: FieldModeTransitionInfo): ZoneProjection | null
  pendingExitData(): {plane: InteractionPlane | null; projection: ZoneProjection | null}
  clearPlane(plane: InteractionPlane): void
}

class UnavailableHandFieldController implements HandFieldController {
  private readonly frame: HandFieldFrame = {
    state: SpecsInteractionModule.FieldState.FarField,
    plane: null,
    projection: null
  }

  update(_allowTargetUpdate: boolean, _isActive?: boolean): void {}

  read(): HandFieldFrame {
    return this.frame
  }

  transitionInfo(): FieldModeTransitionInfo {
    return {
      isTransitioning: false,
      progress: 1,
      fromMode: this.frame.state,
      toMode: this.frame.state,
      shouldUseNewMode: true,
      blendFactor: 1
    }
  }

  effectivePlane(_transitionInfo?: FieldModeTransitionInfo): InteractionPlane | null {
    return null
  }

  effectiveProjection(_transitionInfo?: FieldModeTransitionInfo): ZoneProjection | null {
    return null
  }

  pendingExitData(): {plane: InteractionPlane | null; projection: ZoneProjection | null} {
    return {plane: null, projection: null}
  }

  clearPlane(_plane: InteractionPlane): void {}
}

class ModuleHandFieldController implements HandFieldController {
  private readonly frame: HandFieldFrame = {
    state: SpecsInteractionModule.FieldState.FarField,
    plane: null,
    projection: null
  }

  constructor(
    private readonly readback: Pick<HandFieldReadback, "snapshot">,
    private readonly indexTip: () => vec3 | null
  ) {
    this.refresh()
  }

  update(_allowTargetUpdate: boolean, isActive: boolean = true): void {
    this.refresh()
    const point = isActive ? this.indexTip() : null
    this.frame.projection = point === null || this.frame.plane === null ? null : this.frame.plane.projectPoint(point)
  }

  read(): HandFieldFrame {
    return this.frame
  }

  transitionInfo(): FieldModeTransitionInfo {
    const state = this.frame.state
    return {
      isTransitioning: false,
      progress: 1,
      fromMode: state,
      toMode: state,
      shouldUseNewMode: true,
      blendFactor: 1
    }
  }

  effectivePlane(_transitionInfo?: FieldModeTransitionInfo): InteractionPlane | null {
    return this.frame.plane
  }

  effectiveProjection(_transitionInfo?: FieldModeTransitionInfo): ZoneProjection | null {
    return this.frame.projection
  }

  pendingExitData(): {plane: InteractionPlane | null; projection: ZoneProjection | null} {
    return {plane: null, projection: null}
  }

  clearPlane(plane: InteractionPlane): void {
    if (this.frame.plane === plane) {
      this.frame.plane = null
      this.frame.projection = null
    }
  }

  private refresh(): void {
    const snapshot = this.readback.snapshot()
    this.frame.state = snapshot.state
    this.frame.plane = snapshot.plane
  }
}

const NEAR_FIELD_ANGLE_THRESHOLD_RADIAN = Math.PI / 3
const MODE_TRANSITION_FADE_OUT_DURATION_SEC = 0.2
const MODE_TRANSITION_FADE_IN_DURATION_SEC = 0.2
const MODE_EXIT_DEBOUNCE_DURATION_SEC = 0.15
const MODE_TRANSITION_TOTAL_DURATION_SEC = MODE_TRANSITION_FADE_OUT_DURATION_SEC + MODE_TRANSITION_FADE_IN_DURATION_SEC

type ModeTransitionState = {
  isActive: boolean
  startTime: number
  fromMode: SpecsInteractionModule.FieldState
  toMode: SpecsInteractionModule.FieldState
  cachedPlane: InteractionPlane | null
  cachedProjection: ZoneProjection | null
}

type ModeExitDebounceState = {
  isPending: boolean
  targetMode: SpecsInteractionModule.FieldState
  startTime: number
  cachedPlane: InteractionPlane | null
  cachedProjection: ZoneProjection | null
}

type LegacyHandFieldControllerConfig = {
  indexTip: () => vec3 | null
  farFieldRay: () => RaycastInfo | null
  nearbyPlanes: () => readonly InteractionPlane[]
  inFoV: (point: vec3) => boolean
  now?: () => number
}

/**
 * Resolves the legacy hand field from local InteractionPlane proximity geometry.
 *
 * Nearest-plane selection, entry/exit hysteresis, exit debounce, and cursor-fade transitions all
 * advance together. SpecsInteractionModule-backed hands never construct this controller.
 */
class LegacyHandFieldController implements HandFieldController {
  private readonly now: () => number
  private readonly snapshot: HandFieldFrame = {
    state: SpecsInteractionModule.FieldState.FarField,
    plane: null,
    projection: null
  }
  private readonly transition: ModeTransitionState = {
    isActive: false,
    startTime: 0,
    fromMode: SpecsInteractionModule.FieldState.FarField,
    toMode: SpecsInteractionModule.FieldState.FarField,
    cachedPlane: null,
    cachedProjection: null
  }
  private readonly exitDebounce: ModeExitDebounceState = {
    isPending: false,
    targetMode: SpecsInteractionModule.FieldState.FarField,
    startTime: 0,
    cachedPlane: null,
    cachedProjection: null
  }
  private readonly rayEnd = vec3.zero()
  private readonly negNormal = vec3.zero()
  private readonly mergedPlanes: InteractionPlane[] = []

  constructor(private readonly config: LegacyHandFieldControllerConfig) {
    this.now = config.now ?? getTime
  }

  /**
   * Advances field state once. While target updates are frozen, only the fingertip projection is
   * refreshed so gesture visuals continue following the hand without changing engagement.
   */
  update(allowTargetUpdate: boolean, isActive: boolean = true): void {
    this.updateTransitionState()
    if (!isActive) {
      return
    }
    if (!allowTargetUpdate) {
      this.updateCachedIndexProjection()
      return
    }

    const previousPlane = this.snapshot.plane
    const previousProjection = this.snapshot.projection
    const wasInNearField = this.snapshot.state !== SpecsInteractionModule.FieldState.FarField
    const rawMode = this.updateNearestPlane()
    const targetMode = this.applyModeExitDebounce(rawMode, previousPlane, previousProjection)

    if (wasInNearField && targetMode === SpecsInteractionModule.FieldState.FarField && !this.transition.isActive) {
      this.transition.cachedPlane = this.exitDebounce.cachedPlane ?? previousPlane
      this.transition.cachedProjection = this.exitDebounce.cachedProjection ?? previousProjection
      this.exitDebounce.cachedPlane = null
      this.exitDebounce.cachedProjection = null
    }
    this.setFieldState(targetMode)
  }

  /** Returns stable controller-owned storage; callers must not retain or mutate it. */
  read(): HandFieldFrame {
    return this.snapshot
  }

  transitionInfo(): FieldModeTransitionInfo {
    const state = this.snapshot.state
    if (!this.transition.isActive) {
      return {
        isTransitioning: false,
        progress: 1,
        fromMode: state,
        toMode: state,
        shouldUseNewMode: true,
        blendFactor: 1
      }
    }

    const elapsed = this.now() - this.transition.startTime
    const progress = Math.min(1, elapsed / MODE_TRANSITION_TOTAL_DURATION_SEC)
    const fadeOutProgress = Math.min(1, elapsed / MODE_TRANSITION_FADE_OUT_DURATION_SEC)
    const shouldUseNewMode = fadeOutProgress >= 1
    const sourceHidden = this.transition.fromMode === SpecsInteractionModule.FieldState.BehindNearField
    const targetHidden = this.transition.toMode === SpecsInteractionModule.FieldState.BehindNearField

    let blendFactor: number
    if (sourceHidden && targetHidden) {
      blendFactor = 0
    } else if (sourceHidden) {
      blendFactor = progress
    } else if (targetHidden) {
      blendFactor = 1 - progress
    } else if (!shouldUseNewMode) {
      blendFactor = 1 - fadeOutProgress
    } else {
      const fadeInElapsed = Math.max(0, elapsed - MODE_TRANSITION_FADE_OUT_DURATION_SEC)
      blendFactor = Math.min(1, fadeInElapsed / MODE_TRANSITION_FADE_IN_DURATION_SEC)
    }

    return {
      isTransitioning: true,
      progress,
      fromMode: this.transition.fromMode,
      toMode: this.transition.toMode,
      shouldUseNewMode,
      blendFactor
    }
  }

  effectivePlane(transitionInfo: FieldModeTransitionInfo = this.transitionInfo()): InteractionPlane | null {
    if (
      transitionInfo.isTransitioning &&
      !transitionInfo.shouldUseNewMode &&
      this.transition.cachedPlane !== null &&
      !isNull(this.transition.cachedPlane)
    ) {
      return this.transition.cachedPlane
    }
    if (
      this.exitDebounce.isPending &&
      this.exitDebounce.cachedPlane !== null &&
      !isNull(this.exitDebounce.cachedPlane)
    ) {
      return this.exitDebounce.cachedPlane
    }
    if (this.snapshot.plane !== null && isNull(this.snapshot.plane)) {
      this.snapshot.plane = null
    }
    return this.snapshot.plane
  }

  effectiveProjection(transitionInfo: FieldModeTransitionInfo = this.transitionInfo()): ZoneProjection | null {
    if (
      transitionInfo.isTransitioning &&
      !transitionInfo.shouldUseNewMode &&
      this.transition.cachedProjection !== null
    ) {
      return this.transition.cachedProjection
    }
    if (this.exitDebounce.isPending && this.exitDebounce.cachedProjection !== null) {
      return this.exitDebounce.cachedProjection
    }
    return this.snapshot.projection
  }

  pendingExitData(): {plane: InteractionPlane | null; projection: ZoneProjection | null} {
    return {
      plane: this.exitDebounce.cachedPlane,
      projection: this.exitDebounce.cachedProjection
    }
  }

  clearPlane(plane: InteractionPlane): void {
    if (this.snapshot.plane === plane) {
      this.snapshot.plane = null
      this.snapshot.projection = null
    }
    if (this.transition.cachedPlane === plane) {
      this.transition.cachedPlane = null
      this.transition.cachedProjection = null
    }
    if (this.exitDebounce.cachedPlane === plane) {
      this.exitDebounce.cachedPlane = null
      this.exitDebounce.cachedProjection = null
    }
    // Registration teardown is authoritative, so do not preserve an obsolete engagement for the
    // ordinary geometric exit debounce. A visual transition may still fade to the recomputed mode.
    this.clearExitDebounce()
    this.setFieldState(this.updateNearestPlane())
  }

  private updateTransitionState(): void {
    if (!this.transition.isActive) {
      return
    }
    const elapsed = this.now() - this.transition.startTime
    if (elapsed < MODE_TRANSITION_TOTAL_DURATION_SEC) {
      return
    }
    this.transition.isActive = false
    this.snapshot.state = this.transition.toMode
    this.transition.cachedPlane = null
    this.transition.cachedProjection = null
  }

  private updateCachedIndexProjection(): void {
    if (this.snapshot.plane === null) {
      this.snapshot.projection = null
      return
    }
    const indexPoint = this.config.indexTip()
    this.snapshot.projection = indexPoint === null ? null : this.snapshot.plane.projectPoint(indexPoint)
  }

  private updateNearestPlane(): SpecsInteractionModule.FieldState {
    const colliderPlanes = this.config.nearbyPlanes()
    const effectivePlane = this.effectivePlane()
    let interactionPlanes = colliderPlanes
    if (effectivePlane !== null && !this.containsPlane(colliderPlanes, effectivePlane)) {
      this.mergedPlanes.length = 0
      for (let i = 0; i < colliderPlanes.length; i++) {
        this.mergedPlanes.push(colliderPlanes[i])
      }
      this.mergedPlanes.push(effectivePlane)
      interactionPlanes = this.mergedPlanes
    }

    const indexTip = this.config.indexTip()
    if (indexTip === null) {
      this.snapshot.plane = null
      this.snapshot.projection = null
      return SpecsInteractionModule.FieldState.FarField
    }

    const farFieldRay = this.config.farFieldRay()
    let rayEnd: vec3 | null = null
    if (farFieldRay !== null) {
      this.rayEnd.copyFrom(farFieldRay.direction)
      this.rayEnd.uniformScaleInPlace(500)
      this.rayEnd.addInPlace(farFieldRay.locus)
      rayEnd = this.rayEnd
    }

    let nearestPlane: InteractionPlane | null = null
    let nearestDistance = Number.POSITIVE_INFINITY
    for (let i = 0; i < interactionPlanes.length; i++) {
      const plane = interactionPlanes[i]
      const projection = plane.projectPoint(indexTip)
      if (projection === null) {
        continue
      }
      const absDistance = Math.abs(projection.distance)
      const heldPlane = this.exitDebounce.isPending ? this.exitDebounce.cachedPlane : this.snapshot.plane
      const isCurrent = heldPlane === plane
      const proximityThreshold = isCurrent ? plane.nearFieldExitDepth : plane.nearFieldDepth
      const xyMargin = isCurrent ? XY_HYSTERESIS_MARGIN_CM : 0
      const withinXY =
        Math.abs(projection.localX) <= projection.halfWidth + xyMargin &&
        Math.abs(projection.localY) <= projection.halfHeight + xyMargin
      const withinProximity = isCurrent
        ? (projection.distance >= 0 && absDistance < proximityThreshold && withinXY) || projection.isInBehindZone
        : (projection.isInNearFieldZone && absDistance < proximityThreshold) || projection.isInBehindZone

      const physicalOrBehind = projection.isInPhysicalZone || projection.isInBehindZone
      let passesRayCheck = isCurrent || physicalOrBehind
      if (!passesRayCheck && farFieldRay !== null && rayEnd !== null) {
        passesRayCheck = plane.checkRayIntersection(farFieldRay.locus, rayEnd, XY_HYSTERESIS_MARGIN_CM)
      }

      this.negNormal.copyFrom(plane.normal)
      this.negNormal.uniformScaleInPlace(-1)
      const pointsTowardPlane =
        farFieldRay !== null && farFieldRay.direction.angleTo(this.negNormal) < NEAR_FIELD_ANGLE_THRESHOLD_RADIAN
      if (
        withinProximity &&
        passesRayCheck &&
        pointsTowardPlane &&
        this.config.inFoV(projection.point) &&
        absDistance < nearestDistance
      ) {
        nearestPlane = plane
        nearestDistance = absDistance
      }
    }

    this.snapshot.plane = nearestPlane
    this.updateCachedIndexProjection()
    const projection = this.snapshot.projection
    if (nearestPlane === null || projection === null) {
      return SpecsInteractionModule.FieldState.FarField
    }
    if (projection.isInBehindZone) {
      return SpecsInteractionModule.FieldState.BehindNearField
    }
    const physicalThreshold =
      this.snapshot.state === SpecsInteractionModule.FieldState.Physical
        ? nearestPlane.physicalZoneExitDepth
        : nearestPlane.physicalZoneDepth
    return projection.distance >= 0 && projection.distance <= physicalThreshold
      ? SpecsInteractionModule.FieldState.Physical
      : SpecsInteractionModule.FieldState.NearField
  }

  private containsPlane(planes: readonly InteractionPlane[], target: InteractionPlane): boolean {
    for (let i = 0; i < planes.length; i++) {
      if (planes[i] === target) {
        return true
      }
    }
    return false
  }

  private applyModeExitDebounce(
    rawMode: SpecsInteractionModule.FieldState,
    previousPlane: InteractionPlane | null,
    previousProjection: ZoneProjection | null
  ): SpecsInteractionModule.FieldState {
    const currentMode = this.transition.isActive ? this.transition.toMode : this.snapshot.state
    const currentEngagement = this.engagementLevel(currentMode)
    const rawEngagement = this.engagementLevel(rawMode)

    if (rawMode === currentMode) {
      this.clearExitDebounce()
      return currentMode
    }
    if (rawEngagement > currentEngagement) {
      this.clearExitDebounce()
      return rawMode
    }

    if (!this.exitDebounce.isPending || this.exitDebounce.targetMode !== rawMode) {
      this.exitDebounce.isPending = true
      this.exitDebounce.targetMode = rawMode
      this.exitDebounce.startTime = this.now()
      this.exitDebounce.cachedPlane = previousPlane
      this.exitDebounce.cachedProjection = previousProjection
      return currentMode
    }
    if (this.now() - this.exitDebounce.startTime >= MODE_EXIT_DEBOUNCE_DURATION_SEC) {
      this.exitDebounce.isPending = false
      return rawMode
    }
    return currentMode
  }

  private clearExitDebounce(): void {
    if (!this.exitDebounce.isPending) {
      return
    }
    this.exitDebounce.isPending = false
    this.exitDebounce.cachedPlane = null
    this.exitDebounce.cachedProjection = null
  }

  private setFieldState(newState: SpecsInteractionModule.FieldState): void {
    const effectiveCurrent = this.transition.isActive ? this.transition.toMode : this.snapshot.state
    if (effectiveCurrent === newState) {
      return
    }
    if (this.transition.isActive) {
      if (newState === this.transition.fromMode) {
        const oldFrom = this.transition.fromMode
        this.transition.fromMode = this.transition.toMode
        this.transition.toMode = oldFrom
        const progress = Math.min(1, (this.now() - this.transition.startTime) / MODE_TRANSITION_TOTAL_DURATION_SEC)
        this.transition.startTime = this.now() - (1 - progress) * MODE_TRANSITION_TOTAL_DURATION_SEC
        return
      }
      this.transition.toMode = newState
      return
    }
    if (this.needsAnimatedTransition(this.snapshot.state, newState)) {
      this.transition.isActive = true
      this.transition.startTime = this.now()
      this.transition.fromMode = this.snapshot.state
      this.transition.toMode = newState
      if (
        this.snapshot.state !== SpecsInteractionModule.FieldState.FarField &&
        newState === SpecsInteractionModule.FieldState.FarField &&
        this.transition.cachedPlane === null
      ) {
        this.transition.cachedPlane = this.snapshot.plane
        this.transition.cachedProjection = this.snapshot.projection
      }
      return
    }
    this.snapshot.state = newState
  }

  private needsAnimatedTransition(
    from: SpecsInteractionModule.FieldState,
    to: SpecsInteractionModule.FieldState
  ): boolean {
    if (from === to) {
      return false
    }
    if (
      (from === SpecsInteractionModule.FieldState.FarField && to === SpecsInteractionModule.FieldState.NearField) ||
      (from === SpecsInteractionModule.FieldState.NearField && to === SpecsInteractionModule.FieldState.FarField)
    ) {
      return true
    }
    if (
      (from === SpecsInteractionModule.FieldState.NearField &&
        to === SpecsInteractionModule.FieldState.BehindNearField) ||
      (from === SpecsInteractionModule.FieldState.BehindNearField && to === SpecsInteractionModule.FieldState.NearField)
    ) {
      return true
    }
    if (
      from === SpecsInteractionModule.FieldState.FarField &&
      (to === SpecsInteractionModule.FieldState.Physical || to === SpecsInteractionModule.FieldState.BehindNearField)
    ) {
      return true
    }
    return (
      (from === SpecsInteractionModule.FieldState.Physical ||
        from === SpecsInteractionModule.FieldState.BehindNearField) &&
      to === SpecsInteractionModule.FieldState.FarField
    )
  }

  private engagementLevel(state: SpecsInteractionModule.FieldState): number {
    switch (state) {
      case SpecsInteractionModule.FieldState.FarField:
        return 0
      case SpecsInteractionModule.FieldState.NearField:
      case SpecsInteractionModule.FieldState.BehindNearField:
        return 1
      case SpecsInteractionModule.FieldState.Physical:
        return 2
      default:
        return 0
    }
  }
}

/** @internal */
type HandFieldControllerConfig = {
  hand: HandType
  planeLookup: (sceneObject: SceneObject) => InteractionPlane | null
  indexTip: () => vec3 | null
  farFieldRay: () => RaycastInfo | null
  nearbyPlanes: () => readonly InteractionPlane[]
  inFoV: (point: vec3) => boolean
  now?: () => number
}

type HandFieldControllerDependencies = {
  createReadback(hand: HandType, planeLookup: (sceneObject: SceneObject) => InteractionPlane | null): HandFieldReadback
}

const DEFAULT_DEPENDENCIES: HandFieldControllerDependencies = {
  createReadback: (hand, planeLookup) => new HandFieldReadback(hand, planeLookup)
}

/** @internal Creates one field implementation fixed to the Lens's interaction runtime profile. */
export function createHandFieldController(
  profile: InteractionRuntimeProfile,
  config: HandFieldControllerConfig,
  dependencies: Partial<HandFieldControllerDependencies> = {}
): HandFieldController {
  const resolvedDependencies = {...DEFAULT_DEPENDENCIES, ...dependencies}
  switch (profile.kind) {
    case "specs":
      return new ModuleHandFieldController(
        resolvedDependencies.createReadback(config.hand, config.planeLookup),
        config.indexTip
      )
    case "preview":
      return new UnavailableHandFieldController()
    case "legacy":
      return new LegacyHandFieldController({
        indexTip: config.indexTip,
        farFieldRay: config.farFieldRay,
        nearbyPlanes: config.nearbyPlanes,
        inFoV: config.inFoV,
        now: config.now
      })
  }
}
