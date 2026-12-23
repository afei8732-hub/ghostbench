import {HandInputData} from "../../../Providers/HandInputData/HandInputData"
import {HandVisuals} from "../../../Providers/HandInputData/HandVisuals"
import TrackedHand from "../../../Providers/HandInputData/TrackedHand"
import Event, {PublicApi} from "../../../Utils/Event"
import {LensConfig} from "../../../Utils/LensConfig"
import NativeLogger from "../../../Utils/NativeLogger"
import {findSceneObjectByName} from "../../../Utils/SceneObjectUtils"
import {DispatchedUpdateEvent} from "../../../Utils/UpdateDispatcher"
import {validate} from "../../../Utils/validate"

const TAG = "HandVisual"
const log = new NativeLogger(TAG)

export enum HandMeshType {
  None = "None",
  Full = "Full",

  /**
   * @deprecated The Index/Thumb mesh was removed in version 3. This alias requests
   * {@link HandMeshType.None} and never creates a visible mesh.
   */
  // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values -- intentional source-compatible alias
  IndexThumb = "None"
}

/**
 * Legacy version 2 hand-visual style values.
 *
 * @deprecated Fingertip glow and visual styles were removed in version 3. Assigning
 * these values has no visual effect; use {@link HandVisual.meshType} to select
 * the visible Full mesh.
 */
export enum HandVisualSelection {
  Default = "Default",
  AlwaysOn = "AlwaysOn",
  Occluder = "Occluder",
  None = "None"
}

/**
 * Legacy version 2 fingertip-glow override kinds.
 *
 * @deprecated The fingertip-glow override system was removed in version 3. These
 * values are retained only so existing source continues to compile.
 */
export enum HandVisualOverrideType {
  ForcePinchVisual = 0,
  ForcePokeVisual = 1,
  DisablePinchVisual = 2,
  DisablePokeVisual = 3,
  PinchDistanceOverride = 4,
  PokeDistanceOverride = 5
}

/**
 * Legacy version 2 fingertip-glow override data.
 *
 * @deprecated Stored for source compatibility only; it has no rendering or
 * interaction effect in version 3.
 */
export class HandVisualOverrideItem {
  overrideType!: number
  pinchDistance?: number
  pokeDistance?: number
}

/**
 * Legacy version 2 fingertip-glow override data for one interactable.
 *
 * @deprecated Stored for source compatibility only; it has no rendering or
 * interaction effect in version 3.
 */
export class HandVisualOverride {
  interactableSceneObject!: SceneObject
  overrides!: HandVisualOverrideItem[]
}

const HAND_MESH_RENDER_ORDER = 9999
const NUM_FRUSTUM_POSITIONS = 11
const FRUSTUM_PADDING = 2.0

class frustumVec3 {
  public x: number
  public y: number
  public z: number

  constructor(x: number = 0, y: number = 0, z: number = 0) {
    this.x = x
    this.y = y
    this.z = z
  }
}

interface FrustumCullData {
  localMin: frustumVec3
  localMax: frustumVec3
  isLeftHand: boolean
  handPositions: frustumVec3[]
  frustumCullMin: vec3
  frustumCullMax: vec3
}

/**
 * Lightweight controller for the hand visual. The visible skinned hand model is not part of the
 * serialized scene: it lives in lazy-loading prefabs and is only instantiated when
 * {@link meshType} is set to {@link HandMeshType.Full} (or, for the rig/pin surface only, when
 * {@link requestHandMeshPin} is called on the left hand).
 *
 * With the default {@link HandMeshType.None}, no hand model, rig, mesh, material, or per-frame
 * update callback is created. Hand interaction (pinch/poke) never depends on this component.
 *
 * The Full mesh renders with the bundled hand-occluder material by default; supply
 * {@link fullHandMaterial} in the Inspector or at runtime to override it. The applied material is
 * always a per-hand clone — the source asset is never mutated.
 *
 * Readiness is asynchronous: mesh/root/joint accessors return `undefined` until {@link isReady}
 * is true; subscribe to {@link onReady} (visible Full mesh) or {@link onPinMeshReady} (pin
 * attachment surface) instead of polling.
 */
@component
export class HandVisual extends BaseScriptComponent implements HandVisuals {
  // Lazy payloads. With `LazyLoading: true` these references are cheap stubs — the prefab
  // contents (rig, meshes, occluder material) deserialize only on the first instantiate call.
  private static PREFABS = {
    leftRig: requireAsset("../../../Prefabs/LeftHandRig.prefab") as ObjectPrefab,
    rightRig: requireAsset("../../../Prefabs/RightHandRig.prefab") as ObjectPrefab,
    leftMeshFull: requireAsset("../../../Prefabs/LeftHandMeshFull.prefab") as ObjectPrefab,
    rightMeshFull: requireAsset("../../../Prefabs/RightHandMeshFull.prefab") as ObjectPrefab
  }

  // Test-only override seam. Production code never calls this.
  static __setPrefabsForTest(prefabs: {
    leftRig: ObjectPrefab
    rightRig: ObjectPrefab
    leftMeshFull: ObjectPrefab
    rightMeshFull: ObjectPrefab
  }): void {
    HandVisual.PREFABS = prefabs
  }

  @ui.separator
  @ui.label('<span style="color: #60A5FA;">Hand Configuration</span>')
  @ui.label(
    '<span style="color: #94A3B8; font-size: 11px;">Core settings that control how the user\'s hand appears</span>'
  )

