import {ColliderUtils} from "../../Utils/ColliderUtils"
import Event, {PublicApi} from "../../Utils/Event"
import {InteractionLayer} from "./InteractionLayer"
import {InteractionRuntimeProfile} from "./InteractionRuntime"

/**
 * @internal One collider currently inside a ProximitySensor or an internal SIK proximity source.
 * Instances belong to a shared buffer and may be updated in place; callers should read them during
 * the current frame rather than retain or mutate them.
 */
export type ProximityOverlap = {
  /** Stable overlap identifier while this collider remains inside the source. */
  id: SpecsInteractionModule.Overlap["id"]
  /** Collider inside the source. */
  collider: SpecsInteractionModule.Overlap["collider"]
  /** Closest-point distance in centimeters, or `-1` when distance tracking is disabled. */
  distance: SpecsInteractionModule.Overlap["distance"]
}

/** @internal */
export interface ProximitySource {
  readonly onEnter: PublicApi<readonly ProximityOverlap[]>
  readonly onExit: PublicApi<readonly ProximityOverlap[]>
  readonly tracksDistances: boolean
  setRadii(enterRadius: number, exitRadius: number): void
  setDebug(enabled: boolean): void
  refreshDistances(): void
  destroy(): void
}

/** @internal */
export type ProximitySourceFactory = (
  owner: SceneObject,
  enterRadius: number,
  exitRadius: number,
  trackDistances: boolean
) => ProximitySource

type SpecsOverlapProbeOptionsFactory = () => SpecsInteractionModule.OverlapProbeOptions

const createSpecsOptions: SpecsOverlapProbeOptionsFactory = () => new SpecsInteractionModule.OverlapProbeOptions()

/** SpecsInteractionModule overlap events for module-backed and Preview profiles. */
class ModuleProximitySource implements ProximitySource {
  readonly onEnter: PublicApi<readonly ProximityOverlap[]>
  readonly onExit: PublicApi<readonly ProximityOverlap[]>
  readonly tracksDistances: boolean

  private readonly enterEvent = new Event<readonly ProximityOverlap[]>()
  private readonly exitEvent = new Event<readonly ProximityOverlap[]>()
  private readonly probe: SpecsInteractionModule.SphereOverlapProbe

  constructor(
    owner: SceneObject,
    enterRadius: number,
    exitRadius: number,
    trackDistances: boolean,
    module: SpecsInteractionModule,
    optionsFactory: SpecsOverlapProbeOptionsFactory = createSpecsOptions
  ) {
    this.onEnter = this.enterEvent.publicApi()
    this.onExit = this.exitEvent.publicApi()
    this.tracksDistances = trackDistances
    const options = optionsFactory()
    options.trackDistances = trackDistances
    this.probe = module.createSphereOverlapProbe(
      owner,
      enterRadius,
      exitRadius,
      InteractionLayer.InteractableOwned,
      options
    )
    this.probe.onOverlapEnter.add(this.handleEnter)
    this.probe.onOverlapExit.add(this.handleExit)
  }

  setRadii(enterRadius: number, exitRadius: number): void {
    this.probe.setRadii(enterRadius, exitRadius)
  }

  setDebug(_enabled: boolean): void {
    // SpecsInteractionModule diagnostics are controlled independently of individual probes.
  }

  refreshDistances(): void {
    // Tracked distances are refreshed in place by SpecsInteractionModule before LateUpdate.
  }

  destroy(): void {
    this.probe.destroy()
  }

  private readonly handleEnter = (args: SpecsInteractionModule.OverlapEnterEventArgs): void => {
    this.enterEvent.invoke(args.enteredOverlaps)
  }

  private readonly handleExit = (args: SpecsInteractionModule.OverlapExitEventArgs): void => {
    this.exitEvent.invoke(args.exitedOverlaps)
  }
}

interface PhysicsProximityVolumeHandle {
  ownsCollider(collider: ColliderComponent): boolean
  setRadii(enterRadius: number, exitRadius: number): void
  setDebug(enabled: boolean): void
  destroy(): void
}

