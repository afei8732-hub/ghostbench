import BaseInteractor, {DEFAULT_SECONDARY_TRIGGER_HOLD_THRESHOLD_MS} from "../../../Core/Interactor/BaseInteractor"
import {InteractorTriggerType} from "../../../Core/Interactor/Interactor"
import WorldCameraFinderProvider from "../../../Providers/CameraProvider/WorldCameraFinderProvider"
import {CursorControllerProvider} from "../../../Providers/CursorControllerProvider/CursorControllerProvider"
import {HandInputData} from "../../../Providers/HandInputData/HandInputData"
import {HandType} from "../../../Providers/HandInputData/HandType"
import {SpringAnimate1D, step1DInstantDrop} from "../../../Utils/springAnimate"
import {CursorAnimator, HAND_CONFIRM_MS, HAND_RELEASE_MS} from "./CursorAnimator"
import {CursorMode} from "./CursorMode"
import {containsHandInput, cursorHandForInput} from "./CursorPresentationStrategy"
import type {CursorViewState, NearFieldCursorSource} from "./CursorViewModel"
import {CursorViewModel} from "./CursorViewModel"
import {
  CursorMaterialHandType,
  CursorVisual,
  CursorVisualConfig,
  CursorVisualMaterialParameters,
  isManipulationMode
} from "./CursorVisual"

const VISIBILITY_THRESHOLD = 0.01
const POSITION_EPSILON_SQ = 1e-4
const SCALE_EPSILON = 1e-2
const ALPHA_EPSILON = 1e-2
// Skip billboard rotation when the unit direction has moved less than about 0.06 degrees.
const BILLBOARD_DIR_EPSILON_SQ = 1e-6
const MIN_LENGTH_SQ = 1e-8

type LocalCursorParameters = {
  worldPosition: vec3
  worldRotation: vec3
  worldScale: vec3
  isShown: boolean
  isTriggering: boolean
  handType: CursorMaterialHandType
} & CursorVisualMaterialParameters

type LocalCursorCoordinatorConfig = {
  parent: SceneObject
  visual?: SceneObject
  interactor: BaseInteractor
  nearFieldSource: NearFieldCursorSource | null
  drawDebug: boolean
  cursorMode: CursorMode
  positionOverride: vec3 | null
  customTexture: Texture | null
  renderOrder: number | null
  defaultTexture: Texture
  requestedVisible: boolean
  onFrameState: (cursorAlpha: number, rayAlpha: number) => void
  onVisibilityChanged: (isShown: boolean) => void
}

/**
 * Creates the mesh host shared by early legacy setup and the local cursor coordinator.
 * @internal
 */
export function createLocalCursorVisual(parent: SceneObject): SceneObject {
  const visual = global.scene.createSceneObject("CursorVisual")
  visual.setParent(parent)

  const visualMesh = visual.createComponent("Component.RenderMeshVisual")
  visualMesh.mesh = requireAsset("./UnitPlane.mesh") as RenderMesh
  visualMesh.mainMaterial = requireAsset("./Cursor.mat") as Material
  return visual
}

function handTypeToMaterial(handType: HandType | null): CursorMaterialHandType {
  if (handType === "left") {
    return CursorMaterialHandType.Left
  }
  if (handType === "right") {
    return CursorMaterialHandType.Right
  }
  return CursorMaterialHandType.NonHand
}

/**
 * Owns an IK-rendered cursor. Legacy hand interactors and non-hand interactors share the local
 * positioning and mesh pipeline while retaining their distinct hand animation inputs.
 *
 * @internal
 */
export class LocalCursorCoordinator {
  readonly visual: SceneObject

  private readonly interactor: BaseInteractor
  private readonly cursorController = CursorControllerProvider.getInstance()
  private readonly cameraTransform = WorldCameraFinderProvider.getInstance().getTransform()
  private readonly cursorVisual: CursorVisual
  private readonly viewModel: CursorViewModel
  private readonly animator: CursorAnimator
  // Exact handedness selects hand-specific resources. The broader flag preserves hand animation
  // for combined input masks, which always remain on the local presentation path.
  private readonly handType: HandType | null
  private readonly hasHandInput: boolean
  private readonly handInputData: HandInputData | null
  private readonly onFrameState: (cursorAlpha: number, rayAlpha: number) => void
  private readonly onVisibilityChanged: (isShown: boolean) => void

  private readonly tempScaleVec = vec3.one()
  private readonly billboardUp = vec3.up()
  private readonly lastCursorPosition = vec3.zero()
  private readonly lastBillboardDirection = vec3.zero()
  private readonly alphaSpring = SpringAnimate1D.snappy(0.25)

