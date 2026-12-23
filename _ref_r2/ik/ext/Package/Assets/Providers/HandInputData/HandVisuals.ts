import {HandMeshType, HandVisualOverride, HandVisualSelection} from "../../Components/Interaction/HandVisual/HandVisual"
import {PublicApi} from "../../Utils/Event"

/**
 * Provides the (lazily instantiated) visual representation attached to the {@link BaseHand}.
 *
 * The visible hand model is loaded asynchronously: every mesh/root/joint accessor returns
 * `undefined` until the corresponding lazy load completes. Reading an accessor never triggers
 * instantiation — request the visible mesh by setting {@link meshType} to
 * {@link HandMeshType.Full} (and observe {@link isReady}/{@link onReady}), or request the
 * left-hand pin surface with {@link requestHandMeshPin} (and observe {@link onPinMeshReady}).
 */
export interface HandVisuals {
  /**
   * The RenderMeshVisual of the full hand mesh, or `undefined` until ready.
   * @deprecated directly access {@link handMeshFull} or {@link handMeshPin} instead.
   */
  readonly handMesh: RenderMeshVisual | undefined

  /**
   * Reference to the RenderMeshVisual of the full hand mesh, or `undefined` until
   * {@link isReady}.
   */
  readonly handMeshFull: RenderMeshVisual | undefined

  /**
   * @deprecated The Index/Thumb mesh was removed in version 3. This is always
   * `undefined`. Use {@link handMeshFull} with {@link isReady}/{@link onReady}
   * when a visible hand mesh is required.
   */
  readonly handMeshIndexThumb: RenderMeshVisual | undefined

  /**
   * Reference to the invisible skinned RenderMeshVisual used as a pin attachment surface
   * (left hand only), or `undefined` until a {@link requestHandMeshPin} request (or a Full
   * mesh load) has loaded the rig. Always `undefined` on the right hand.
   */
  readonly handMeshPin: RenderMeshVisual | undefined

  /**
   * The root {@link SceneObject}, parent of the hand rig and hand mesh, or `undefined` until
   * the lazy rig has loaded.
   */
  readonly root: SceneObject | undefined

  /**
   * The {@link SceneObject} of the wrist joint
   */
  readonly wrist: SceneObject | undefined

  /**
   * The {@link SceneObject} of the thumbToWrist joint
   */
  readonly thumbToWrist: SceneObject | undefined

  /**
   * The {@link SceneObject} of the thumbBaseJoint joint
   */
  readonly thumbBaseJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the thumbKnuckle joint
   */
  readonly thumbKnuckle: SceneObject | undefined

  /**
   * The {@link SceneObject} of the thumbMidJoint joint
   */
  readonly thumbMidJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the thumbTip joint
   */
  readonly thumbTip: SceneObject | undefined

  /**
   * The {@link SceneObject} of the indexToWrist joint
   */
  readonly indexToWrist: SceneObject | undefined

  /**
   * The {@link SceneObject} of the indexKnuckle joint
   */
  readonly indexKnuckle: SceneObject | undefined

  /**
   * The {@link SceneObject} of the indexMidJoint joint
   */
  readonly indexMidJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the indexUpperJoint joint
   */
  readonly indexUpperJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the indexTip joint
   */
  readonly indexTip: SceneObject | undefined

  /**
   * The {@link SceneObject} of the middleToWrist joint
   */
  readonly middleToWrist: SceneObject | undefined

  /**
   * The {@link SceneObject} of the middleKnuckle joint
   */
  readonly middleKnuckle: SceneObject | undefined

  /**
   * The {@link SceneObject} of the middleMidJoint joint
   */
  readonly middleMidJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the middleUpperJoint joint
   */
  readonly middleUpperJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the middleTip joint
   */
  readonly middleTip: SceneObject | undefined

  /**
   * The {@link SceneObject} of the ringToWrist joint
   */
  readonly ringToWrist: SceneObject | undefined