  /**
   * Specifies which hand (Left or Right) this visual representation tracks and renders.
   */
  @input
  @label("Hand Type")
  @hint("Specifies which hand (Left or Right) this visual representation tracks and renders.")
  @widget(new ComboBoxWidget([new ComboBoxItem("Left", "left"), new ComboBoxItem("Right", "right")]))
  private handType!: string

  /**
   * Specifies the hand mesh to display. 'None' (default) shows no hand mesh and loads no hand
   * model assets. 'Full' lazily instantiates the full skinned hand mesh. Can be changed at
   * runtime via {@link meshType}.
   */
  @input
  @label("Mesh Type")
  @hint(
    "Specifies the hand mesh to display. 'None' (default) shows no hand mesh and loads no hand \
model assets. 'Full' lazily instantiates the full skinned hand mesh. Can be changed at runtime."
  )
  @widget(new ComboBoxWidget([new ComboBoxItem("None", "None"), new ComboBoxItem("Full", "Full")]))
  private _meshType: string = "None"

  /**
   * Optional material override for the Full hand mesh. When empty, the Full mesh uses the
   * bundled hand-occluder material. The applied material is cloned per hand; the assigned
   * source asset is never mutated. Can be changed at runtime via {@link fullHandMaterial},
   * before or after the Full mesh finishes loading.
   */
  @input
  @label("Full Hand Material")
  @hint(
    "Optional material override for the Full hand mesh. Leave empty to use the bundled \
hand-occluder material. Applied as a per-hand clone; the source material asset is never modified."
  )
  @allowUndefined
  private _fullHandMaterial: Material | undefined = undefined

  // Joint SceneObjects are bound from the lazy rig prefab after it loads (see bindJoints).
  // They are `undefined` until the rig is loaded — readiness is explicit, never forced by a
  // getter. Public to satisfy the HandVisuals interface (TrackedHand reads them when binding
  // tracking attachment points).
  wrist: SceneObject | undefined
  thumbToWrist: SceneObject | undefined
  thumbBaseJoint: SceneObject | undefined
  thumbKnuckle: SceneObject | undefined
  thumbMidJoint: SceneObject | undefined
  thumbTip: SceneObject | undefined
  indexToWrist: SceneObject | undefined
  indexKnuckle: SceneObject | undefined
  indexMidJoint: SceneObject | undefined
  indexUpperJoint: SceneObject | undefined
  indexTip: SceneObject | undefined
  middleToWrist: SceneObject | undefined
  middleKnuckle: SceneObject | undefined
  middleMidJoint: SceneObject | undefined
  middleUpperJoint: SceneObject | undefined
  middleTip: SceneObject | undefined
  ringToWrist: SceneObject | undefined
  ringKnuckle: SceneObject | undefined
  ringMidJoint: SceneObject | undefined
  ringUpperJoint: SceneObject | undefined
  ringTip: SceneObject | undefined
  pinkyToWrist: SceneObject | undefined
  pinkyKnuckle: SceneObject | undefined
  pinkyMidJoint: SceneObject | undefined
  pinkyUpperJoint: SceneObject | undefined
  pinkyTip: SceneObject | undefined

  // Dependencies
  private handProvider: HandInputData = HandInputData.getInstance()
  private hand!: TrackedHand

  // Lazy-instantiation state. `_loadGeneration` invalidates in-flight Full mesh loads: it is
  // bumped whenever the requested state changes away from the pending load (Full→None,
  // destruction). Full-mesh callbacks capture the generation at request time and a stale
  // callback destroys its result instead of activating it. The rig load is guarded by current
  // state instead (still-wanted + duplicate-root checks in onRigLoaded), because the rig is a
  // shared dependency of the Full mesh and the pin surface and must survive whichever of the
  // two requests is still standing.
  private _loadGeneration = 0
  private _rigRoot: SceneObject | undefined
  private _rigLoadInFlight = false
  private _rigCallbacks: (() => void)[] = []
  private _fullLoadInFlight = false
  private _handMeshFull: RenderMeshVisual | undefined
  private _handMeshPin: RenderMeshVisual | undefined
  private _pinRequested = false
  private _isReady = false
  private _destroyed = false

  // Material ownership: `_defaultFullMaterial` is the bundled occluder captured from the lazy
  // mesh prefab; `_appliedFullMaterial` is the per-hand clone currently assigned to the mesh.
  // Lens has no script API to destroy Material assets, so replaced clones are released by
  // dropping every reference to them (the RMV assignment and this field).
  private _defaultFullMaterial: Material | undefined
  private _appliedFullMaterial: Material | undefined

  private handVisualUpdateEvent: DispatchedUpdateEvent | undefined

  private _isVisible: boolean = true
  private _isHandAvailable: boolean = false
  private _isPhoneInHand: boolean = false

  // Previous-frame visibility flag used to skip redundant SceneObject.enabled writes.
  private _lastAppliedVisibility: boolean | null = null

  // Cached material passes for the applied Full material, to avoid per-frame getPass() bridge
  // crossings in updateFrustumCulling.
  private cachedPasses: Pass[] = []

  // Readiness events. publicApi() returns the Event itself (zero-alloc), exposed lazily via
  // getters to keep own-property count down.
  private readonly _events = {
    ready: new Event<void>(),
    pinMeshReady: new Event<void>()
  }

