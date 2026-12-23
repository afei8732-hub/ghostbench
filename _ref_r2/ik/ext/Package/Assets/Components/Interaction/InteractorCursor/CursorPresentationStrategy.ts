import {InteractorInputType} from "../../../Core/Interactor/Interactor"
import {InteractionRuntimeProfile} from "../../../Core/SpecsInteraction/InteractionRuntime"
import {HandType} from "../../../Providers/HandInputData/HandType"

/** @internal */
type CursorPresentationKind = "module-hand" | "local"

/**
 * Selects the only cursor implementation an interactor may construct. Module presentation is
 * reserved for SpecsInteractionModule-backed hands; legacy hands, Preview, and non-hand inputs
 * render locally.
 *
 * @internal
 */
export function selectCursorPresentation(
  profile: InteractionRuntimeProfile,
  hand: HandType | null
): CursorPresentationKind {
  return profile.kind === "specs" && hand !== null ? "module-hand" : "local"
}

/**
 * Returns a module-addressable hand only for an unambiguous, exact hand input type.
 * @internal
 */
export function cursorHandForInput(inputType: InteractorInputType): HandType | null {
  switch (inputType) {
    case InteractorInputType.LeftHand:
      return "left"
    case InteractorInputType.RightHand:
      return "right"
    default:
      return null
  }
}

/**
 * Whether an input mask contains either hand, including ambiguous or combined masks.
 * @internal
 */
export function containsHandInput(inputType: InteractorInputType): boolean {
  return (inputType & InteractorInputType.BothHands) !== 0
}
