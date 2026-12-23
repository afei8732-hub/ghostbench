/**
 * Maintains the live set of colliders inside a proximity source, reconstructed from its
 * edge-triggered enter/exit batches.
 *
 * Why this exists: the probe delivers only per-frame deltas (`overlaps`), never the full current
 * set. Tracking that set correctly is subtle: keying by collider breaks on a same-frame
 * leave-and-rejoin. This keys by membership id (unique per membership) so
 * all same-frame churn nets correctly. A duplicate-id enter is a protocol violation and is
 * IGNORED — pushing it would leave a ghost member behind after the single matching exit.
 *
 * The set lives in plain parallel arrays maintained incrementally, so {@link getColliders} is a
 * bare return with no per-call allocation, iteration, rebuild, or `Array.from`; it is safe to call
 * every frame. Mutations (enter/exit) run only on change frames and avoid `forEach`/closures.
 *
 * Membership updates when the probe fires (after `UpdateEvent`, before `LateUpdateEvent`), so
 * read it in `LateUpdate` for current-frame-accurate results. To react to enter/exit edges,
 * subscribe to the probe's events directly; this tracker only maintains the current set.
 */
import {ProximityOverlap, ProximitySource} from "../Core/SpecsInteraction/ProximitySource"

/** @internal Membership bookkeeping shared by IK's proximity consumers. */
export class OverlapTracker {
  // Parallel arrays: ids[i] is the membership id, colliders[i] its collider, and overlaps[i] its
  // corresponding overlap.
  // Order is not preserved (exit uses swap-remove) — irrelevant for a membership set.
  private readonly ids: number[] = []
  private readonly colliders: ColliderComponent[] = []
  private readonly overlaps: ProximityOverlap[] = []
  private readonly unsubscribeEnter: () => void
  private readonly unsubscribeExit: () => void

  constructor(private readonly source: ProximitySource) {
    this.unsubscribeEnter = source.onEnter.add(this.onEnter)
    this.unsubscribeExit = source.onExit.add(this.onExit)
  }

  // Arrow fields preserve `this` when registered directly as event callbacks.
  private onEnter = (entered: readonly ProximityOverlap[]): void => {
    for (let i = 0; i < entered.length; i++) {
      const overlap = entered[i]
      const collider = overlap.collider
      if (collider === null || isNull(collider)) {
        continue
      }
      if (this.indexOfId(overlap.id) !== -1) {
        continue // duplicate-id enter: protocol violation; ignoring avoids a ghost member
      }
      this.ids.push(overlap.id)
      this.colliders.push(collider)
      this.overlaps.push(overlap)
    }
  }

  private onExit = (exited: readonly ProximityOverlap[]): void => {
    for (let i = 0; i < exited.length; i++) {
      this.removeAt(this.indexOfId(exited[i].id))
    }
  }

  private indexOfId(id: number): number {
    const ids = this.ids
    for (let i = 0; i < ids.length; i++) {
      if (ids[i] === id) {
        return i
      }
    }
    return -1
  }

  private removeAt(index: number): void {
    if (index === -1) {
      return
    }
    const last = this.ids.length - 1
    this.ids[index] = this.ids[last]
    this.colliders[index] = this.colliders[last]
    this.overlaps[index] = this.overlaps[last]
    this.ids.length = last
    this.colliders.length = last
    this.overlaps.length = last
  }

  /**
   * The colliders currently inside the probe's volume. Shared, tracker-owned buffer: do NOT
   * mutate or retain it; the call is allocation-free and returns the same array instance every
   * frame. Copy it if you need a stable, owned snapshot.
   */
  getColliders(): readonly ColliderComponent[] {
    return this.colliders
  }

  /**
   * The overlaps currently inside the source's volume, aligned with
   * {@link getColliders}. Same shared-buffer contract. On a `trackDistances` probe each overlap's
   * `distance` refreshes in place once per frame, so polling here reads this frame's value with no
   * allocation.
   */
  getOverlaps(): readonly ProximityOverlap[] {
    return this.overlaps
  }

  /** Number of colliders currently inside the probe's volume. */
  get count(): number {
    return this.colliders.length
  }

  /** Stops the underlying source and clears tracked membership. */
  destroy(): void {
    this.unsubscribeEnter()
    this.unsubscribeExit()
    this.source.destroy()
    this.ids.length = 0
    this.colliders.length = 0
    this.overlaps.length = 0
  }
}