  // Frustum-cull scratch data; handPositions is filled when the Full mesh becomes ready.
  private frustumCull: FrustumCullData = {
    localMin: new frustumVec3(Infinity, Infinity, Infinity),
    localMax: new frustumVec3(-Infinity, -Infinity, -Infinity),
    isLeftHand: false,
    handPositions: [] as frustumVec3[],
    frustumCullMin: new vec3(0, 0, 0),
    frustumCullMax: new vec3(0, 0, 0)
  }

  /**
   * @internal
   * Display debug rendering for the hand visual.
   */
  private debugModeEnabled = false

  // Deprecated source-compatibility state. Scalar fields add no heap allocations;
  // the override Map remains absent until a legacy caller actually uses it.
  private _legacyVisualSelection = HandVisualSelection.None
  private _overrideMap: Map<SceneObject, HandVisualOverride> | undefined
  private _initialized = false

  /**
   * True once the visible Full hand mesh is instantiated, skinned, and active. False while no
   * Full mesh was requested, while a Full load is still in flight, and after switching back to
   * {@link HandMeshType.None}. A pin-only rig load never sets this to true.
   */
  get isReady(): boolean {
    return this._isReady
  }

  /**
   * Fires when the requested visible Full hand mesh finishes loading and is active. A
   * superseded or cancelled load never fires this event. Fires again for each fresh Full
   * instance after a None → Full round trip.
   */
  get onReady(): PublicApi<void> {
    return this._events.ready.publicApi()
  }

  /**
   * Fires when the pin attachment surface requested with {@link requestHandMeshPin} becomes
   * available. Distinct from {@link onReady}: a pin-only load never fires the visible-mesh
   * readiness event, and vice versa.
   */
  get onPinMeshReady(): PublicApi<void> {
    return this._events.pinMeshReady.publicApi()
  }

  /**
   * Gets the full hand mesh visual, or `undefined` until {@link isReady}.
   * @deprecated directly access `handMeshFull` or `handMeshPin` instead.
   */
  get handMesh(): RenderMeshVisual | undefined {
    return this._handMeshFull
  }

  /**
   * The RenderMeshVisual of the full hand mesh, or `undefined` until {@link isReady}. Reading
   * this never triggers instantiation.
   */
  get handMeshFull(): RenderMeshVisual | undefined {
    return this._handMeshFull
  }

  /**
   * @deprecated The Index/Thumb mesh was removed in version 3. This is always
   * `undefined`. Use {@link handMeshFull} with {@link isReady}/{@link onReady}
   * when a visible hand mesh is required.
   */
  get handMeshIndexThumb(): RenderMeshVisual | undefined {
    return undefined
  }

  /**
   * Legacy version 2 visual style selection. Values round-trip for source compatibility,
   * but `Default` and `AlwaysOn` no longer produce fingertip glow and no value
   * creates or loads a mesh. Visible mesh selection is controlled by {@link meshType}.
   *
   * @deprecated Fingertip glow and visual styles were removed in version 3.
   */
  get visualSelection(): HandVisualSelection {
    return this._legacyVisualSelection
  }

  set visualSelection(selection: HandVisualSelection) {
    this._legacyVisualSelection = selection
  }

  /**
   * Legacy version 2 override bookkeeping. The per-instance Map is allocated only
   * when a caller first accesses it or calls {@link addOverride}; stored entries
   * have no rendering or interaction effect.
   *
   * @deprecated The fingertip-glow override system was removed in version 3.
   */
  get overrideMap(): Map<SceneObject, HandVisualOverride> {
    return (this._overrideMap ??= new Map())
  }

  set overrideMap(overrideMap: Map<SceneObject, HandVisualOverride>) {
    this._overrideMap = overrideMap
  }

  /**
   * True after this component's normal `onAwake` wiring has completed. This does
   * not mean that a lazy Full mesh is ready; use {@link isReady}/{@link onReady}
   * or {@link requestHandMeshPin}/{@link onPinMeshReady} for mesh readiness.
   *
   * @deprecated Normal version 3 lifecycle wiring is automatic.
   */
  get initialized(): boolean {
    return this._initialized === true
  }

  /**
   * Retained as an idempotent source-compatibility no-op. A call before `onAwake`
   * is harmless but does not run lifecycle wiring or synchronously load a rig or
   * mesh. Use {@link isReady}/{@link onReady} or
   * {@link requestHandMeshPin}/{@link onPinMeshReady} for mesh readiness.
   *
   * @deprecated Normal version 3 lifecycle wiring is automatic.
   */
  initialize(): void {}

  /**
   * Stores a legacy override without applying it to rendering or interaction.
   *
   * @deprecated The fingertip-glow override system was removed in version 3.
   */
  addOverride(override: HandVisualOverride): void {
    this.overrideMap.set(override.interactableSceneObject, override)
  }

  /**
   * Removes a stored legacy override using the original return-value semantics.
   * An untouched component returns `false` without allocating a Map.
   *
   * @deprecated The fingertip-glow override system was removed in version 3.
   */
  removeOverride(interactableObject: SceneObject): boolean {
    const overrideMap = this._overrideMap
    if (overrideMap === undefined || !overrideMap.get(interactableObject)) {
      return false
    }
    overrideMap.delete(interactableObject)
    return true
  }

  /**
   * The invisible skinned attachment surface of the left hand, or `undefined` until a
   * {@link requestHandMeshPin} request (or a Full mesh load) has loaded the rig. Always
   * `undefined` on the right hand. Reading this never triggers instantiation — call
   * {@link requestHandMeshPin} and subscribe to {@link onPinMeshReady} instead.
   */
  get handMeshPin(): RenderMeshVisual | undefined {
    return this._handMeshPin
  }

