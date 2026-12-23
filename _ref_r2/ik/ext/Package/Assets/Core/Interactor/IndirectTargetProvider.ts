import TargetProvider, {
  InteractableHitInfo,
  InteractionCastHitData
} from "../../Providers/TargetProvider/TargetProvider"
import {createInteractionQuery, InteractionQuery} from "../SpecsInteraction/InteractionQuery"
import {interactionRuntime} from "../SpecsInteraction/InteractionRuntime"
import {RaycastInfo, RayProvider} from "./RayProvider"

import BaseInteractor from "./BaseInteractor"
import {TargetingMode} from "./Interactor"

export type IndirectTargetProviderConfig = {
  rayProvider: RayProvider
  maxRayDistance: number
  shouldPreventTargetUpdate: () => boolean
}

/**
 * This class provides indirect targeting functionality using raycasting. It extends the TargetProvider class and uses a configuration object for initialization.
 */
export default class IndirectTargetProvider extends TargetProvider {
  readonly targetingMode: TargetingMode = TargetingMode.Indirect

  private readonly raySnapshot: RaycastInfo = {locus: vec3.zero(), direction: vec3.zero()}
  private currentRay: RaycastInfo | null = null
  private destroyed = false
  // Both query backends resolve before the next Update. The shared callback can therefore reject
  // every result queued before reset without allocating a closure for each cast.
  private readonly castState = {generation: 0, pendingGeneration: -1}

  private _drawDebug = this.interactor.drawDebug

  constructor(
    private interactor: BaseInteractor,
    private config: IndirectTargetProviderConfig,
    private readonly query: InteractionQuery = createInteractionQuery(interactionRuntime().getRuntimeProfile())
  ) {
    super()
    this._drawDebug = this.interactor.drawDebug
    this.query.setDebug(this._drawDebug)
  }

  get startPoint(): vec3 {
    return this.currentRay?.locus ?? vec3.zero()
  }

  get endPoint(): vec3 {
    return this.startPoint.add(this.direction.uniformScale(this.config.maxRayDistance))
  }

  get direction(): vec3 {
    return this.currentRay?.direction ?? vec3.zero()
  }

  get maxRayDistance(): number {
    return this.config.maxRayDistance
  }

  set maxRayDistance(value: number) {
    this.config.maxRayDistance = value
  }

  set drawDebug(debug: boolean) {
    this._drawDebug = debug
    this.query.setDebug(debug)
  }

  get drawDebug(): boolean {
    return this._drawDebug
  }

  /**
   * Can be used to reset inner states
   * Should be called when the hand is not tracked or targeting is blocked
   */
  reset(): void {
    this.castState.generation++
    this.currentRay = null
    this.config.rayProvider.reset()
    this.clearCurrentInteractableHitInfo()
  }

  /** @inheritdoc */
  update(): void {
    if (this.destroyed) {
      return
    }
    if (!this.config.rayProvider.isAvailable()) {
      this.reset()
      return
    }

    const ray = this.config.rayProvider.getRaycastInfo()
    if (ray !== null) {
      this.raySnapshot.locus.copyFrom(ray.locus)
      this.raySnapshot.direction.copyFrom(ray.direction)
      this.currentRay = this.raySnapshot
      this.indirectRayCast(this.raySnapshot)
    } else {
      this.currentRay = null
    }
  }

  /** @inheritdoc */
  destroy(): void {
    if (this.destroyed) {
      return
    }
    this.destroyed = true
    this.currentRay = null
    this.query.destroy()
  }

  /**
   * Uses a ray cast to detect items in the direct path
   */
  private indirectRayCast(ray: RaycastInfo) {
    const end = ray.direction.uniformScale(this.config.maxRayDistance)
    end.addInPlace(ray.locus)

    // Query backends may use different result ordering, so the generic selector applies IK's
    // priority and distance rules. Both backends deliver in the same deferred window.
    this.castState.pendingGeneration = this.castState.generation
    this.query.rayCastAll(ray.locus, end, this.onRayCast)
  }

  private readonly onRayCast = (hits: InteractionCastHitData[]): void => {
    if (this.destroyed || this.castState.pendingGeneration !== this.castState.generation) {
      return
    }
    this.updateCurrentInteractableSet(hits)
    this.updateTargetedItem(this.getInteractableHitFromRayCast(hits))
  }

  private updateTargetedItem(hitInfo: InteractableHitInfo | null): void {
    /*
     * We check if the new target is the same, we always update the hit data with the new
     * value
     */
    if (
      hitInfo !== null &&
      this.currentInteractableHitInfo !== null &&
      this.currentInteractableHitInfo.interactable === hitInfo.interactable
    ) {
      this.currentInteractableHitInfo.hit = hitInfo.hit
    }

    // If we shouldn't update the target, we return early
    if (this.config.shouldPreventTargetUpdate()) {
      return
    }

    this._currentInteractableHitInfo = hitInfo
  }
}
