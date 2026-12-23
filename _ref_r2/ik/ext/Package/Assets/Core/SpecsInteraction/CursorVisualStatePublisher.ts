import {HandType} from "../../Providers/HandInputData/HandType"
import type {InteractorRegistry} from "./InteractorRegistry"

/** @internal */
export type CursorVisualPublishState = Pick<
  SpecsInteractionModule.CursorVisualState,
  "mode" | "holdProgress" | "holdThresholdMs" | "secondaryTriggering" | "poking" | "nearField"
>

const resetState = (state: CursorVisualPublishState): void => {
  state.mode = SpecsInteractionModule.CursorVisualMode.Auto
  state.holdProgress = 0
  state.holdThresholdMs = 0
  state.secondaryTriggering = false
  state.poking = false
  state.nearField = false
}

const copyState = (target: CursorVisualPublishState, source: CursorVisualPublishState): void => {
  target.mode = source.mode
  target.holdProgress = source.holdProgress
  target.holdThresholdMs = source.holdThresholdMs
  target.secondaryTriggering = source.secondaryTriggering
  target.poking = source.poking
  target.nearField = source.nearField
}

const sameNumber = (a: number, b: number): boolean => a === b || (Number.isNaN(a) && Number.isNaN(b))

const sameState = (a: CursorVisualPublishState, b: CursorVisualPublishState): boolean =>
  a.mode === b.mode &&
  sameNumber(a.holdProgress, b.holdProgress) &&
  sameNumber(a.holdThresholdMs, b.holdThresholdMs) &&
  a.secondaryTriggering === b.secondaryTriggering &&
  a.poking === b.poking &&
  a.nearField === b.nearField

/**
 * Persistent, value-gated cursor visual publication for one SpecsInteractionModule hand. The
 * module retains non-default visual and hidden state until explicitly changed, so unchanged
 * values produce no writes. A fresh handle starts with default visuals and visible=true; active
 * non-default desires are reasserted once when the hand is rebound after a module-session
 * restart.
 *
 * @internal
 */
export class CursorVisualStatePublisher {
  private readonly desired: CursorVisualPublishState = {
    mode: SpecsInteractionModule.CursorVisualMode.Auto,
    holdProgress: 0,
    holdThresholdMs: 0,
    secondaryTriggering: false,
    poking: false,
    nearField: false
  }
  private readonly published: CursorVisualPublishState = {
    mode: SpecsInteractionModule.CursorVisualMode.Auto,
    holdProgress: 0,
    holdThresholdMs: 0,
    secondaryTriggering: false,
    poking: false,
    nearField: false
  }
  private moduleState: SpecsInteractionModule.CursorVisualState | null = null
  private desiredVisible = true
  private publishedVisible = true
  private publishedTo: SpecsInteractionModule.Interactor | null = null
  private reconciledBindingRevision: number
  private publicationPending = false
  private destroyed = false
  private readonly unsubscribeBound: () => void

  constructor(
    private readonly hand: HandType,
    private readonly registry: InteractorRegistry,
    private readonly stateFactory: () => SpecsInteractionModule.CursorVisualState = () =>
      new SpecsInteractionModule.CursorVisualState()
  ) {
    this.reconciledBindingRevision = this.registry.bindingRevisionFor(this.hand)
    this.unsubscribeBound = this.registry.onInteractorBound.add(({hand}) => {
      if (hand === this.hand) {
        this.flush()
      }
    })
  }

  /** Re-establishes visual claims after a rebind or a transient publication failure. */
  reconcile(): void {
    if (
      !this.destroyed &&
      (this.publicationPending || this.reconciledBindingRevision !== this.registry.bindingRevisionFor(this.hand))
    ) {
      this.flush()
    }
  }

  /** Snapshots and publishes visual state only when one scalar value changes. */
  publish(state: CursorVisualPublishState): void {
    if (this.destroyed) {
      return
    }
    copyState(this.desired, state)
    this.flush()
  }

  /** Sets the final composed visibility intent; fresh handles are visible by default. */
  setVisible(visible: boolean): void {
    if (this.destroyed) {
      return
    }
    this.desiredVisible = visible
    this.flush()
  }

  /**
   * Releases cursor-specific visual state while preserving SIK's hidden service baseline.
   * The publisher remains subscribed so the hidden intent is reasserted after a module restart.
   */
  resetToHidden(): void {
    if (this.destroyed) {
      return
    }
    resetState(this.desired)
    this.desiredVisible = false
    this.flush()
  }

  /** Clears this publisher's active claims and prevents later restart reassertion. */
  destroy(): void {
    if (this.destroyed) {
      return
    }
    resetState(this.desired)
    this.desiredVisible = true
    this.flush()
    this.destroyed = true
    this.unsubscribeBound()
  }

  private flush(): void {
    this.publicationPending = true
    this.reconciledBindingRevision = this.registry.bindingRevisionFor(this.hand)
    const interactor = this.registry.peekInteractorFor(this.hand)
    if (interactor === null) {
      this.publishedTo = null
      this.publicationPending = false
      return
    }
    if (this.publishedTo !== interactor) {
      this.publishedTo = interactor
      resetState(this.published)
      this.publishedVisible = true
    }

    if (!sameState(this.published, this.desired)) {
      this.writeModuleState(interactor)
      copyState(this.published, this.desired)
    }
    if (this.publishedVisible !== this.desiredVisible) {
      interactor.setCursorVisible(this.desiredVisible)
      this.publishedVisible = this.desiredVisible
    }
    this.publicationPending = false
  }

  private writeModuleState(interactor: SpecsInteractionModule.Interactor): void {
    let target = this.moduleState
    if (target === null) {
      target = this.stateFactory()
      this.moduleState = target
    }
    const source = this.desired
    target.mode = source.mode
    target.holdProgress = source.holdProgress
    target.holdThresholdMs = source.holdThresholdMs
    target.secondaryTriggering = source.secondaryTriggering
    target.poking = source.poking
    target.nearField = source.nearField
    interactor.setCursorVisualState(target)
  }
}