  /**
   * The root SceneObject of the instantiated hand model (parent of the rig and meshes), or
   * `undefined` until the lazy rig has loaded.
   */
  get root(): SceneObject | undefined {
    return this._rigRoot
  }

  /**
   * The requested hand mesh mode. Reports the requested mode immediately, including while an
   * asynchronous Full load is still in flight — use {@link isReady} / {@link onReady} for
   * readiness of the visible mesh.
   */
  get meshType(): HandMeshType {
    return this._meshType as HandMeshType
  }

  /**
   * Sets the hand mesh mode. `Full` starts (at most one) lazy asynchronous load of the hand
   * model; `None` unloads the visible mesh and, unless the pin surface was explicitly
   * requested, the rig as well. A load still in flight when switching back to `None` is
   * invalidated and its late result is destroyed without firing {@link onReady}.
   */
  set meshType(newMeshType: HandMeshType) {
    const normalized = HandVisual.normalizeMeshType(newMeshType as string)
    if (normalized === (this._meshType as HandMeshType)) {
      return
    }
    this._meshType = normalized
    if (normalized === HandMeshType.Full) {
      this.startFullLoad()
    } else {
      this.unloadFullMesh()
    }
  }

  /**
   * The developer-supplied material override for the Full hand mesh, or `undefined` when the
   * bundled hand-occluder material is in use. This is the source asset as assigned — the mesh
   * always renders a per-hand clone of it.
   */
  get fullHandMaterial(): Material | undefined {
    return this._fullHandMaterial
  }

  /**
   * Sets (or clears, with `undefined`) the material override for the Full hand mesh. Setting it
   * before the Full mesh is ready is remembered and applied when loading completes; setting it
   * after readiness replaces the current per-hand clone. Never mutates the supplied asset and
   * never instantiates a Full mesh while {@link meshType} is `None`.
   */
  set fullHandMaterial(material: Material | undefined) {
    if (material === this._fullHandMaterial) {
      return
    }
    this._fullHandMaterial = material
    if (this._handMeshFull !== undefined) {
      this.applyFullMaterial()
    }
  }

  /**
   * Gets whether the hand visual is visible. When false, the hand mesh is not shown regardless
   * of tracking status.
   */
  get isVisible(): boolean {
    return this._isVisible
  }

  /**
   * Sets whether the hand visual is visible. When false, the hand mesh is not shown regardless
   * of tracking status.
   */
  set isVisible(value: boolean) {
    this._isVisible = value
    this.updateVisualsEnabledState()
  }

  /**
   * Requests the left-hand pin attachment surface. This lazily loads the hand rig (a documented
   * exception to "None creates no visual hierarchy": the rig plus the invisible NoDraw pin
   * surface may exist while `meshType` is `None`, but the visible Full mesh is never
   * instantiated or displayed by a pin request). Subscribe to {@link onPinMeshReady} before
   * calling; the event fires once the pin surface is available. No-op on the right hand.
   *
   * Visibility contract: IK never hides the pin surface — on tracking loss (or phone-in-hand)
   * only the visible Full mesh is hidden, and the pin surface stays enabled with its joints
   * frozen at the last tracked pose. Hiding or fading pinned attachments is the consumer's
   * responsibility (e.g. via {@link BaseHand.onHandLost}).
   */
  requestHandMeshPin(): void {
    if (this.handType === "right") {
      log.w("requestHandMeshPin is only supported on the left hand.")
      return
    }
    if (this._destroyed || this._pinRequested) {
      return
    }
    this._pinRequested = true
    // IK never hides the pin surface: if the Full-mesh visibility state machine had disabled
    // the shared rig (e.g. the hand is currently lost), re-evaluate now so the pin surface is
    // handed over in its always-enabled state. No-op while no Full mesh exists.
    this._lastAppliedVisibility = null
    this.updateVisualsEnabledState()
    if (this._handMeshPin !== undefined) {
      this._events.pinMeshReady.invoke()
      return
    }
    this.ensureRig(() => {
      if (!this._destroyed && this._pinRequested && this._handMeshPin !== undefined) {
        this._events.pinMeshReady.invoke()
      }
    })
  }

  onAwake(): void {
    // Map stale serialized values (e.g. legacy "IndexThumb") to None — never to Full, which
    // would instantiate a mesh the project never asked for.
    this._meshType = HandVisual.normalizeMeshType(this._meshType)

    this.removeLegacyHandModel()

    this.hand = this.handProvider.getHand(this.handType === "right" ? "right" : "left")
    this.hand.attachHandVisuals(this)
    this.frustumCull.isLeftHand = this.handType !== "right"

    this.defineScriptEvents()
    this.defineHandEvents()
    this._initialized = true

    if (this._meshType === HandMeshType.Full) {
      this.startFullLoad()
    }
  }

  /**
   * Removes the serialized hand model used before the rig and meshes became lazy prefabs.
   *
   * Lens Studio can preserve a removed prefab child as an instance override when a project
   * intakes a newer IK package. That hierarchy is not owned by the lazy-loading state machine,
   * so leaving it enabled would render an untracked Full occluder even when meshType is None.
   * Match only the old direct-child root for this hand so unrelated direct children survive.
   */
  private removeLegacyHandModel(): void {
    const legacyRootName = this.handType === "right" ? "RightHandModel" : "LeftHandModel"
    for (let i = this.sceneObject.getChildrenCount() - 1; i >= 0; i--) {
      const child = this.sceneObject.getChild(i)
      if (child.name !== legacyRootName) {
        continue
      }
      // Disable before destroy so no stale mesh can render if destruction is deferred by the
      // engine while lifecycle callbacks for the old hierarchy finish.
      child.enabled = false
      child.destroy()
    }
  }

