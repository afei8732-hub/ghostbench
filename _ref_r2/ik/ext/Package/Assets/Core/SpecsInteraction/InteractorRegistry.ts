import {HandType} from "../../Providers/HandInputData/HandType"
import Event from "../../Utils/Event"
import NativeLogger from "../../Utils/NativeLogger"
import {CursorVisualStatePublisher} from "./CursorVisualStatePublisher"
import {interactionRuntime} from "./InteractionRuntime"

const TAG = "InteractorRegistry"

/**
 * How long a missing hand is considered a benign startup or restart race before the registry
 * reports it. A healthy module session publishes both hand interactors from session start
 * regardless of tracking. A module session that never publishes a handle also produces no removal
 * event, so the immediate empty-roster diagnostic cannot cover every partial or startup failure.
 */
const STARTUP_ROSTER_GRACE_SEC = 15

/** @internal */
type InteractorBinding = {
  hand: HandType
  interactor: SpecsInteractionModule.Interactor
}

/**
 * Owns the SpecsInteractionModule roster: binds `Interactor` object handles by hand. Interactors
 * whose kind is not a recognized hand are ignored.
 *
 * Claim layers subscribe to {@link onInteractorBound} and re-establish their claims on every
 * (re)bind. The registry owns the lifetime of each hand's cursor-visual publisher so its hidden
 * baseline exists independently of optional cursor components; claim state remains encapsulated
 * in the publisher.
 *
 * A module-session restart surfaces here as removal of every old handle, followed by adds
 * with FRESH handles carrying new ids — possibly only after a delay, once the next roster pull
 * succeeds. Handles are never reused across a session generation, so the registry needs no
 * generation awareness: correct add/remove handling covers restarts.
 *
 * @internal
 */
export class InteractorRegistry {
  private left: SpecsInteractionModule.Interactor | null = null
  private right: SpecsInteractionModule.Interactor | null = null
  private leftBindingRevision = 0
  private rightBindingRevision = 0
  private readonly cursorVisualPublishers: {
    left: CursorVisualStatePublisher
    right: CursorVisualStatePublisher
  }

  /** Fires on FIRST bind and on every REBIND (e.g. after a module-session restart). */
  readonly onInteractorBound = new Event<InteractorBinding>()

  /**
   * Fires when a bound hand's handle is removed from the roster. Tracking loss does NOT unbind —
   * the handle stays in the roster with `isTracked` flipping.
   */
  readonly onInteractorUnbound = new Event<{hand: HandType}>()

  private rosterEmptyLogged = false

  /** Per-hand startup/rebind grace. A healthy roster contains both hand handles. */
  private leftMissingSince: number | null = null
  private rightMissingSince: number | null = null

  constructor(
    module: SpecsInteractionModule,
    private readonly log: NativeLogger = new NativeLogger(TAG),
    private readonly isDevice: () => boolean = () => global.deviceInfoSystem.isSpectacles(),
    private readonly clock: () => number = () => getTime()
  ) {
    // Seed + subscribe in the SAME synchronous block: onInteractorAdded is future-only, so an
    // interactor connected before construction would otherwise never bind.
    const active = module.activeInteractors
    for (let i = 0; i < active.length; i++) {
      this.bind(active[i])
    }
    module.onInteractorAdded.add((interactor) => this.bind(interactor))
    module.onInteractorRemoved.add((interactor) => this.unbind(interactor))
    const now = this.clock()
    this.leftMissingSince = this.left === null ? now : null
    this.rightMissingSince = this.right === null ? now : null

    const leftCursorVisualPublisher = new CursorVisualStatePublisher("left", this)
    const rightCursorVisualPublisher = new CursorVisualStatePublisher("right", this)
    this.cursorVisualPublishers = {
      left: leftCursorVisualPublisher,
      right: rightCursorVisualPublisher
    }
    leftCursorVisualPublisher.resetToHidden()
    rightCursorVisualPublisher.resetToHidden()
  }

  /** The SpecsInteractionModule handle for a hand, or null while that hand is not in the roster. */
  interactorFor(hand: HandType): SpecsInteractionModule.Interactor | null {
    this.checkStartupHealth()
    return this.peekInteractorFor(hand)
  }

  /**
   * Internal roster lookup without startup diagnostics. Claim publishers use this from roster
   * callbacks so a late bind cannot diagnose the other hand while the roster is still arriving.
   */
  peekInteractorFor(hand: HandType): SpecsInteractionModule.Interactor | null {
    return hand === "left" ? this.left : this.right
  }

  /**
   * Local revision of a hand's roster slot. Claim publishers use this to detect a bind or unbind
   * even if an earlier event listener threw before their listener ran.
   */
  bindingRevisionFor(hand: HandType): number {
    return hand === "left" ? this.leftBindingRevision : this.rightBindingRevision
  }

