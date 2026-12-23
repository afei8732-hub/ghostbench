import {HandType} from "../../Providers/HandInputData/HandType"
import {LensConfig} from "../../Utils/LensConfig"
import NativeLogger from "../../Utils/NativeLogger"
import type {IUpdateDispatcher} from "../../Utils/UpdateDispatcher"
import {InteractorRegistry, interactorRegistry} from "./InteractorRegistry"

const TAG = "CursorLockArbiter"
const CURSOR_LOCK_LEASE_FINALIZER_PRIORITY = 0

/**
 * Higher-priority cursor claims preempt lower-priority claims for the same hand.
 * @internal
 */
export enum CursorLockPriority {
  Trigger = 100,
  Override = 200
}

/** @internal */
type CursorLockIntent =
  | {kind: "position"; position: vec3}
  | {kind: "plane"; origin: vec3; normal: vec3; fallback: vec3}
  | {kind: "collider"; collider: ColliderComponent; worldPosition: vec3}

/**
 * Stable object identity for one local source of cursor-lock intent.
 * @internal
 */
type CursorLockOwner = object

type IntentKind = CursorLockIntent["kind"]

type ClaimSlot = {
  active: boolean
  renewedThisFrame: boolean
  priority: number
  kind: IntentKind
  collider: ColliderComponent | null
  position: vec3
  origin: vec3
  normal: vec3
  fallback: vec3
}

function createSlot(): ClaimSlot {
  return {
    active: false,
    renewedThisFrame: false,
    priority: 0,
    kind: "position",
    collider: null,
    position: vec3.zero(),
    origin: vec3.zero(),
    normal: vec3.zero(),
    fallback: vec3.zero()
  }
}

/**
 * Resolves all cursor-lock claims for one hand into the single claim accepted by
 * SpecsInteractionModule. Active owners renew their claims once per frame, the highest priority
 * wins, and same-priority ties preserve the first source registered with the arbiter. A claim that
 * is not renewed expires at the end of the next LateUpdate, preventing a missed cleanup path from
 * leaving a permanent module lock. Explicit release remains the normal lifecycle path.
 *
 * Vector inputs are copied into source-owned vectors. This makes an in-place mutation
 * observable on the next claim and prevents later caller mutation from changing the previously
 * published comparison state. Module calls occur only when the resolved kind, priority, collider,
 * or vector components change.
 *
 * @internal
 */
export class CursorLockArbiter {
  private readonly claims = new Map<CursorLockOwner, ClaimSlot>()
  // Mirrors Map insertion order without allocating Map iterators in the per-frame paths below.
  private readonly claimSlots: ClaimSlot[] = []
  private readonly published = createSlot()
  private publishedTo: SpecsInteractionModule.Interactor | null = null
  private hasPublished = false
  private arbitrationRevision = 0
  private warnedTieRevision = -1
  private reconciledBindingRevision: number
  private publicationPending = false

  constructor(
    private readonly hand: HandType,
    private readonly registry: InteractorRegistry = interactorRegistry(),
    private readonly log: NativeLogger = new NativeLogger(TAG),
    updateDispatcher: Pick<IUpdateDispatcher, "createLateUpdateEvent"> = LensConfig.getInstance().updateDispatcher
  ) {
    this.reconciledBindingRevision = this.registry.bindingRevisionFor(this.hand)
    this.registry.onInteractorBound.add(({hand}) => {
      if (hand === this.hand) {
        // A fresh handle starts unlocked. Wait for a current-frame renewal instead of restoring a
        // claim whose producer may have stopped running during the unbound window.
        this.publicationPending = true
      }
    })
    updateDispatcher.createLateUpdateEvent(
      `CursorLockLeaseFinalizer_${hand}`,
      () => this.finalizeLeaseFrame(),
      CURSOR_LOCK_LEASE_FINALIZER_PRIORITY
    )
  }

  /** Re-establishes a claim after a rebind or a transient publication failure. */
  reconcile(): void {
    if (this.reconciledBindingRevision !== this.registry.bindingRevisionFor(this.hand)) {
      // claim() will publish after the producer renews later in this LateUpdate. Publishing here
      // would briefly restore the previous frame's claim to a fresh native handle.
      this.publicationPending = true
      return
    }
    if (this.publicationPending) {
      this.flush()
    }
  }

  /** Adds or renews one source's claim for this frame and publishes the resolved edge, if any. */
  claim(source: CursorLockOwner, priority: number, intent: CursorLockIntent): void {
    let slot = this.claims.get(source)
    const arbitrationChanged = slot === undefined || !slot.active || slot.priority !== priority
    if (slot === undefined) {
      slot = createSlot()
      this.claims.set(source, slot)
      this.claimSlots.push(slot)
    }
    slot.active = true
    slot.renewedThisFrame = true
    slot.priority = priority
    this.snapshotIntent(slot, intent)
    if (arbitrationChanged) {
      this.arbitrationRevision++
    }
    this.flush()
  }

  /** Deactivates a source's claim while retaining its slot for later reuse. */
  release(source: CursorLockOwner): void {
    const slot = this.claims.get(source)
    if (slot === undefined || !slot.active) {
      return
    }
    slot.active = false
    slot.renewedThisFrame = false
    slot.collider = null
    this.arbitrationRevision++
    this.flush()
  }