  private static normalizeMeshType(value: string): HandMeshType {
    if (value === HandMeshType.Full) {
      return HandMeshType.Full
    }
    // Empty string is the unserialized-input default (LensifyTS drops non-literal @input
    // initializers). The stale serialized "IndexThumb" value is a recognized deprecated
    // request. Treat both silently as None; warn only for genuinely unknown values.
    if (
      value !== HandMeshType.None &&
      value !== "IndexThumb" &&
      value !== "" &&
      value !== undefined &&
      value !== null
    ) {
      log.w(`Unsupported hand mesh type "${value}" — falling back to "None".`)
    }
    return HandMeshType.None
  }

  private defineScriptEvents() {
    this.createEvent("OnEnableEvent").bind(() => {
      this._isVisible = true
      this.updateVisualsEnabledState()
    })

    this.createEvent("OnDisableEvent").bind(() => {
      this._isVisible = false
      this.updateVisualsEnabledState()
    })

    this.createEvent("OnDestroyEvent").bind(() => {
      this.defineOnDestroyBehavior()
    })
  }

  protected defineOnDestroyBehavior(): void {
    this._destroyed = true
    this._loadGeneration++
    this._rigCallbacks.length = 0
    this._fullLoadInFlight = false
    this._isReady = false
    if (this._overrideMap !== undefined) {
      this._overrideMap.clear()
      this._overrideMap = undefined
    }
    this.destroyUpdateEvent()
    this.releaseFullMesh()
    // Detach BEFORE destroying the rig: detachHandVisuals recreates default attachment points
    // and Keypoint migrates persistent children (e.g. proximity-sensor hosts) off the rig
    // joints. Destroying the rig first would take those children down with it.
    this.hand?.detachHandVisuals(this)
    // The rig is reparented under TrackedHand's owner object at bind time, so destroying this
    // component's SceneObject does not reach it — destroy it explicitly.
    if (this._rigRoot !== undefined) {
      this._rigRoot.destroy()
      this._rigRoot = undefined
      this._handMeshPin = undefined
      this.clearJointBindings()
    }
  }

  private defineHandEvents() {
    validate(this.hand)

    this.hand.onHandFound.add(() => {
      this._isHandAvailable = true
      if (this.handVisualUpdateEvent !== undefined) {
        this.handVisualUpdateEvent.enabled = true
      }
    })

    this.hand.onHandLost.add(() => {
      this._isHandAvailable = false
      this.updateVisualsEnabledState()
      if (this.handVisualUpdateEvent !== undefined) {
        this.handVisualUpdateEvent.enabled = false
      }
    })

    this.hand.onPhoneInHandBegin.add(() => {
      this._isPhoneInHand = true
      this.updateVisualsEnabledState()
    })

    this.hand.onPhoneInHandEnd.add(() => {
      this._isPhoneInHand = false
      this.updateVisualsEnabledState()
    })
  }

  // ==========================================================================
  // Lazy instantiation pipeline
  // ==========================================================================

  private startFullLoad(): void {
    if (this._destroyed || this._isReady || this._fullLoadInFlight) {
      return
    }
    this._fullLoadInFlight = true
    const generation = this._loadGeneration
    this.ensureRig(() => this.loadFullMeshPrefab(generation))
  }

  /**
   * Runs `onRigAvailable` once the shared rig exists. Overlapping Full and pin requests
   * coalesce onto a single rig load — at most one rig instantiation is ever in flight and a
   * duplicate late result is destroyed rather than replacing the active root.
   */
  private ensureRig(onRigAvailable: () => void): void {
    if (this._rigRoot !== undefined) {
      onRigAvailable()
      return
    }
    this._rigCallbacks.push(onRigAvailable)
    if (this._rigLoadInFlight) {
      return
    }
    this._rigLoadInFlight = true
    const prefab = this.handType === "right" ? HandVisual.PREFABS.rightRig : HandVisual.PREFABS.leftRig
    prefab.instantiateAsync(
      this.sceneObject,
      (loadedRoot: SceneObject) => this.onRigLoaded(loadedRoot),
      (error: string) => {
        this._rigLoadInFlight = false
        this._fullLoadInFlight = false
        this._rigCallbacks.length = 0
        log.e(`Hand rig instantiation failed: ${error}`)
      },
      () => {}
    )
  }

  private onRigLoaded(loadedRoot: SceneObject): void {
    this._rigLoadInFlight = false
    const stillWanted =
      !this._destroyed && ((this._meshType as HandMeshType) === HandMeshType.Full || this._pinRequested)
    if (!stillWanted || this._rigRoot !== undefined) {
      // The request was cancelled (Full → None with no pin request), the component died while
      // loading, or a stray duplicate callback arrived — destroy the late result. It must not
      // become active or fire any readiness event.
      loadedRoot.destroy()
      this._rigCallbacks.length = 0
      return
    }
    this._rigRoot = loadedRoot
    this.bindJoints(loadedRoot)
    // Reparents the rig under the tracked hand's owner, binds joint attachment points, and
    // switches ObjectTracking3D to the rig-driven tracking mode. Existing proximity sensors
    // survive this: Keypoint migrates registered children onto the new attachment points.
    this.hand.initHandVisuals()

    if (this.handType !== "right") {
      this._handMeshPin =
        findSceneObjectByName(loadedRoot, "LeftHandMeshPin")?.getComponent("RenderMeshVisual") ?? undefined
      if (this._handMeshPin === undefined) {
        log.e("LeftHandMeshPin not found in the left hand rig prefab.")
      }
    }

    const callbacks = this._rigCallbacks
    this._rigCallbacks = []
    for (let i = 0; i < callbacks.length; i++) {
      callbacks[i]()
    }
  }