  /** Shared cursor presentation owner for this registry's module-backed hand. */
  cursorVisualStatePublisherFor(hand: HandType): CursorVisualStatePublisher {
    return this.cursorVisualPublishers[hand]
  }

  /**
   * Per-hand grace diagnostic, checked lazily on reads. Each missing-hand episode is reported at
   * most once; a later bind and removal starts a fresh grace window.
   */
  private checkStartupHealth(): void {
    // The clock crosses the script/runtime boundary. Once both hands are present (or the current
    // missing-hand episode has already been reported), ordinary handle reads stay entirely local.
    if (this.leftMissingSince === null && this.rightMissingSince === null) {
      return
    }
    const now = this.clock()
    let missing = ""
    if (this.leftMissingSince !== null && now - this.leftMissingSince >= STARTUP_ROSTER_GRACE_SEC) {
      missing = "left"
      this.leftMissingSince = null
    }
    if (this.rightMissingSince !== null && now - this.rightMissingSince >= STARTUP_ROSTER_GRACE_SEC) {
      missing += missing.length === 0 ? "right" : " and right"
      this.rightMissingSince = null
    }
    if (missing.length > 0 && this.isDevice()) {
      const noun = missing.indexOf(" and ") >= 0 ? "hands" : "hand"
      this.log.e(
        `SpecsInteractionModule roster is still missing ${missing} ${noun} after ${STARTUP_ROSTER_GRACE_SEC}s. ` +
          "The missing hand cannot interact until SpecsInteractionModule publishes its interactor."
      )
    }
  }

  private handFor(interactor: SpecsInteractionModule.Interactor): HandType | null {
    if (interactor.kind === SpecsInteractionModule.InteractorKind.LeftHand) {
      return "left"
    }
    if (interactor.kind === SpecsInteractionModule.InteractorKind.RightHand) {
      return "right"
    }
    return null
  }

  private bind(interactor: SpecsInteractionModule.Interactor): void {
    const hand = this.handFor(interactor)
    if (hand === null) {
      return
    }
    // Read the slot directly: the public accessor carries the startup diagnostic, and a first
    // bind arriving after the grace window must not fire it on the way in.
    const current = hand === "left" ? this.left : this.right
    if (current !== null && current.id === interactor.id) {
      return // duplicate announcement of the bound handle — idempotent
    }
    // Commit state BEFORE notifying: a subscriber that throws (Event.invoke is unguarded) must
    // never leave the registry with an unassigned slot, and subscribers may read interactorFor()
    // from inside the callback.
    if (hand === "left") {
      this.left = interactor
      this.leftBindingRevision++
    } else {
      this.right = interactor
      this.rightBindingRevision++
    }
    this.rosterEmptyLogged = false // a live hand re-arms the roster-empty diagnostic
    if (hand === "left") {
      this.leftMissingSince = null
      if (this.right === null && this.rightMissingSince === null) {
        this.rightMissingSince = this.clock()
      }
    } else {
      this.rightMissingSince = null
      if (this.left === null && this.leftMissingSince === null) {
        this.leftMissingSince = this.clock()
      }
    }
    this.onInteractorBound.invoke({hand, interactor})
  }

  private unbind(interactor: SpecsInteractionModule.Interactor): void {
    const hand = this.handFor(interactor)
    if (hand === null) {
      return
    }
    // Direct slot read for the same reason as bind(): roster mutation must not run diagnostics.
    const current = hand === "left" ? this.left : this.right
    if (current === null || current.id !== interactor.id) {
      return // stale or unknown handle — the live binding (if any) survives
    }
    // Clear BEFORE notifying (same reasoning as bind): subscribers reading interactorFor() from
    // inside the callback must see the post-removal state.
    if (hand === "left") {
      this.left = null
      this.leftBindingRevision++
      this.leftMissingSince = this.clock()
    } else {
      this.right = null
      this.rightBindingRevision++
      this.rightMissingSince = this.clock()
    }
    if (this.left === null && this.right === null && !this.rosterEmptyLogged && this.isDevice()) {
      this.rosterEmptyLogged = true
      this.leftMissingSince = null
      this.rightMissingSince = null
      this.log.e(
        "SpecsInteractionModule roster is empty on Spectacles. Hands cannot interact until the " +
          "module publishes new hand interactors. This can occur briefly while the module restarts."
      )
    }
    this.onInteractorUnbound.invoke({hand})
  }
}

let _instance: InteractorRegistry | null = null

/**
 * Shared instance accessor; the instance is created lazily on first use.
 * @internal
 */
export function interactorRegistry(): InteractorRegistry {
  if (_instance === null) {
    const profile = interactionRuntime().getRuntimeProfile()
    if (profile.kind !== "specs") {
      throw new Error(
        "SpecsInteractionModule hand interactors are unavailable outside the SpecsInteractionModule runtime."
      )
    }
    _instance = new InteractorRegistry(profile.module)
  }
  return _instance
}
