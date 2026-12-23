import TargetProvider, {
  InteractableHitInfo,
  InteractionCastHitData
} from "../../Providers/TargetProvider/TargetProvider"
import {createInteractionQuery, InteractionQuery} from "../SpecsInteraction/InteractionQuery"
import {interactionRuntime} from "../SpecsInteraction/InteractionRuntime"
import BaseInteractor from "./BaseInteractor"
import {TargetingMode} from "./Interactor"
import {RaycastInfo, RayProvider} from "./RayProvider"

/**
 * Configuration of the target provider, particularly how ray direction is calculated + maximum length via rayProvider/maxRayDistance.
 * Also allows for definition of when the provider should not update target (e.g. during a trigger) via shouldPreventTargetUpdate.
 */
export type MouseTargetProviderConfig = {
  rayProvider: RayProvider
  maxRayDistance: number
  shouldPreventTargetUpdate: () => boolean
}

/**
 * Target provider for MouseInteractor. Can target all Interactables regardless of their targetingMode.
 */
export default class MouseTargetProvider extends TargetProvider {
  readonly targetingMode: TargetingMode = TargetingMode.Indirect | TargetingMode.Direct | TargetingMode.Poke

  private readonly raySnapshot: RaycastInfo = {locus: vec3.zero(), direction: vec3.zero()}
  private currentRay: RaycastInfo | null = null
  private destroyed = false

  private _drawDebug = this.interactor.drawDebug

  constructor(
    private interactor: BaseInteractor,
    private config: MouseTargetProviderConfig,
    private readonly query: InteractionQuery = createInteractionQuery(interactionRuntime().getRuntimeProfile())
  ) {
    super()
    this._drawDebug = this.interactor.drawDebug
    this.query.setDebug(this._drawDebug)
  }

  /**
   * @inheritdoc
   */
  get startPoint(): vec3 {
    return this.currentRay?.locus ?? vec3.zero()
  }

  /**
   * @inheritdoc
   */
  get endPoint(): vec3 {
    return this.startPoint.add(this.direction.uniformScale(this.config.maxRayDistance))
  }

  /**
   * Returns the direction the mouse ray is pointing toward.
   */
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
    this.currentRay = null
    this.config.rayProvider.reset()
  }

  /** @inheritdoc */
  update(): void {
    if (this.destroyed) {
      return
    }
    if (!this.config.rayProvider.isAvailable()) {
      this.reset()
      this.updateTargetedItem(null)
      return
    }

    const ray = this.config.rayProvider.getRaycastInfo()
    if (ray !== null) {
      this.raySnapshot.locus.copyFrom(ray.locus)
      this.raySnapshot.direction.copyFrom(ray.direction)
      this.currentRay = this.raySnapshot
      this.mouseRayCast(this.raySnapshot)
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
  private mouseRayCast(ray: RaycastInfo) {
    // The generic selector applies IK's priority and distance rules regardless of backend order.
    this.query.rayCastAll(ray.locus, this.endPoint, this.onRayCast)
  }

  private readonly onRayCast = (hits: InteractionCastHitData[]): void => {
    if (this.destroyed) {
      return
    }
    this.updateCurrentInteractableSet(hits)

    const hitInfo = this.getInteractableHitFromRayCast(hits)

    this.updateTargetedItem(hitInfo)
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