  private loadFullMeshPrefab(generation: number): void {
    if (generation !== this._loadGeneration || this._destroyed) {
      return
    }
    validate(this._rigRoot)
    const prefab = this.handType === "right" ? HandVisual.PREFABS.rightMeshFull : HandVisual.PREFABS.leftMeshFull
    prefab.instantiateAsync(
      this._rigRoot,
      (meshObject: SceneObject) => this.onFullMeshLoaded(meshObject, generation),
      (error: string) => {
        this._fullLoadInFlight = false
        log.e(`Full hand mesh instantiation failed: ${error}`)
      },
      () => {}
    )
  }

  private onFullMeshLoaded(meshObject: SceneObject, generation: number): void {
    if (generation !== this._loadGeneration || this._destroyed || this._handMeshFull !== undefined) {
      // Superseded, cancelled, or duplicate — destroy the stray instance; it must not become
      // active or fire onReady.
      meshObject.destroy()
      return
    }
    const meshVisual: RenderMeshVisual | null = meshObject.getComponent("Component.RenderMeshVisual")
    if (meshVisual === null || isNull(meshVisual)) {
      meshObject.destroy()
      this._fullLoadInFlight = false
      log.e("Full hand mesh prefab has no RenderMeshVisual.")
      return
    }
    // Fail closed: stay hidden until the visibility state machine enables the mesh below.
    meshObject.enabled = false

    const rigRoot = this._rigRoot
    validate(rigRoot)
    const skin: Skin | null = rigRoot.getComponent("Component.Skin")
    if (skin !== null && !isNull(skin)) {
      meshVisual.setSkin(skin)
    } else {
      log.e("Hand rig prefab has no Skin component; the Full mesh will not deform.")
    }

    this._handMeshFull = meshVisual
    // The prefab's serialized material is the bundled hand-occluder default.
    this._defaultFullMaterial = meshVisual.mainMaterial ?? undefined
    this.applyFullMaterial()
    meshVisual.setRenderOrder(HAND_MESH_RENDER_ORDER)

    this.initFrustumData()
    this.createUpdateEvent()

    this._fullLoadInFlight = false
    this._isReady = true
    // Replay the latest tracked/phone-in-hand/visibility state: if the hand became tracked
    // while the mesh was loading, it must be visible now, without waiting for another
    // onHandFound edge.
    this._lastAppliedVisibility = null
    this.updateVisualsEnabledState()
    this._events.ready.invoke()
  }

  /**
   * Clones the developer override (or the bundled occluder default) onto the Full mesh. The
   * source asset is never assigned directly, so per-hand pass writes (frustum culling) cannot
   * mutate a shared material. The previously applied clone is released by dropping its
   * references (Materials have no script destroy API).
   */
  private applyFullMaterial(): void {
    const meshVisual = this._handMeshFull
    if (meshVisual === undefined) {
      return
    }
    const source = this._fullHandMaterial ?? this._defaultFullMaterial
    if (source === undefined || isNull(source)) {
      log.e("No material available for the Full hand mesh.")
      return
    }
    const applied = source.clone()
    meshVisual.mainMaterial = applied
    this._appliedFullMaterial = applied
    this.configurePassesForAppliedMaterial()
  }

  /** Sets up user-defined frustum culling on the applied clone and re-caches its passes. */
  private configurePassesForAppliedMaterial(): void {
    this.cachedPasses.length = 0
    const material = this._appliedFullMaterial
    if (material === undefined || isNull(material)) {
      return
    }
    const passCount = material.getPassCount()
    for (let i = 0; i < passCount; i++) {
      const pass = material.getPass(i)
      pass.frustumCullMode = FrustumCullMode.UserDefinedAABB
      pass.frustumCullMin = new vec3(-1, -1, -1)
      pass.frustumCullMax = new vec3(1, 1, 1)
      this.cachedPasses.push(pass)
    }
  }

  private unloadFullMesh(): void {
    // Invalidate any in-flight Full load; a late callback destroys its own result.
    this._loadGeneration++
    this._fullLoadInFlight = false
    this._isReady = false
    this.destroyUpdateEvent()
    this.releaseFullMesh()

    if (this._rigRoot === undefined) {
      return
    }
    if (this._pinRequested) {
      // The rig stays alive (and driven) for the explicitly requested pin surface. The
      // visibility state machine never disables the wrist while a pin is requested (see
      // updateVisualsEnabledState), so the rig is already in the pin's always-enabled state.
      return
    }
    // No pin consumer: strict invariant — None unloads the whole visual hierarchy and restores
    // the non-visual tracking behavior.
    this.hand.unbindHandVisualsJoints(this)
    this._rigRoot.destroy()
    this._rigRoot = undefined
    this._handMeshPin = undefined
    this.clearJointBindings()
  }

