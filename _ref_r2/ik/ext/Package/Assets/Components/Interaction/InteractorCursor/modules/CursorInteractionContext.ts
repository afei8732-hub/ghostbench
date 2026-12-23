import {Interactable} from "../../Interactable/Interactable"

export type DirectHitRecord = {
  interactable: Interactable
  position: vec3
}

/**
 * Holds short-lived state shared across CursorViewModel state-machine handlers:
 * the currently manipulated interactable and its locked-in local-space hit point.
 */
export class CursorInteractionContext {
  manipulationInteractable: Interactable | null = null
  manipulationHitLocal: vec3 | null = null

  get manipulatedInteractable(): Interactable | null {
    return this.manipulationInteractable
  }

  startManipulation(directHit: DirectHitRecord): void {
    const interactable = directHit.interactable
    if (isNull(interactable) || isNull(interactable.sceneObject)) {
      this.endManipulation()
      return
    }
    const t = interactable.sceneObject.getTransform()
    this.manipulationInteractable = interactable
    this.manipulationHitLocal = t.getWorldTransform().inverse().multiplyPoint(directHit.position)
  }

  endManipulation(): void {
    this.manipulationInteractable = null
    this.manipulationHitLocal = null
  }

  updateManipulation(): vec3 | null {
    const interactable = this.manipulationInteractable
    if (interactable === null || this.manipulationHitLocal === null) {
      return null
    }
    if (isNull(interactable) || isNull(interactable.sceneObject)) {
      this.endManipulation()
      return null
    }
    const t = interactable.sceneObject.getTransform()
    return t.getWorldTransform().multiplyPoint(this.manipulationHitLocal)
  }
}
