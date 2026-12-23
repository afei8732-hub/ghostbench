import {TargetingMode} from "../Interactor/Interactor"
import {InteractionLayer} from "./InteractionLayer"
import {InteractionRuntimeProfile} from "./InteractionRuntime"

/** @internal Component data consumed by the selected interaction runtime. */
export type InteractableOptionsSource = Omit<
  SpecsInteractionModule.InteractableOptions,
  "layerMask" | "targetingMode" | "targetingPriority" | "targetingVisual"
> & {
  sceneObject: SceneObject
  targetingMode: number
  targetingPriority: number
  targetingVisual: number
}

/** @internal InteractionPlane data consumed by the selected interaction runtime. */
export type InteractionPlaneOptionsSource = Omit<
  SpecsInteractionModule.InteractionPlaneOptions,
  "layerMask" | "targetingVisual"
> & {
  sceneObject: SceneObject
  targetingVisual: number
  nearFieldExitDepth: number
  drawDebug: boolean
}

/**
 * @internal Registration behavior selected once from the Lens's interaction runtime profile.
 * InteractionManager remains authoritative for SIK's local component and collider maps.
 */
export interface InteractionRegistrar {
  /** Whether nested InteractionPlane subtrees are excluded from an outer Interactable's collider roster. */
  readonly excludeNestedInteractionPlanes: boolean
  registerInteractable(source: InteractableOptionsSource, colliders: ColliderComponent[]): void
  notifyInteractableOptionsChanged(source: InteractableOptionsSource, colliders: ColliderComponent[]): void
  deregisterInteractable(sceneObject: SceneObject): void
  registerInteractionPlane(source: InteractionPlaneOptionsSource): ColliderComponent | null
  notifyInteractionPlaneOptionsChanged(source: InteractionPlaneOptionsSource): ColliderComponent | null
  setInteractionPlaneDebug(sceneObject: SceneObject, enabled: boolean): void
  deregisterInteractionPlane(sceneObject: SceneObject): void
  releaseInteractionPlane(sceneObject: SceneObject): void
}

type InteractionPlaneVolume = {
  readonly collider: ColliderComponent
  update(source: InteractionPlaneOptionsSource): void
  setActive(active: boolean): void
  setDebug(enabled: boolean): void
  destroy(): void
}

type InteractionRegistrarDependencies = {
  createPlaneRoot(name: string): SceneObject
  createBoxShape(): BoxShape
  createInteractableOptions(): SpecsInteractionModule.InteractableOptions
  createInteractionPlaneOptions(): SpecsInteractionModule.InteractionPlaneOptions
}

const DEFAULT_DEPENDENCIES: InteractionRegistrarDependencies = {
  createPlaneRoot: (name) => global.scene.createSceneObject(name),
  createBoxShape: () => Shape.createBoxShape(),
  createInteractableOptions: () => new SpecsInteractionModule.InteractableOptions(),
  createInteractionPlaneOptions: () => new SpecsInteractionModule.InteractionPlaneOptions()
}

class SceneInteractionPlaneVolume implements InteractionPlaneVolume {
  readonly collider: ColliderComponent

  private readonly root: SceneObject
  private readonly transform: Transform
  private destroyed = false

  constructor(
    source: InteractionPlaneOptionsSource,
    private readonly dependencies: InteractionRegistrarDependencies
  ) {
    this.root = dependencies.createPlaneRoot("InteractionPlaneColliderRoot")
    this.root.setParent(source.sceneObject)
    this.transform = this.root.getTransform()
    this.collider = this.root.createComponent("Physics.ColliderComponent")
    this.update(source)
    this.setActive(true)
  }

  update(source: InteractionPlaneOptionsSource): void {
    const size = source.planeSize
    const shape = this.dependencies.createBoxShape()
    shape.size = new vec3(size.x, size.y, source.nearFieldExitDepth * 2)
    this.collider.shape = shape
    this.transform.setLocalPosition(source.offset)
    this.setDebug(source.drawDebug)
  }

  setDebug(enabled: boolean): void {
    this.collider.debugDrawEnabled = enabled
  }

  setActive(active: boolean): void {
    this.root.enabled = active
  }

  destroy(): void {
    if (this.destroyed) {
      return
    }
    if (!isNull(this.root)) {
      this.root.destroy()
    }
    this.destroyed = true
  }
}

/**
 * Creates the Physics volume required by the local InteractionPlane solver. InteractionManager
 * has already updated SIK's local Interactable maps before calling this registrar, so its
 * Interactable methods require no additional work.
 */
class LegacyInteractionRegistrar implements InteractionRegistrar {
  readonly excludeNestedInteractionPlanes = false

  private readonly planeVolumes = new Map<SceneObject, InteractionPlaneVolume>()

  constructor(private readonly dependencies: InteractionRegistrarDependencies) {}

  registerInteractable(_source: InteractableOptionsSource, _colliders: ColliderComponent[]): void {}

  notifyInteractableOptionsChanged(_source: InteractableOptionsSource, _colliders: ColliderComponent[]): void {}

  deregisterInteractable(_sceneObject: SceneObject): void {}