  /** Destroys the instantiated Full mesh object and releases the owned material clone. */
  private releaseFullMesh(): void {
    if (this._handMeshFull !== undefined) {
      const meshObject = this._handMeshFull.sceneObject
      if (meshObject !== null && !isNull(meshObject)) {
        meshObject.destroy()
      }
      this._handMeshFull = undefined
    }
    this._appliedFullMaterial = undefined
    this._defaultFullMaterial = undefined
    this.cachedPasses.length = 0
    this._lastAppliedVisibility = null
  }

  private createUpdateEvent(): void {
    if (this.handVisualUpdateEvent !== undefined) {
      this.handVisualUpdateEvent.enabled = this.hand.isTracked()
      return
    }
    const updateDispatcher = LensConfig.getInstance().updateDispatcher
    this.handVisualUpdateEvent = updateDispatcher.createUpdateEvent("HandVisualUpdateEvent")
    this.handVisualUpdateEvent.bind(() => this.onUpdate())
    this.handVisualUpdateEvent.enabled = this.hand.isTracked()
  }

  private destroyUpdateEvent(): void {
    if (this.handVisualUpdateEvent === undefined) {
      return
    }
    LensConfig.getInstance().updateDispatcher.removeEvent(this.handVisualUpdateEvent)
    this.handVisualUpdateEvent = undefined
  }

  private getJointSceneObject(targetSceneObjectName: string, root: SceneObject) {
    const sceneObject = findSceneObjectByName(root, targetSceneObjectName)
    if (sceneObject === null) {
      throw new Error(`${targetSceneObjectName} could not be found in children of SceneObject: ${root.name}`)
    }
    return sceneObject
  }

  private bindJoints(root: SceneObject): void {
    this.wrist = this.getJointSceneObject("wrist", root)
    this.thumbToWrist = this.getJointSceneObject("wrist_to_thumb", root)
    this.thumbBaseJoint = this.getJointSceneObject("thumb-0", root)
    this.thumbKnuckle = this.getJointSceneObject("thumb-1", root)
    this.thumbMidJoint = this.getJointSceneObject("thumb-2", root)
    this.thumbTip = this.getJointSceneObject("thumb-3", root)
    this.indexToWrist = this.getJointSceneObject("wrist_to_index", root)
    this.indexKnuckle = this.getJointSceneObject("index-0", root)
    this.indexMidJoint = this.getJointSceneObject("index-1", root)
    this.indexUpperJoint = this.getJointSceneObject("index-2", root)
    this.indexTip = this.getJointSceneObject("index-3", root)
    this.middleToWrist = this.getJointSceneObject("wrist_to_mid", root)
    this.middleKnuckle = this.getJointSceneObject("mid-0", root)
    this.middleMidJoint = this.getJointSceneObject("mid-1", root)
    this.middleUpperJoint = this.getJointSceneObject("mid-2", root)
    this.middleTip = this.getJointSceneObject("mid-3", root)
    this.ringToWrist = this.getJointSceneObject("wrist_to_ring", root)
    this.ringKnuckle = this.getJointSceneObject("ring-0", root)
    this.ringMidJoint = this.getJointSceneObject("ring-1", root)
    this.ringUpperJoint = this.getJointSceneObject("ring-2", root)
    this.ringTip = this.getJointSceneObject("ring-3", root)
    this.pinkyToWrist = this.getJointSceneObject("wrist_to_pinky", root)
    this.pinkyKnuckle = this.getJointSceneObject("pinky-0", root)
    this.pinkyMidJoint = this.getJointSceneObject("pinky-1", root)
    this.pinkyUpperJoint = this.getJointSceneObject("pinky-2", root)
    this.pinkyTip = this.getJointSceneObject("pinky-3", root)
  }

  private clearJointBindings(): void {
    this.wrist = undefined
    this.thumbToWrist = undefined
    this.thumbBaseJoint = undefined
    this.thumbKnuckle = undefined
    this.thumbMidJoint = undefined
    this.thumbTip = undefined
    this.indexToWrist = undefined
    this.indexKnuckle = undefined
    this.indexMidJoint = undefined
    this.indexUpperJoint = undefined
    this.indexTip = undefined
    this.middleToWrist = undefined
    this.middleKnuckle = undefined
    this.middleMidJoint = undefined
    this.middleUpperJoint = undefined
    this.middleTip = undefined
    this.ringToWrist = undefined
    this.ringKnuckle = undefined
    this.ringMidJoint = undefined
    this.ringUpperJoint = undefined
    this.ringTip = undefined
    this.pinkyToWrist = undefined
    this.pinkyKnuckle = undefined
    this.pinkyMidJoint = undefined
    this.pinkyUpperJoint = undefined
    this.pinkyTip = undefined
  }

  private initFrustumData(): void {
    if (this.frustumCull.handPositions.length === NUM_FRUSTUM_POSITIONS) {
      return
    }
    this.frustumCull.handPositions = Array.from({length: NUM_FRUSTUM_POSITIONS}, () => new frustumVec3())
  }

  // ==========================================================================
  // Per-frame update (exists only while the Full mesh is ready)
  // ==========================================================================

  private onUpdate(): void {
    this.updateFrustumCulling()
    this.updateVisualsEnabledState()
  }

