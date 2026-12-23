import {Interactable} from "../../Components/Interaction/Interactable/Interactable"
import {InteractionManager} from "../../Core/InteractionManager/InteractionManager"
import {TargetingMode} from "../../Core/Interactor/Interactor"
import CameraProvider from "../CameraProvider/CameraProvider"
import WorldCameraFinderProvider from "../CameraProvider/WorldCameraFinderProvider"

/** Raw cast fields shared by the module and legacy physics query backends. */
export type InteractionCastHitData = Pick<
  SpecsInteractionModule.CastHit,
  "collider" | "distance" | "normal" | "position" | "t" | "triangle"
>

/**
 * Backend-neutral cast snapshot attached to an Interactable that IK successfully resolved from a
 * live collider.
 *
 * This deliberately is not a Physics {@link RayCastHit}: module and synthetic Direct hits are not
 * Physics ScriptObjects, so they do not expose `skipRemaining` or ScriptObject identity methods.
 */
export type InteractableHitData = Omit<InteractionCastHitData, "collider"> & {
  readonly collider: ColliderComponent
}

/** A qualifying raycast hit paired with its resolved Interactable, before the (expensive) hit-info is built. */
type RayCastCandidate = {interactable: Interactable; hit: InteractableHitData}

function hasLiveCollider(hit: InteractionCastHitData): hit is InteractableHitData {
  return hit.collider !== null && !isNull(hit.collider)
}

export type InteractableHitInfo = {
  /**
   * The {@link Interactable} that was hit
   */
  interactable: Interactable
  /**
   * The {@link vec3} representing the hit position relative to the Interactable's local space.
   */
  localHitPosition: vec3
  /** Cast data for the detected hit. The collider is live when IK resolves the hit. */
  hit: InteractableHitData
  /**
   * The {@link TargetingMode} that resulted in this collision
   */
  targetMode: TargetingMode
}

/**
 * Base class for all target providers
 */
export default abstract class TargetProvider {
  abstract readonly targetingMode: TargetingMode

  protected camera = WorldCameraFinderProvider.getInstance()

  protected interactionManager = InteractionManager.getInstance()

  protected _currentInteractableHitInfo: InteractableHitInfo | null = null

  private _currentInteractableSet: Set<Interactable> = new Set()

  // Cached bound function to avoid per-call .bind() allocation in getInteractableHitFromRayCast
  private boundGetInteractableByCollider = this.interactionManager.getInteractableByCollider.bind(
    this.interactionManager
  )

  /**
   * @returns origin position in world space
   */
  abstract get startPoint(): vec3

  /**
   * @returns end position in world space
   */
  abstract get endPoint(): vec3

  /**
   * @returns the hit information {@link InteractableHitInfo} for the current interactable or null if there was no hit
   */
  get currentInteractableHitInfo(): InteractableHitInfo | null {
    return this._currentInteractableHitInfo
  }

  /**
   * Set the _currentInteractableHitInfo to null, used when an Interactable is deleted from Lens Studio, to keep state in sync
   */
  clearCurrentInteractableHitInfo(): void {
    this._currentInteractableHitInfo = null
    this._currentInteractableSet.clear()
  }

  /**
   * @returns whether the provider has found a target or not
   */
  hasTarget(): boolean {
    return this._currentInteractableHitInfo !== null
  }

  /**
   * @returns whether the TargetProvider is intersecting with the Interactable
   */
  isHoveringInteractable(interactable: Interactable): boolean {
    return this._currentInteractableSet.has(interactable)
  }

  get currentInteractableSet(): Set<Interactable> {
    return this._currentInteractableSet
  }

  protected updateCurrentInteractableSet(hits: InteractionCastHitData[]): void {
    this._currentInteractableSet.clear()
    for (const hit of hits) {
      if (!hasLiveCollider(hit)) {
        continue
      }
      const interactable = this.interactionManager.getInteractableByCollider(hit.collider)
      if (interactable !== null && (interactable.targetingMode & this.targetingMode) !== 0) {
        this._currentInteractableSet.add(interactable)
      }
    }
  }

  protected deleteFromCurrentInteractableSet(interactable: Interactable | null): void {
    if (interactable !== null) {
      this._currentInteractableSet.delete(interactable)
    }
  }

  /**
   * Recomputes the target
   */
  abstract update(): void

  /** Destroys the provider */
  abstract destroy(): void