  private currentSpringAlpha = 0
  private targetSpringAlpha = 0
  private lastCursorScale = -1
  private lastAppliedOpacity = -1
  private hasAppliedPosition = false
  private hasLastBillboardDirection = false
  private _cursorMode: CursorMode
  private _isShown = false
  private destroyed = false
  private actionTimerHoldProgressOverride: number | null = null
  private actionTimerHoldThresholdOverrideMs = 0

  constructor(config: LocalCursorCoordinatorConfig) {
    this.interactor = config.interactor
    this.onFrameState = config.onFrameState
    this.onVisibilityChanged = config.onVisibilityChanged
    this._cursorMode = config.cursorMode
    this.handType = cursorHandForInput(config.interactor.inputType)
    this.hasHandInput = containsHandInput(config.interactor.inputType)
    this.handInputData = this.handType === null ? null : HandInputData.getInstance()
    this.animator = this.hasHandInput ? new CursorAnimator(HAND_CONFIRM_MS, HAND_RELEASE_MS) : new CursorAnimator(0, 0)

    this.visual = config.visual ?? createLocalCursorVisual(config.parent)
    this.visual.enabled = false
    const cursorVisualConfig: CursorVisualConfig = {
      meshSceneObject: this.visual,
      textures: {disabled: config.defaultTexture}
    }
    this.cursorVisual = new CursorVisual(cursorVisualConfig)
    if (config.customTexture !== null) {
      this.cursorVisual.customTexture = config.customTexture
    }
    this.cursorVisual.cursorMode = config.cursorMode
    if (config.renderOrder !== null) {
      this.cursorVisual.renderOrder = config.renderOrder
    }

    this.viewModel = new CursorViewModel(config.interactor, config.nearFieldSource)
    this.viewModel.positionOverride = config.positionOverride
    this.viewModel.setDebugDraw(config.drawDebug)
    this.viewModel.onCursorUpdate.add(this.onCursorUpdate)

    const eventLabel = `${config.interactor.inputType}`
    this.cursorVisual.onStart(eventLabel)
    if (!config.requestedVisible) {
      this.viewModel.fadeOut(0)
    }
    this.viewModel.enableUpdateEvent(true)
  }

  get cursorPosition(): vec3 | null {
    return this.viewModel.cursorPosition
  }

  get cursorMode(): CursorMode {
    return this._cursorMode
  }

  set cursorMode(mode: CursorMode) {
    this.cursorVisual.cursorMode = mode
    if (this.cursorVisual.cursorMode === mode) {
      this._cursorMode = mode
    }
  }

  set positionOverride(position: vec3 | null) {
    this.viewModel.positionOverride = position
  }

  set customTexture(texture: Texture) {
    this.cursorVisual.customTexture = texture
  }

  set renderOrder(renderOrder: number) {
    this.cursorVisual.renderOrder = renderOrder
  }

  setVisible(visible: boolean, duration: number): void {
    if (visible) {
      this.viewModel.fadeIn(duration)
    } else {
      this.viewModel.fadeOut(duration)
    }
  }

  /** @internal Supplies a cursor-only action-timer state owned by InteractorCursor. */
  setActionTimerOverride(holdProgress: number | null, holdThresholdMs: number): void {
    this.actionTimerHoldProgressOverride = holdProgress
    this.actionTimerHoldThresholdOverrideMs = holdProgress === null ? 0 : holdThresholdMs
  }

  get cursorParameters(): LocalCursorParameters {
    const transform = this.cursorVisual.transform
    return {
      worldPosition: transform.getWorldPosition(),
      worldRotation: transform.getWorldRotation().toEulerAngles(),
      worldScale: transform.getWorldScale(),
      isShown: this._isShown,
      isTriggering: this.animator.isClosed,
      handType: handTypeToMaterial(this.handType),
      ...this.cursorVisual.materialParameters
    }
  }

  destroy(): void {
    if (this.destroyed) {
      return
    }
    this.viewModel.destroy()
    this.cursorVisual.destroy()
    if (!isNull(this.visual)) {
      this.visual.destroy()
    }
    this.destroyed = true
  }