  private updateVisualsEnabledState(): void {
    const meshVisual = this._handMeshFull
    if (meshVisual === undefined) {
      return
    }
    const isVisible = this._isVisible && this._isHandAvailable && !this._isPhoneInHand
    if (isVisible === this._lastAppliedVisibility) {
      return
    }
    this._lastAppliedVisibility = isVisible

    // Pin contract: IK never hides the pin surface. While a pin is requested, the shared rig
    // (whose root the pin surface lives under) stays enabled and only the visible Full mesh
    // toggles; visibility of pin attachments is owned by the pin consumer.
    const wristVisible = isVisible || this._pinRequested
    if (this.wrist !== undefined && this.wrist.enabled !== wristVisible) {
      this.wrist.enabled = wristVisible
    }
    const meshObject = meshVisual.sceneObject
    if (meshObject.enabled !== isVisible) {
      meshObject.enabled = isVisible
    }
  }

  private updateFrustumCulling(): void {
    const meshVisual = this._handMeshFull
    if (meshVisual === undefined || !meshVisual.sceneObject.enabled) {
      return
    }

    const hand = this.hand
    const wrist = hand.wrist
    const frustumCull = this.frustumCull

    const wristPos = wrist.position
    const wristPosX = wristPos.x
    const wristPosY = wristPos.y
    const wristPosZ = wristPos.z

    // Derive right/up/forward axes from a single quat read instead of 3 separate
    // vec3 property reads (5 bridge crossings vs 15).
    const wristRot = wrist.rotation
    const qx = wristRot.x
    const qy = wristRot.y
    const qz = wristRot.z
    const qw = wristRot.w

    const wristRightX = 1 - 2 * (qy * qy + qz * qz)
    const wristRightY = 2 * (qx * qy + qz * qw)
    const wristRightZ = 2 * (qx * qz - qy * qw)

    const wristUpX = 2 * (qx * qy - qz * qw)
    const wristUpY = 1 - 2 * (qx * qx + qz * qz)
    const wristUpZ = 2 * (qy * qz + qx * qw)

    // Lens Studio forward = -Z axis (right-handed), so negate the rotation matrix Z column
    const wristForwardX = -(2 * (qx * qz + qy * qw))
    const wristForwardY = -(2 * (qy * qz - qx * qw))
    const wristForwardZ = -(1 - 2 * (qx * qx + qy * qy))

    const handPositions = frustumCull.handPositions
    handPositions[0] = hand.thumbKnuckle.position
    handPositions[1] = hand.thumbTip.position
    handPositions[2] = hand.indexKnuckle.position
    handPositions[3] = hand.indexMidJoint.position
    handPositions[4] = hand.indexTip.position
    handPositions[5] = hand.wrist.position
    handPositions[6] = hand.middleMidJoint.position
    handPositions[7] = hand.middleTip.position
    handPositions[8] = hand.ringTip.position
    handPositions[9] = hand.pinkyKnuckle.position
    handPositions[10] = hand.pinkyTip.position

    const localMin = frustumCull.localMin
    const localMax = frustumCull.localMax

    const firstPos = handPositions[0]
    const firstRelX = firstPos.x - wristPosX
    const firstRelY = firstPos.y - wristPosY
    const firstRelZ = firstPos.z - wristPosZ

    let minX = firstRelX * wristRightX + firstRelY * wristRightY + firstRelZ * wristRightZ
    let minY = firstRelX * wristUpX + firstRelY * wristUpY + firstRelZ * wristUpZ
    let minZ = firstRelX * wristForwardX + firstRelY * wristForwardY + firstRelZ * wristForwardZ
    let maxX = minX
    let maxY = minY
    let maxZ = minZ

    for (let i = 1; i < NUM_FRUSTUM_POSITIONS; i++) {
      const worldPos = handPositions[i]

      const relX = worldPos.x - wristPosX
      const relY = worldPos.y - wristPosY
      const relZ = worldPos.z - wristPosZ

      const localX = relX * wristRightX + relY * wristRightY + relZ * wristRightZ
      const localY = relX * wristUpX + relY * wristUpY + relZ * wristUpZ
      const localZ = relX * wristForwardX + relY * wristForwardY + relZ * wristForwardZ

      if (localX < minX) minX = localX
      else if (localX > maxX) maxX = localX

      if (localY < minY) minY = localY
      else if (localY > maxY) maxY = localY

      if (localZ < minZ) minZ = localZ
      else if (localZ > maxZ) maxZ = localZ
    }

    localMin.x = minX - FRUSTUM_PADDING
    localMin.y = minY - FRUSTUM_PADDING
    localMin.z = minZ - FRUSTUM_PADDING
    localMax.x = maxX + FRUSTUM_PADDING
    localMax.y = maxY + FRUSTUM_PADDING
    localMax.z = maxZ + FRUSTUM_PADDING

    const frustumCullMin = frustumCull.frustumCullMin
    const frustumCullMax = frustumCull.frustumCullMax
    const passes = this.cachedPasses
    const passCount = passes.length

    if (frustumCull.isLeftHand) {
      frustumCullMin.setXYZ(localMin.x, -localMax.z, localMin.y)
      frustumCullMax.setXYZ(localMax.x, -localMin.z, localMax.y)
    } else {
      frustumCullMin.setXYZ(localMin.x, localMin.y, localMin.z)
      frustumCullMax.setXYZ(localMax.x, localMax.y, localMax.z)
    }

    for (let i = 0; i < passCount; i++) {
      passes[i].frustumCullMin = frustumCullMin
      passes[i].frustumCullMax = frustumCullMax
    }
  }
}