  /**
   * @param hits - deferred interaction-query hits
   * @param targetingMode  - targeting mode used to filter hits
   * @param getInteractableByCollider - function that is used to get the interactable associated to the collider
   * (to enable the method to be static)
   * @param offset - offset value that defines if the raycast was offset from the start point
   * @param camera - camera used to verify FoV
   * @param allowOutOfFovInteraction - whether interactions that are out of the camera's field of view are allowed
   * @returns the hit corresponding to the target from the list of hits
   */
  static getInteractableHitFromRayCast(
    hits: InteractionCastHitData[],
    targetingMode: TargetingMode,
    getInteractableByCollider: (collider: ColliderComponent) => Interactable | null,
    offset = 0,
    camera: CameraProvider | null = null,
    allowOutOfFovInteraction = false
  ): InteractableHitInfo | null {
    // Pass 1: collect qualifying (interactable, hit) candidates only. The full InteractableHitInfo — incl. the
    // costly getInvertedWorldTransform + multiplyPoint — is built for the winner in pass 2, not for every hit.
    const candidates: RayCastCandidate[] = []
    for (const hit of hits) {
      if (!hasLiveCollider(hit)) {
        continue
      }
      if (!allowOutOfFovInteraction && camera !== null && !camera.inFoV(hit.position)) {
        continue
      }

      const interactable = getInteractableByCollider(hit.collider)

      if (interactable !== null && (interactable.targetingMode & targetingMode) !== 0) {
        candidates.push({interactable, hit})
      }
    }

    // Pass 2: pick the nearest, most-deeply-nested candidate, then build the hit-info for it alone.
    const winner = TargetProvider.getNearestDeeplyNestedCandidate(candidates)
    if (winner === null) {
      return null
    }

    return {
      interactable: winner.interactable,
      localHitPosition: winner.interactable.sceneObject
        .getTransform()
        .getInvertedWorldTransform()
        .multiplyPoint(winner.hit.position),
      hit: {
        collider: winner.hit.collider,
        distance: winner.hit.distance + offset,
        normal: winner.hit.normal,
        position: winner.hit.position,
        t: winner.hit.t,
        triangle: winner.hit.triangle
      },
      targetMode: targetingMode
    }
  }

  /**
   * Selects the winning candidate (nearest by targetingPriority, then distance, then most deeply nested) from
   * raw (interactable, hit) pairs, so no per-hit InteractableHitInfo is allocated.
   */
  private static getNearestDeeplyNestedCandidate(candidates: RayCastCandidate[]): RayCastCandidate | null {
    candidates.sort((a, b) => {
      const priorityDiff = (b.interactable.targetingPriority ?? 0) - (a.interactable.targetingPriority ?? 0)
      if (priorityDiff !== 0) {
        return priorityDiff
      }
      return a.hit.distance - b.hit.distance
    })

    let winner: RayCastCandidate | null = null
    for (const candidate of candidates) {
      // Strict descendant only: a mesh's back face is a second hit on the same SceneObject, and it sorts last.
      if (winner === null || candidate.interactable.sceneObject.isDescendantOf(winner.interactable.sceneObject)) {
        winner = candidate
      }
    }

    return winner
  }

  /**
   * The nearest deeply nested interactable, is the latest descendant of a list of
   * interactables, when they are ordered by distance.
   * @param hitInfos - list of hits
   * @returns - the most deeply nested interactable of the nearest interactable
   */
  static getNearestDeeplyNestedInteractable(hitInfos: InteractableHitInfo[]): InteractableHitInfo | null {
    hitInfos.sort((hitA, hitB) => {
      const priorityDiff = (hitB.interactable.targetingPriority ?? 0) - (hitA.interactable.targetingPriority ?? 0)
      if (priorityDiff !== 0) {
        return priorityDiff
      }
      return hitA.hit.distance - hitB.hit.distance
    })

    let targetHitInfo: InteractableHitInfo | null = null

    for (const currentHitInfo of hitInfos) {
      // Strict descendant only: a mesh's back face is a second hit on the same SceneObject, and it sorts last.
      if (
        targetHitInfo === null ||
        currentHitInfo.interactable.sceneObject.isDescendantOf(targetHitInfo.interactable.sceneObject)
      ) {
        targetHitInfo = currentHitInfo
      }
    }

    return targetHitInfo
  }

  protected getInteractableHitFromRayCast(
    hits: InteractionCastHitData[],
    offset = 0,
    allowOutOfFovInteraction = false
  ): InteractableHitInfo | null {
    return TargetProvider.getInteractableHitFromRayCast(
      hits,
      this.targetingMode,
      this.boundGetInteractableByCollider,
      offset,
      this.camera,
      allowOutOfFovInteraction
    )
  }
}