type PhysicsProximityVolumeFactory = (
  owner: SceneObject,
  enterRadius: number,
  exitRadius: number,
  onEnter: (collider: ColliderComponent) => void,
  onStay: (collider: ColliderComponent) => void,
  onExit: (collider: ColliderComponent) => void
) => PhysicsProximityVolumeHandle

class PhysicsProximityVolume implements PhysicsProximityVolumeHandle {
  private readonly enterCollider: ColliderComponent
  private readonly enterShape: SphereShape
  private exitCollider: ColliderComponent | null = null
  private exitShape: SphereShape | null = null
  private debugEnabled = false
  private destroyed = false

  constructor(
    private readonly owner: SceneObject,
    enterRadius: number,
    exitRadius: number,
    onEnter: (collider: ColliderComponent) => void,
    onStay: (collider: ColliderComponent) => void,
    private readonly onExit: (collider: ColliderComponent) => void
  ) {
    this.enterCollider = owner.createComponent("Physics.ColliderComponent")
    this.enterShape = Shape.createSphereShape()
    this.enterCollider.shape = this.enterShape
    this.enterCollider.intangible = true
    this.enterCollider.onOverlapEnter.add((args) => onEnter(args.overlap.collider))
    this.enterCollider.onOverlapStay.add((args) => {
      for (let i = 0; i < args.currentOverlaps.length; i++) {
        onStay(args.currentOverlaps[i].collider)
      }
    })
    this.enterCollider.onOverlapExit.add((args) => {
      if (this.exitCollider === null) {
        this.onExit(args.overlap.collider)
      }
    })

    this.setRadii(enterRadius, exitRadius)
    this.setDebug(false)
  }

  ownsCollider(collider: ColliderComponent): boolean {
    return collider === this.enterCollider || collider === this.exitCollider
  }

  setRadii(enterRadius: number, exitRadius: number): void {
    this.enterShape.radius = enterRadius
    if (enterRadius === exitRadius) {
      // Once hysteresis has created a second collider, retain it until teardown. Destroying it
      // mid-membership can consume the only exit callback for colliders already inside.
      if (this.exitShape !== null) {
        this.exitShape.radius = exitRadius
      }
      return
    }
    if (this.exitCollider === null) {
      this.exitCollider = this.owner.createComponent("Physics.ColliderComponent")
      this.exitShape = Shape.createSphereShape()
      this.exitCollider.shape = this.exitShape
      this.exitCollider.intangible = true
      this.exitCollider.debugDrawEnabled = this.debugEnabled
      this.exitCollider.onOverlapExit.add((args) => this.onExit(args.overlap.collider))
    }
    this.exitShape!.radius = exitRadius
  }

  setDebug(enabled: boolean): void {
    this.debugEnabled = enabled
    this.enterCollider.debugDrawEnabled = enabled
    if (this.exitCollider !== null) {
      this.exitCollider.debugDrawEnabled = enabled
    }
  }

  destroy(): void {
    if (this.destroyed) {
      return
    }
    if (!isNull(this.enterCollider)) {
      this.enterCollider.destroy()
    }
    if (this.exitCollider !== null && !isNull(this.exitCollider)) {
      this.exitCollider.destroy()
    }
    this.exitCollider = null
    this.exitShape = null
    this.destroyed = true
  }
}

const createPhysicsVolume: PhysicsProximityVolumeFactory = (owner, enterRadius, exitRadius, onEnter, onStay, onExit) =>
  new PhysicsProximityVolume(owner, enterRadius, exitRadius, onEnter, onStay, onExit)

/** Physics overlap events selected when SpecsInteractionModule is disabled. */
class PhysicsProximitySource implements ProximitySource {
  readonly onEnter: PublicApi<readonly ProximityOverlap[]>
  readonly onExit: PublicApi<readonly ProximityOverlap[]>
  readonly tracksDistances: boolean

