import type {InteractionPlane} from "../../Components/Interaction/InteractionPlane/InteractionPlane"
import {HandType} from "../../Providers/HandInputData/HandType"
import {InteractorRegistry, interactorRegistry} from "./InteractorRegistry"

/**
 * One coherent read of a hand's global field state and this Lens's engaged plane.
 * @internal
 */
type FieldSnapshot = {
  state: SpecsInteractionModule.FieldState
  plane: InteractionPlane | null
}

/**
 * Per-hand read-back over the SpecsInteractionModule interactor handle: the source of truth for
 * field state and engaged plane.
 *
 * SpecsInteractionModule `fieldState` is the displayed mode: the module resolves
 * zone membership, hysteresis, and exit debounce internally, keeps publishing the old mode
 * through a transition's fade-out, and flips exactly when its rendered visuals switch. Consumers
 * can therefore treat every observed mode change as taking effect immediately — no SIK-side
 * transition smoothing is needed or correct on top of it.
 *
 * Likewise `engagedPlane` already embeds the module's transition and debounce holds: during a
 * fade-out away from a plane it keeps reporting the held plane, so plane-relative reads stay
 * stable without caller-side caching.
 *
 * Reads while the hand is not in the roster return inert defaults: FarField and no plane.
 *
 * @internal
 */
export class HandFieldReadback {
  // Reused result object — snapshot() is a per-frame hot path and must not allocate.
  private readonly _snapshot: FieldSnapshot = {state: SpecsInteractionModule.FieldState.FarField, plane: null}

  constructor(
    private readonly hand: HandType,
    private readonly planeLookup: (sceneObject: SceneObject) => InteractionPlane | null,
    private readonly registry: InteractorRegistry = interactorRegistry()
  ) {}

  /**
   * One coherent read of this hand's field state. `fieldState` is global across concurrent
   * Lenses, while `engagedPlane` is visible only to the Lens that registered that plane. The two
   * values therefore remain independent: a foreign engagement preserves its non-FarField state
   * and resolves the local plane to null.
   *
   * Returns a reused object — read the fields, don't retain the reference.
   */
  snapshot(): FieldSnapshot {
    const snap = this._snapshot
    const handle = this.moduleInteractor()
    if (handle === null) {
      snap.state = SpecsInteractionModule.FieldState.FarField
      snap.plane = null
      return snap
    }
    let plane: InteractionPlane | null = null
    const host = handle.engagedPlane
    if (host !== null && host !== undefined && !isNull(host)) {
      plane = this.planeLookup(host)
    }
    snap.state = handle.fieldState
    snap.plane = plane
    return snap
  }

  private moduleInteractor(): SpecsInteractionModule.Interactor | null {
    return this.registry.interactorFor(this.hand)
  }
}