  /** Permanently removes a source and releases its active claim, if any. */
  removeSource(source: CursorLockOwner): void {
    const slot = this.claims.get(source)
    if (slot === undefined) {
      return
    }
    this.claims.delete(source)
    const index = this.claimSlots.indexOf(slot)
    if (index !== -1) {
      this.claimSlots.splice(index, 1)
    }
    slot.renewedThisFrame = false
    slot.collider = null
    if (slot.active) {
      this.arbitrationRevision++
      this.flush()
    }
  }

  private snapshotIntent(slot: ClaimSlot, intent: CursorLockIntent): void {
    slot.kind = intent.kind
    slot.collider = null
    if (intent.kind === "position") {
      slot.position.copyFrom(intent.position)
      return
    }
    if (intent.kind === "collider") {
      slot.collider = intent.collider
      slot.position.copyFrom(intent.worldPosition)
      return
    }
    slot.origin.copyFrom(intent.origin)
    slot.normal.copyFrom(intent.normal)
    slot.fallback.copyFrom(intent.fallback)
  }

  /**
   * Runs after module-hand cursor producers. Expirations are applied as one arbitration change so
   * two missed renewals cannot transiently publish one another while the frame is being finalized.
   */
  private finalizeLeaseFrame(): void {
    let expired = false
    const slots = this.claimSlots
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]
      if (!slot.active) {
        continue
      }
      if (slot.renewedThisFrame) {
        slot.renewedThisFrame = false
        continue
      }
      slot.active = false
      slot.collider = null
      expired = true
    }
    if (expired) {
      this.arbitrationRevision++
    }
    if (
      expired ||
      this.publicationPending ||
      this.reconciledBindingRevision !== this.registry.bindingRevisionFor(this.hand)
    ) {
      this.flush()
    }
  }

  private resolveWinner(): ClaimSlot | null {
    let winner: ClaimSlot | null = null
    let tieCount = 0
    const slots = this.claimSlots
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]
      if (!slot.active) {
        continue
      }
      if (winner === null || slot.priority > winner.priority) {
        winner = slot
        tieCount = 0
      } else if (slot.priority === winner.priority) {
        tieCount++
      }
    }
    if (winner !== null && tieCount > 0 && this.warnedTieRevision !== this.arbitrationRevision) {
      this.warnedTieRevision = this.arbitrationRevision
      this.log.w(
        `Found ${tieCount + 1} cursor-lock claims at priority ${winner.priority}; ` +
          "the first registered source remains active. Assign distinct priorities to make the winner explicit."
      )
    }
    return winner
  }

  private flush(): void {
    // Remain dirty until every required module call succeeds. Persistent collider claims are not
    // resubmitted every frame, so reconcile() must be able to retry a failed one unchanged.
    this.publicationPending = true
    this.reconciledBindingRevision = this.registry.bindingRevisionFor(this.hand)
    const interactor = this.registry.peekInteractorFor(this.hand)
    if (interactor === null) {
      this.publishedTo = null
      this.hasPublished = false
      this.publicationPending = false
      return
    }
    if (this.publishedTo !== interactor) {
      this.publishedTo = interactor
      this.hasPublished = false
    }

    const winner = this.resolveWinner()
    if (winner === null) {
      if (this.hasPublished) {
        interactor.unlockCursor()
        this.hasPublished = false
        this.published.collider = null
      }
      this.publicationPending = false
      return
    }
    if (this.hasPublished && this.samePublishedValue(winner)) {
      this.publicationPending = false
      return
    }

    this.publish(interactor, winner)
    this.copyPublishedValue(winner)
    this.hasPublished = true
    this.publicationPending = false
  }

  private samePublishedValue(next: ClaimSlot): boolean {
    if (this.published.priority !== next.priority || this.published.kind !== next.kind) {
      return false
    }
    if (next.kind === "position") {
      return this.published.position.equal(next.position)
    }
    if (next.kind === "collider") {
      return this.published.collider === next.collider && this.published.position.equal(next.position)
    }
    return (
      this.published.origin.equal(next.origin) &&
      this.published.normal.equal(next.normal) &&
      this.published.fallback.equal(next.fallback)
    )
  }

  private copyPublishedValue(source: ClaimSlot): void {
    this.published.priority = source.priority
    this.published.kind = source.kind
    this.published.collider = source.collider
    this.published.position.copyFrom(source.position)
    this.published.origin.copyFrom(source.origin)
    this.published.normal.copyFrom(source.normal)
    this.published.fallback.copyFrom(source.fallback)
  }

  private publish(interactor: SpecsInteractionModule.Interactor, winner: ClaimSlot): void {
    if (winner.kind === "position") {
      interactor.lockCursorToPosition(winner.position)
      return
    }
    if (winner.kind === "collider") {
      interactor.lockCursorToCollider(winner.collider!, winner.position)
      return
    }
    interactor.lockCursorToPlane(winner.origin, winner.normal, winner.fallback)
  }
}

const _arbiters = new Map<HandType, CursorLockArbiter>()

/**
 * Shared per-hand instance accessor; the instance is created lazily on first use.
 * @internal
 */
export function cursorLockArbiterFor(hand: HandType): CursorLockArbiter {
  let arbiter = _arbiters.get(hand)
  if (arbiter === undefined) {
    arbiter = new CursorLockArbiter(hand)
    _arbiters.set(hand, arbiter)
  }
  return arbiter
}