  private onCursorUpdate = (viewState: CursorViewState): void => {
    this.onFrameState(this.viewModel.logicalCursorAlpha, viewState.rayAlpha)

    const trigger = this.interactor.currentTrigger
    this.animator.tick({
      interactionStrength: this.hasHandInput
        ? (this.interactor.interactionStrength ?? 0)
        : viewState.isTriggering
          ? 1
          : 0,
      isPinchTriggerActive: this.hasHandInput ? trigger === InteractorTriggerType.Pinch : viewState.isTriggering,
      nearFieldDistCm: viewState.isNearField ? this.computeNearFieldDistance(viewState.position) : null,
      isPokeTriggerActive: trigger === InteractorTriggerType.Poke,
      // A manipulation-mode cursor is already interacting. Keeping this gate prevents the idle
      // disc from appearing behind manipulation arrows when an explicitly held mode loses its hit.
      isNonInteractable: this.interactor.targetHitInfo === null && !isManipulationMode(this._cursorMode),
      holdTimerProgress: this.actionTimerHoldProgressOverride ?? this.interactor.holdTimerProgress,
      holdThresholdMs:
        this.actionTimerHoldProgressOverride === null
          ? (this.interactor.secondaryTriggerHoldThreshold ?? DEFAULT_SECONDARY_TRIGGER_HOLD_THRESHOLD_MS)
          : this.actionTimerHoldThresholdOverrideMs,
      isSecondaryTriggering: this.interactor.isSecondaryTriggering,
      multipleInteractorsActive: this.cursorController.hasConvergedActiveCursors(),
      handType: handTypeToMaterial(this.handType),
      dtMs: getDeltaTime() * 1000
    })

    this.cursorVisual.pressProgress = this.animator.pressProgress
    this.cursorVisual.baseAlpha = this.animator.baseAlpha
    this.cursorVisual.timerFillAmount = this.animator.timerFillAmount
    this.cursorVisual.timerStartAngle = this.animator.timerStartAngle
    this.cursorVisual.timerThicknessMult = this.animator.timerThicknessMult
    this.cursorVisual.nonInteractableProgress = this.animator.nonInteractableProgress
    this.cursorVisual.strokeArcExtent = this.animator.strokeArcExtent
    this.cursorVisual.strokeArcCenter = this.animator.strokeArcCenter
    this.cursorVisual.unifyingProgress = this.animator.unifyingProgress
    this.cursorVisual.unifyingAlpha = this.animator.unifyingAlpha

    this.applyTransform(viewState)
  }

  private applyTransform(viewState: CursorViewState): void {
    this.targetSpringAlpha = viewState.cursorAlpha
    this.currentSpringAlpha = step1DInstantDrop(this.currentSpringAlpha, this.targetSpringAlpha, this.alphaSpring)

    if (Math.abs(this.currentSpringAlpha - this.lastAppliedOpacity) > ALPHA_EPSILON) {
      this.cursorVisual.overallOpacity = this.currentSpringAlpha
      this.lastAppliedOpacity = this.currentSpringAlpha

      const isVisible = this.currentSpringAlpha > VISIBILITY_THRESHOLD
      if (isVisible !== this._isShown) {
        this.visual.enabled = isVisible
        if (isVisible) {
          // A hidden cursor may have accumulated mode and material changes. Snap and flush those
          // values before its first visible frame instead of replaying the hidden transition.
          this.cursorVisual.snapBlendsAndFlush()
        }
        this.cursorVisual.enableUpdateEvent(isVisible)
        this._isShown = isVisible
        this.onVisibilityChanged(isVisible)
      }
    }

    if (!viewState.cursorEnabled) {
      return
    }

    if (!this.hasAppliedPosition || viewState.position.distanceSquared(this.lastCursorPosition) > POSITION_EPSILON_SQ) {
      this.cursorVisual.transform.setWorldPosition(viewState.position)
      this.lastCursorPosition.copyFrom(viewState.position)
      this.hasAppliedPosition = true
    }

    if (Math.abs(viewState.scale - this.lastCursorScale) > SCALE_EPSILON) {
      this.tempScaleVec.fill(viewState.scale)
      this.cursorVisual.transform.setWorldScale(this.tempScaleVec)
      this.lastCursorScale = viewState.scale
    }

    const direction = this.cameraTransform.getWorldPosition()
    direction.subInPlace(viewState.position)
    const directionLengthSquared = direction.lengthSquared
    if (directionLengthSquared <= MIN_LENGTH_SQ) {
      return
    }

    direction.uniformScaleInPlace(1 / Math.sqrt(directionLengthSquared))
    if (
      this.hasLastBillboardDirection &&
      direction.distanceSquared(this.lastBillboardDirection) <= BILLBOARD_DIR_EPSILON_SQ
    ) {
      return
    }

    this.lastBillboardDirection.copyFrom(direction)
    this.hasLastBillboardDirection = true
    this.cursorVisual.transform.setWorldRotation(quat.lookAt(direction, this.billboardUp))
  }

  private computeNearFieldDistance(cursorPosition: vec3): number | null {
    if (this.handType === null || this.handInputData === null) {
      return null
    }
    const fingerPosition = this.handInputData.getHand(this.handType).indexTip?.position
    return fingerPosition === undefined ? null : fingerPosition.distance(cursorPosition)
  }
}