  registerInteractionPlane(source: InteractionPlaneOptionsSource): ColliderComponent {
    const existing = this.planeVolumes.get(source.sceneObject)
    if (existing !== undefined) {
      existing.update(source)
      existing.setActive(true)
      return existing.collider
    }

    const volume = new SceneInteractionPlaneVolume(source, this.dependencies)
    this.planeVolumes.set(source.sceneObject, volume)
    return volume.collider
  }

  notifyInteractionPlaneOptionsChanged(source: InteractionPlaneOptionsSource): ColliderComponent {
    return this.registerInteractionPlane(source)
  }

  setInteractionPlaneDebug(sceneObject: SceneObject, enabled: boolean): void {
    this.planeVolumes.get(sceneObject)?.setDebug(enabled)
  }

  deregisterInteractionPlane(sceneObject: SceneObject): void {
    this.planeVolumes.get(sceneObject)?.setActive(false)
  }

  releaseInteractionPlane(sceneObject: SceneObject): void {
    const volume = this.planeVolumes.get(sceneObject)
    if (volume !== undefined) {
      this.planeVolumes.delete(sceneObject)
      volume.destroy()
    }
  }
}

function toModuleTargetingVisual(targetingVisual: number): SpecsInteractionModule.TargetingVisual {
  return targetingVisual === 0
    ? SpecsInteractionModule.TargetingVisual.None
    : SpecsInteractionModule.TargetingVisual.Cursor
}

function toModuleTargetingMode(targetingMode: number): number {
  let moduleMode = SpecsInteractionModule.TargetingMode.None
  if ((targetingMode & TargetingMode.Direct) !== 0) {
    moduleMode |= SpecsInteractionModule.TargetingMode.Direct
  }
  if ((targetingMode & TargetingMode.Indirect) !== 0) {
    moduleMode |= SpecsInteractionModule.TargetingMode.Indirect
  }
  if ((targetingMode & TargetingMode.Poke) !== 0) {
    moduleMode |= SpecsInteractionModule.TargetingMode.Poke
  }
  return moduleMode
}

function toModuleTargetingPriority(targetingPriority: number): SpecsInteractionModule.TargetingPriority {
  return targetingPriority > 0
    ? SpecsInteractionModule.TargetingPriority.High
    : SpecsInteractionModule.TargetingPriority.Normal
}

/** Mirrors InteractionManager's local registrations into SpecsInteractionModule. */
class ModuleInteractionRegistrar implements InteractionRegistrar {
  readonly excludeNestedInteractionPlanes = true

  constructor(
    private readonly module: SpecsInteractionModule,
    private readonly dependencies: InteractionRegistrarDependencies
  ) {}

  registerInteractable(source: InteractableOptionsSource, colliders: ColliderComponent[]): void {
    const options = this.dependencies.createInteractableOptions()
    options.targetingMode = toModuleTargetingMode(source.targetingMode)
    options.targetingVisual = toModuleTargetingVisual(source.targetingVisual)
    options.ignoreInteractionPlane = source.ignoreInteractionPlane
    options.layerMask = InteractionLayer.InteractableOwned
    options.targetingPriority = toModuleTargetingPriority(source.targetingPriority)
    options.includeCollidersInPhysics = source.includeCollidersInPhysics
    this.module.registerInteractable(source.sceneObject, colliders, options)
  }

  notifyInteractableOptionsChanged(source: InteractableOptionsSource, colliders: ColliderComponent[]): void {
    this.registerInteractable(source, colliders)
  }

  deregisterInteractable(sceneObject: SceneObject): void {
    this.module.unregisterInteractable(sceneObject)
  }

  registerInteractionPlane(source: InteractionPlaneOptionsSource): null {
    const options = this.dependencies.createInteractionPlaneOptions()
    options.planeSize = source.planeSize
    options.offset = source.offset
    options.targetingVisual = toModuleTargetingVisual(source.targetingVisual)
    options.nearFieldDepth = source.nearFieldDepth
    options.physicalZoneDepth = source.physicalZoneDepth
    options.behindZoneDepth = source.behindZoneDepth
    this.module.registerInteractionPlane(source.sceneObject, options)
    return null
  }

  notifyInteractionPlaneOptionsChanged(source: InteractionPlaneOptionsSource): null {
    return this.registerInteractionPlane(source)
  }

  setInteractionPlaneDebug(_sceneObject: SceneObject, _enabled: boolean): void {
    // SpecsInteractionModule diagnostics are controlled independently of SIK's collider drawing.
  }

  deregisterInteractionPlane(sceneObject: SceneObject): void {
    this.module.unregisterInteractionPlane(sceneObject)
  }

  releaseInteractionPlane(_sceneObject: SceneObject): void {
    // Module registration owns no SIK scene resources after deregistration.
  }
}

/** @internal Creates the registration implementation fixed to the selected runtime profile. */
export function createInteractionRegistrar(
  profile: InteractionRuntimeProfile,
  dependencies: Partial<InteractionRegistrarDependencies> = {}
): InteractionRegistrar {
  const resolvedDependencies = {...DEFAULT_DEPENDENCIES, ...dependencies}
  switch (profile.kind) {
    case "specs":
    case "preview":
      return new ModuleInteractionRegistrar(profile.module, resolvedDependencies)
    case "legacy":
      return new LegacyInteractionRegistrar(resolvedDependencies)
  }
}