  private readonly enterEvent = new Event<readonly ProximityOverlap[]>()
  private readonly exitEvent = new Event<readonly ProximityOverlap[]>()
  private readonly memberships = new Map<ColliderComponent, ProximityOverlap>()
  private readonly singleEventBatch: ProximityOverlap[] = []
  private readonly ownerTransform: Transform
  private readonly volume: PhysicsProximityVolumeHandle
  private nextMembershipId = 1

  constructor(
    owner: SceneObject,
    enterRadius: number,
    exitRadius: number,
    trackDistances: boolean,
    createVolume: PhysicsProximityVolumeFactory = createPhysicsVolume
  ) {
    this.onEnter = this.enterEvent.publicApi()
    this.onExit = this.exitEvent.publicApi()
    this.tracksDistances = trackDistances
    this.ownerTransform = owner.getTransform()
    this.volume = createVolume(owner, enterRadius, exitRadius, this.handleEnter, this.handleEnter, this.handleExit)
  }

  setRadii(enterRadius: number, exitRadius: number): void {
    this.volume.setRadii(enterRadius, exitRadius)
  }

  setDebug(enabled: boolean): void {
    this.volume.setDebug(enabled)
  }

  refreshDistances(): void {
    if (!this.tracksDistances) {
      return
    }
    const center = this.ownerTransform.getWorldPosition()
    for (const membership of this.memberships.values()) {
      const collider = membership.collider
      if (collider === null || isNull(collider) || collider.getSceneObject?.() === null) {
        if (collider !== null) {
          this.handleExit(collider)
        }
        continue
      }
      membership.distance = ColliderUtils.getClosestPointOnColliderToPoint(collider, center).distance(center)
    }
  }

  destroy(): void {
    this.memberships.clear()
    this.volume.destroy()
  }

  private readonly handleEnter = (collider: ColliderComponent): void => {
    if (this.volume.ownsCollider(collider) || this.memberships.has(collider)) {
      return
    }
    const overlap: ProximityOverlap = {
      id: this.nextMembershipId++,
      collider,
      distance: -1
    }
    this.memberships.set(collider, overlap)
    this.singleEventBatch[0] = overlap
    this.enterEvent.invoke(this.singleEventBatch)
    this.singleEventBatch.length = 0
  }

  private readonly handleExit = (collider: ColliderComponent): void => {
    const overlap = this.memberships.get(collider)
    if (overlap === undefined) {
      return
    }
    this.memberships.delete(collider)
    this.singleEventBatch[0] = overlap
    this.exitEvent.invoke(this.singleEventBatch)
    this.singleEventBatch.length = 0
  }
}

type ProximitySourceDependencies = {
  createModuleOptions: SpecsOverlapProbeOptionsFactory
  createPhysicsVolume: PhysicsProximityVolumeFactory
}

const DEFAULT_DEPENDENCIES: ProximitySourceDependencies = {
  createModuleOptions: createSpecsOptions,
  createPhysicsVolume
}

/** @internal Creates a proximity source fixed to the selected runtime profile. */
export function createProximitySourceFactory(
  profile: InteractionRuntimeProfile,
  dependencies: Partial<ProximitySourceDependencies> = {}
): ProximitySourceFactory {
  const resolvedDependencies = {...DEFAULT_DEPENDENCIES, ...dependencies}
  switch (profile.kind) {
    case "specs":
    case "preview":
      return (owner, enterRadius, exitRadius, trackDistances) =>
        new ModuleProximitySource(
          owner,
          enterRadius,
          exitRadius,
          trackDistances,
          profile.module,
          resolvedDependencies.createModuleOptions
        )
    case "legacy":
      return (owner, enterRadius, exitRadius, trackDistances) =>
        new PhysicsProximitySource(
          owner,
          enterRadius,
          exitRadius,
          trackDistances,
          resolvedDependencies.createPhysicsVolume
        )
  }
}
