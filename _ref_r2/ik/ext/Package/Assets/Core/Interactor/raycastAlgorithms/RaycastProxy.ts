import {BaseHand} from "../../../Providers/HandInputData/BaseHand"
import {HandType} from "../../../Providers/HandInputData/HandType"
import {FrameCache} from "../../../Utils/FrameCache"
import {InteractorRegistry, interactorRegistry} from "../../SpecsInteraction/InteractorRegistry"
import {RaycastInfo} from "../RayProvider"

/**
 * RaycastProxy forwards the targeting ray published by SpecsInteractionModule for this hand's
 * SpecsInteractionModule interactor (resolved to render time when read).
 *
 * Returns null while the ray is unavailable: hand unbound, or the module's intent detector has
 * vetoed targeting (published as `isTracked=false` on the ray — the module intent gate).
 *
 * The SpecsInteractionModule read runs at most once per frame: availability checks and the ray
 * read share one cached copy, so both see identical values (each module read re-projects to the
 * read time and would otherwise differ slightly within a frame).
 */
export default class RaycastProxy {
  private readonly registryHand: HandType

  // SpecsInteractionModule TargetingRay is one shared wrapper per interactor handle, refreshed in
  // place on every getTargetingRay() call — including calls made elsewhere in IK for the same
  // hand.
  // Copy the values out so a later same-hand read can't mutate this proxy's result mid-frame.
  // Scratch vecs are owned + reused.
  private readonly _locus = new vec3(0, 0, 0)
  private readonly _direction = new vec3(0, 0, 1)
  private readonly _scratchRay: RaycastInfo = {locus: this._locus, direction: this._direction}

  private readonly cachedReadRay: () => RaycastInfo | null
  private readonly frameCache = FrameCache.getInstance()
  private readonly cacheKey: string

  constructor(
    hand: BaseHand,
    private readonly registry: InteractorRegistry = interactorRegistry()
  ) {
    this.registryHand = hand.handType
    // Each proxy owns its cache registration. Multiple same-hand interactors can coexist while
    // prefabs overlap during replacement, so a hand-only key would make one proxy retain or
    // remove another proxy's closure.
    this.cacheKey = this.frameCache.createUniqueKey(`RaycastProxy_${this.registryHand}_ray`)
    this.cachedReadRay = this.frameCache.wrap(this.cacheKey, () => this.readRay())
  }

  /** True when the module ray exists and is tracked (targeting intent granted). */
  isTargetingRayAvailable(): boolean {
    return this.cachedReadRay() !== null
  }

  /**
   * The SpecsInteractionModule targeting ray for this hand, or null when unavailable this frame.
   * The returned locus/direction are proxy-owned scratch values — read, don't retain.
   */
  getRay(): RaycastInfo | null {
    return this.cachedReadRay()
  }

  /** Releases the per-frame cache registration owned by this proxy. */
  destroy(): void {
    this.frameCache.remove(this.cacheKey)
  }

  private readRay(): RaycastInfo | null {
    const ray = this.registry.interactorFor(this.registryHand)?.getTargetingRay()
    if (ray === null || ray === undefined || !ray.isTracked) {
      return null
    }
    this._locus.copyFrom(ray.origin)
    this._direction.copyFrom(ray.direction)
    return this._scratchRay
  }
}
