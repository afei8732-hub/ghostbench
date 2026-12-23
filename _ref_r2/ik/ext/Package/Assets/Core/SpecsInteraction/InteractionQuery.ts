import type {Interactable} from "../../Components/Interaction/Interactable/Interactable"
import type {InteractionCastHitData} from "../../Providers/TargetProvider/TargetProvider"
import type {
  InteractableQuery,
  InteractableQueryCallback,
  InteractableQueryHit
} from "../InteractionManager/InteractionManager"
import {InteractionLayer} from "./InteractionLayer"
import {InteractionRuntimeProfile} from "./InteractionRuntime"

/** @internal */
type InteractionCastCallback = (hits: InteractionCastHitData[]) => void

type InteractableLookup = {
  getInteractableByCollider(collider: ColliderComponent): Interactable | null
}

/**
 * @internal Deferred Interactable casts used by SIK target providers. Both implementations queue during
 * Update and deliver after Physics simulation, before LateUpdate.
 */
export interface InteractionQuery {
  rayCastAll(start: vec3, end: vec3, callback: InteractionCastCallback): void
  sphereCastAll(radius: number, start: vec3, end: vec3, callback: InteractionCastCallback): void
  setDebug(enabled: boolean): void
  destroy(): void
}

/** SpecsInteractionModule casts for module-backed and Preview profiles. */
class ModuleInteractionQuery implements InteractionQuery {
  constructor(private readonly module: SpecsInteractionModule) {}

  rayCastAll(start: vec3, end: vec3, callback: InteractionCastCallback): void {
    this.module.rayCastAll(start, end, InteractionLayer.InteractableOwned, callback)
  }

  sphereCastAll(radius: number, start: vec3, end: vec3, callback: InteractionCastCallback): void {
    this.module.sphereCastAll(radius, start, end, InteractionLayer.InteractableOwned, callback)
  }

  setDebug(_enabled: boolean): void {
    // SpecsInteractionModule diagnostics are controlled independently of individual SIK queries.
  }

  destroy(): void {}
}

type PhysicsCastProbe = Pick<Probe, "debugDrawEnabled" | "rayCastAll" | "sphereCastAll">

type LegacyInteractionQueryHost = {
  createGlobalProbe(): PhysicsCastProbe
}

const PHYSICS_QUERY_HOST: LegacyInteractionQueryHost = {
  createGlobalProbe: () => Physics.createGlobalProbe()
}

/** Physics casts selected when SpecsInteractionModule is disabled. */
class PhysicsInteractionQuery implements InteractionQuery {
  private readonly probe: PhysicsCastProbe

  constructor(host: LegacyInteractionQueryHost = PHYSICS_QUERY_HOST) {
    this.probe = host.createGlobalProbe()
  }

  rayCastAll(start: vec3, end: vec3, callback: InteractionCastCallback): void {
    this.probe.rayCastAll(start, end, callback)
  }

  sphereCastAll(radius: number, start: vec3, end: vec3, callback: InteractionCastCallback): void {
    this.probe.sphereCastAll(radius, start, end, callback)
  }

  setDebug(enabled: boolean): void {
    this.probe.debugDrawEnabled = enabled
  }

  destroy(): void {}
}

class RuntimeInteractableQuery implements InteractableQuery {
  private destroyed = false

  constructor(
    private readonly interactionManager: InteractableLookup,
    private readonly runtimeQuery: InteractionQuery
  ) {}

  rayCastAll(start: vec3, end: vec3, callback: InteractableQueryCallback): void {
    if (this.destroyed) {
      return
    }
    this.runtimeQuery.rayCastAll(start, end, (hits) => this.deliver(hits, callback))
  }

  sphereCastAll(radius: number, start: vec3, end: vec3, callback: InteractableQueryCallback): void {
    if (this.destroyed) {
      return
    }
    this.runtimeQuery.sphereCastAll(radius, start, end, (hits) => this.deliver(hits, callback))
  }

  destroy(): void {
    if (this.destroyed) {
      return
    }
    this.destroyed = true
    this.runtimeQuery.destroy()
  }

  private deliver(hits: InteractionCastHitData[], callback: InteractableQueryCallback): void {
    if (this.destroyed) {
      return
    }

    const interactableHits: InteractableQueryHit[] = []
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i]
      const collider = hit.collider
      if (collider === null || isNull(collider)) {
        continue
      }

      const interactable = this.interactionManager.getInteractableByCollider(collider)
      if (
        interactable !== null &&
        !isNull(interactable) &&
        !isNull(interactable.sceneObject) &&
        interactable.enabled &&
        interactable.sceneObject.isEnabledInHierarchy
      ) {
        interactableHits.push({
          collider,
          distance: hit.distance,
          normal: hit.normal.clone(),
          position: hit.position.clone(),
          t: hit.t,
          triangle: hit.triangle
        })
      }
    }
    interactableHits.sort(compareInteractableQueryHitDistance)
    callback(interactableHits)
  }
}

function compareInteractableQueryHitDistance(a: InteractableQueryHit, b: InteractableQueryHit): number {
  return a.distance - b.distance
}

/** @internal Creates a public Interactable query from an explicitly supplied runtime query. */
export function createInteractableQueryForRuntime(
  interactionManager: InteractableLookup,
  runtimeQuery: InteractionQuery
): InteractableQuery {
  return new RuntimeInteractableQuery(interactionManager, runtimeQuery)
}

/** @internal Creates a query fixed to the selected runtime profile. */
export function createInteractionQuery(
  profile: InteractionRuntimeProfile,
  legacyHost?: LegacyInteractionQueryHost
): InteractionQuery {
  switch (profile.kind) {
    case "specs":
    case "preview":
      return new ModuleInteractionQuery(profile.module)
    case "legacy":
      return new PhysicsInteractionQuery(legacyHost)
  }
}