  /**
   * The {@link SceneObject} of the ringKnuckle joint
   */
  readonly ringKnuckle: SceneObject | undefined

  /**
   * The {@link SceneObject} of the ringMidJoint joint
   */
  readonly ringMidJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the ringUpperJoint joint
   */
  readonly ringUpperJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the ringTip joint
   */
  readonly ringTip: SceneObject | undefined

  /**
   * The {@link SceneObject} of the pinkyToWrist joint
   */
  readonly pinkyToWrist: SceneObject | undefined

  /**
   * The {@link SceneObject} of the pinkyKnuckle joint
   */
  readonly pinkyKnuckle: SceneObject | undefined

  /**
   * The {@link SceneObject} of the pinkyMidJoint joint
   */
  readonly pinkyMidJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the pinkyUpperJoint joint
   */
  readonly pinkyUpperJoint: SceneObject | undefined

  /**
   * The {@link SceneObject} of the pinkyTip joint
   */
  readonly pinkyTip: SceneObject | undefined

  /**
   * Legacy version 2 visual style selection. Values round-trip for source compatibility,
   * but `Default` and `AlwaysOn` no longer produce fingertip glow and no value
   * creates or loads a mesh. Visible mesh selection is controlled by {@link meshType}.
   *
   * @deprecated Fingertip glow and visual styles were removed in version 3.
   */
  visualSelection: HandVisualSelection

  /**
   * Gets or sets the requested hand mesh mode (None or Full). The getter reports the requested
   * mode immediately, including while an asynchronous Full load is in flight.
   */
  meshType: HandMeshType

  /**
   * Gets or sets whether the hand visual is visible. When false, the hand mesh is not shown
   * regardless of tracking status.
   */
  isVisible: boolean

  /**
   * True after this component's normal `onAwake` wiring has completed. This does
   * not mean that a lazy Full mesh is ready; use {@link isReady}/{@link onReady}
   * or {@link requestHandMeshPin}/{@link onPinMeshReady} for mesh readiness.
   *
   * @deprecated Normal version 3 lifecycle wiring is automatic.
   */
  readonly initialized: boolean

  /**
   * Retained as an idempotent source-compatibility no-op. A call before `onAwake`
   * is harmless but does not run lifecycle wiring or synchronously load a rig or mesh.
   * Use {@link isReady}/{@link onReady} or
   * {@link requestHandMeshPin}/{@link onPinMeshReady} for mesh readiness.
   *
   * @deprecated Normal version 3 lifecycle wiring is automatic.
   */
  initialize(): void

  /**
   * Stores a legacy override without applying it to rendering or interaction.
   *
   * @deprecated The fingertip-glow override system was removed in version 3.
   */
  addOverride(override: HandVisualOverride): void

  /**
   * Removes a stored legacy override using the original return-value semantics.
   *
   * @deprecated The fingertip-glow override system was removed in version 3.
   */
  removeOverride(interactableObject: SceneObject): boolean

  /**
   * Optional material override for the Full hand mesh. `undefined` means the bundled
   * hand-occluder material is used. The applied material is always a per-hand clone; the
   * source asset is never mutated. May be set before or after readiness.
   */
  fullHandMaterial: Material | undefined

  /**
   * True once the visible Full hand mesh is instantiated and active. False while no Full mesh
   * is requested or while a load is in flight. Pin-only readiness never sets this to true.
   */
  readonly isReady: boolean

  /**
   * Fires when the requested visible Full hand mesh finishes loading. A superseded or
   * cancelled load never fires this event.
   */
  readonly onReady: PublicApi<void>

  /**
   * Fires when the pin attachment surface requested with {@link requestHandMeshPin} becomes
   * available. Distinct from {@link onReady}.
   */
  readonly onPinMeshReady: PublicApi<void>

  /**
   * Requests the left-hand pin attachment surface, lazily loading the hand rig if needed
   * (without ever instantiating or displaying the visible Full mesh). No-op on the right hand.
   */
  requestHandMeshPin(): void
}
