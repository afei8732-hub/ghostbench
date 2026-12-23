import {HandType} from "../../Providers/HandInputData/HandType"
import {InteractorRegistry, interactorRegistry} from "./InteractorRegistry"

/** @internal */
export type HandCursorSnapshot = {
  readonly cursor: Pick<SpecsInteractionModule.Cursor, "position" | "opacity" | "isTracked">
  readonly ray: Pick<SpecsInteractionModule.TargetingRay, "origin" | "isTracked">
}

/**
 * Copies one hand's SpecsInteractionModule cursor and targeting ray into owned, reused storage.
 * Module wrappers are refreshed in place on every read, so consumers must not retain their
 * vectors directly. Call {@link refresh} from the visual's LateUpdate path to consume the
 * freshest client snapshot available to that script phase.
 *
 * @internal
 */
export class HandCursorReadback {
  private readonly snapshot = {
    cursor: {position: vec3.zero(), opacity: 0, isTracked: false},
    ray: {
      origin: vec3.zero(),
      isTracked: false
    }
  }

  constructor(
    private readonly hand: HandType,
    private readonly registry: InteractorRegistry = interactorRegistry()
  ) {}

  /**
   * Refreshes and returns the same snapshot object. Cursor state is always refreshed because it
   * backs SIK's cursor APIs and visibility events. Targeting-ray state is fetched only when the
   * caller will render a ray; otherwise the reused ray snapshot is cleared.
   */
  refresh(includeRay: boolean): HandCursorSnapshot {
    const interactor = this.registry.interactorFor(this.hand)
    if (interactor === null) {
      this.clearCursor()
      this.clearRay()
      return this.snapshot
    }

    const cursor = interactor.getCursor()
    if (cursor === null || cursor === undefined || !cursor.isTracked) {
      this.clearCursor()
      this.clearRay()
      return this.snapshot
    }

    const cursorPosition = this.snapshot.cursor.position
    const moduleCursorPosition = cursor.position
    cursorPosition.copyFrom(moduleCursorPosition)
    this.snapshot.cursor.opacity = cursor.opacity
    this.snapshot.cursor.isTracked = true

    if (!includeRay) {
      this.clearRay()
      return this.snapshot
    }

    const ray = interactor.getTargetingRay()
    if (ray === null || ray === undefined || !ray.isTracked) {
      this.clearRay()
      return this.snapshot
    }

    const rayOrigin = this.snapshot.ray.origin
    const moduleRayOrigin = ray.origin
    rayOrigin.copyFrom(moduleRayOrigin)
    this.snapshot.ray.isTracked = true
    return this.snapshot
  }

  private clearCursor(): void {
    const cursor = this.snapshot.cursor
    if (cursor.isTracked) {
      cursor.position.fill(0)
    }
    cursor.opacity = 0
    cursor.isTracked = false
  }

  private clearRay(): void {
    const ray = this.snapshot.ray
    if (ray.isTracked) {
      ray.origin.fill(0)
    }
    ray.isTracked = false
  }
}
