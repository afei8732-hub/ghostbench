import {HandType} from "../../Providers/HandInputData/HandType"
import {InteractorRegistry, interactorRegistry} from "./InteractorRegistry"

/**
 * Stable object identity for one local source of field-lock desire.
 * @internal
 */
type FieldLockOwner = object

/**
 * Edge-triggered field-lock publication for one hand. SpecsInteractionModule field locks are set
 * once and unlocked once — they are not per-frame leases — and the module stores exactly one
 * claim per interactor, so all lock desires for a hand must funnel through one publisher. Owners
 * register their desire with {@link update} each frame, the effective desire is true while ANY
 * owner wants the lock, and `lockField`/`unlockField` publish only when the effective desire
 * CHANGES. (Two independent publishers would corrupt each other: one owner's unlock edge would
 * silently release another owner's held lock.)
 *
 * A module-session restart voids all locks with the old handles, so an active effective desire
 * is re-established exactly once on the fresh handle at rebind.
 *
 * A fresh handle is born unlocked, so an effective `false` never needs publication to a new
 * handle.
 *
 * @internal
 */
export class FieldLockPublisher {
  private readonly lockedOwners = new Set<FieldLockOwner>()
  /** Handle the state below was recorded against, or null when unbound/never seen. */
  private publishedTo: SpecsInteractionModule.Interactor | null = null
  private publishedState = false
  private reconciledBindingRevision: number

  constructor(
    private readonly hand: HandType,
    private readonly registry: InteractorRegistry = interactorRegistry()
  ) {
    this.reconciledBindingRevision = this.registry.bindingRevisionFor(this.hand)
    this.registry.onInteractorBound.add(({hand: boundHand}) => {
      if (boundHand === this.hand) {
        this.flush()
      }
    })
  }

  /**
   * Sets this owner's desired lock state for the frame; publishes only when the EFFECTIVE
   * desire (any owner true) changes. Owners are compared by identity.
   */
  update(owner: FieldLockOwner, locked: boolean): void {
    const ownerWasLocked = this.lockedOwners.has(owner)
    if (ownerWasLocked === locked) {
      const desired = this.lockedOwners.size > 0
      if (
        this.reconciledBindingRevision !== this.registry.bindingRevisionFor(this.hand) ||
        this.publishedState !== desired
      ) {
        this.flush()
      }
      return
    }

    const effectiveWasLocked = this.lockedOwners.size > 0
    if (locked) {
      this.lockedOwners.add(owner)
    } else {
      this.lockedOwners.delete(owner)
    }
    if (effectiveWasLocked !== this.lockedOwners.size > 0) {
      this.flush()
    }
  }

  /**
   * Withdraws an owner's desire entirely (e.g. the owning interactor was destroyed). Releases
   * the lock if that owner was the last one holding it.
   */
  removeOwner(owner: FieldLockOwner): void {
    this.update(owner, false)
  }

  private flush(): void {
    this.reconciledBindingRevision = this.registry.bindingRevisionFor(this.hand)
    const interactor = this.registry.peekInteractorFor(this.hand)
    if (interactor === null) {
      this.publishedTo = null // desire held; a later bind flushes
      return
    }
    if (this.publishedTo !== interactor) {
      // Unknown/fresh handle: its claim state is the default (unlocked).
      this.publishedTo = interactor
      this.publishedState = false
    }
    const desired = this.lockedOwners.size > 0
    if (this.publishedState === desired) {
      return
    }
    if (desired) {
      interactor.lockField()
    } else {
      interactor.unlockField()
    }
    this.publishedState = desired
  }
}

const _publishers = new Map<HandType, FieldLockPublisher>()

/**
 * Shared per-hand instance accessor; the instance is created lazily on first use.
 * @internal
 */
export function fieldLockPublisherFor(hand: HandType): FieldLockPublisher {
  let publisher = _publishers.get(hand)
  if (publisher === undefined) {
    publisher = new FieldLockPublisher(hand)
    _publishers.set(hand, publisher)
  }
  return publisher
}
