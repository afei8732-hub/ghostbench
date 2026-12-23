import {HandInteractor} from "../../../Core/HandInteractor/HandInteractor"
import BaseInteractor, {DEFAULT_SECONDARY_TRIGGER_HOLD_THRESHOLD_MS} from "../../../Core/Interactor/BaseInteractor"
import {InteractorTriggerType} from "../../../Core/Interactor/Interactor"
import {HandCursorCoordinator, HandCursorFrameState} from "../../../Core/SpecsInteraction/HandCursorCoordinator"
import {interactionRuntime} from "../../../Core/SpecsInteraction/InteractionRuntime"
import {CursorControllerProvider} from "../../../Providers/CursorControllerProvider/CursorControllerProvider"
import {HandType} from "../../../Providers/HandInputData/HandType"
import Event from "../../../Utils/Event"
import {LensConfig} from "../../../Utils/LensConfig"
import NativeLogger from "../../../Utils/NativeLogger"
import {DispatchedUpdateEvent} from "../../../Utils/UpdateDispatcher"
import {validate} from "../../../Utils/validate"
import {RAY_VISIBILITY_THRESHOLD} from "../InteractorRayVisual/InteractorRayVisual"
import {ACTION_TIMER_WAIT_MS} from "./CursorAnimator"
import type {CursorController} from "./CursorController"
import {CursorMode, isCursorMode} from "./CursorMode"
import {cursorHandForInput, selectCursorPresentation} from "./CursorPresentationStrategy"
import {CursorMaterialHandType, CursorVisualMaterialParameters} from "./CursorVisual"
import {createLocalCursorVisual, LocalCursorCoordinator} from "./LocalCursorCoordinator"

// CursorMode lives in its own module to keep CursorVisual out of an import
// cycle with this file; re-exported here so the public import path is stable.
export {CursorMode}

// External callers provide already-visible progress, so encode it into IK's
// standard context-menu envelope before publishing through the same cursor path.
// Refresh SpecsInteractionModule cursor state before default-priority LateUpdate visual sinks
// consume it.
const HAND_CURSOR_READBACK_PRIORITY = 1
const DEFAULT_CURSOR_TEXTURE = requireAsset("./disabled.png") as Texture

function handInteractorForCursor(interactor: BaseInteractor | null): HandInteractor | null {
  return interactor instanceof HandInteractor ? interactor : null
}

function handTypeToMaterial(handType: HandType | null): CursorMaterialHandType {
  if (handType === "left") return CursorMaterialHandType.Left
  if (handType === "right") return CursorMaterialHandType.Right
  return CursorMaterialHandType.NonHand
}

export type CursorParameters = {
  worldPosition: vec3
  worldRotation: vec3
  worldScale: vec3
  /** Whether IK's built-in cursor presentation is currently visible. */
  isShown: boolean

  /** @deprecated v3 — use `masterAlpha` (visual is no longer driven by maxAlpha). */
  maxAlpha?: number
  /** @deprecated v3 — use `baseAlpha` (no separate outline in v3). */
  outlineAlpha?: number
  /** @deprecated v3 — outline offset has no v3 equivalent; always 0. */
  outlineOffset?: number
  /** @deprecated v3 — squish has no v3 equivalent; always 1. */
  circleSquishScale?: number
  /** @deprecated v3 — use the animator's `isClosed` instead. */
  isTriggering?: boolean
  /** @deprecated v3 — read `interactor.inputType` or use {@link CursorMaterialHandType} via the cursor material. */
  handType?: CursorMaterialHandType
  /** @deprecated v3 — call {@link CursorControllerProvider.hasConvergedActiveCursors}. */
  multipleInteractorsActive?: boolean
} & CursorVisualMaterialParameters

const TAG = "InteractorCursor"

type ModuleHandCursorPresentation = {
  kind: "module-hand"
  hand: HandType
  coordinator: HandCursorCoordinator
  frame: HandCursorFrameState | null
  lateUpdateEvent: DispatchedUpdateEvent
}

type LocalCursorPresentation = {
  kind: "local"
  coordinator: LocalCursorCoordinator
}

type CursorPresentation = ModuleHandCursorPresentation | LocalCursorPresentation

/** A temporary request to keep this cursor hidden until the lease is released. */
export interface CursorVisibilitySuppression {
  release(): void
}

const RELEASED_VISIBILITY_SUPPRESSION: CursorVisibilitySuppression = {release: () => {}}

/** A temporary request to keep this cursor visible until the lease is released. */
export interface CursorVisibilityReveal {
  release(): void
}

const RELEASED_VISIBILITY_REVEAL: CursorVisibilityReveal = {release: () => {}}

/** A temporary request that drives the standard IK cursor action-timer arc. */
export interface CursorActionTimerProgressOverride {
  /** Updates the visible fill amount. Values outside [0, 1] are clamped. */
  update(progress: number): void
  release(): void
}

type ActionTimerProgressRequest = {
  progress: number
}

const RELEASED_ACTION_TIMER_PROGRESS_OVERRIDE: CursorActionTimerProgressOverride = {
  update: () => {},
  release: () => {}
}

/** A temporary request that locks this cursor to a caller-owned world position. */
export interface CursorPositionOverride {
  update(position: vec3): void
  release(): void
}

type CursorPositionRequest = {
  position: vec3
}

const RELEASED_CURSOR_POSITION_OVERRIDE: CursorPositionOverride = {
  update: () => {},
  release: () => {}
}

/**
 * Presents one interactor cursor. SpecsInteractionModule-backed hands publish module policy and read-back;
 * legacy hands, Preview, and non-hand interactors use a local IK-rendered cursor.
 *
 * The presentation lifetimes are mutually exclusive. This component owns the serialized API and
 * lifecycle while each coordinator owns its path-specific state.
 */
@component
export class InteractorCursor extends BaseScriptComponent {
  @input("Component.ScriptComponent")
  @allowUndefined
  @hint(
    "Reference to the component that this cursor will visualize. The cursor will update its position and appearance \
based on the interactor's state."
  )
  _interactor?: BaseInteractor

  @input
  @hint("Enable debug rendering for this cursor (cone collider, center ray, and closest-point helpers)")
  drawDebug: boolean = false

  private log = new NativeLogger(TAG)

  private presentation: CursorPresentation | null = null

  private _cursorAlpha: number = 0.0
  private _rayAlpha: number = 0.0
  private _wasRayVisible: boolean = false

  /**
   * Cursor-channel opacity resolved from targeting and depth.
   *
   * This value remains available while IK's built-in cursor presentation is hidden or
   * visibility-suppressed so a Lens-owned cursor can reuse IK positioning and opacity. Use
   * {@link cursorParameters}.isShown or {@link cursorParameters}.masterAlpha when the built-in
   * presentation state is required instead. The value is zero while this component is disabled
   * or destroyed, and while the Ray channel is selected.
   */
  public get cursorAlpha(): number {
    return this._cursorAlpha
  }

  /** @internal Coherent module hand cursor/ray snapshot from this cursor's most recent LateUpdate. */
  public get moduleHandCursorState(): HandCursorFrameState | null {
    return this.presentation?.kind === "module-hand" ? this.presentation.frame : null
  }

  /**
   * @internal Whether this cursor and its ray use SpecsInteractionModule read-back.
   *
   * The selection is available before either component's Start event so serialized component
   * order cannot make a module-backed ray choose the local update path.
   */
  public get usesModuleHandPresentation(): boolean {
    if (this.presentation !== null) {
      return this.presentation.kind === "module-hand"
    }
    const interactor = this.interactor
    if (interactor === null) {
      return false
    }
    const handInteractor = handInteractorForCursor(interactor)
    const hand = handInteractor === null ? null : cursorHandForInput(handInteractor.inputType)
    return selectCursorPresentation(interactionRuntime().getRuntimeProfile(), hand) === "module-hand"
  }

  private cursorController = CursorControllerProvider.getInstance()
  private _isShown = false
  private requestedVisible = true
  private visibilitySuppressionCount = 0
  private visibilityRevealCount = 0
  private lifecycleEnabled = true
  private lastPublishedVisible: boolean | null = null
  private lastPublishedDuration: number | null = null
  private isDestroyed = false
  private requestedPositionOverride: vec3 | null = null
  private pendingCustomTexture: Texture | null = null
  private pendingRenderOrder: number | null = null
  private readonly actionTimerProgressRequests: ActionTimerProgressRequest[] = []
  private readonly cursorPositionRequests: CursorPositionRequest[] = []

  // Events
  private onEnableChangedEvent = new Event<boolean>()
  private onRayVisibilityChangedEvent = new Event<boolean>()

  /**
   * Called whenever the cursor changes enabled state (showing / hiding the cursor visual).
   */
  onEnableChanged = this.onEnableChangedEvent.publicApi()

  /**
   * Called whenever the ray visibility changes (becomes visible or invisible based on rayAlpha threshold).
   */
  onRayVisibilityChanged = this.onRayVisibilityChangedEvent.publicApi()

  // Ray alpha
  public get rayAlpha(): number {
    return this._rayAlpha
  }

  public set rayAlpha(value: number) {
    this._rayAlpha = value

    const isNowVisible = value > RAY_VISIBILITY_THRESHOLD

    if (isNowVisible !== this._wasRayVisible) {
      this._wasRayVisible = isNowVisible
      this.onRayVisibilityChangedEvent.invoke(isNowVisible)
    }
  }

  // Show / Hide
  /**
   * Shows the built-in cursor visual. This does not change {@link cursorAlpha}.
   * @param duration - The fade in duration for locally rendered cursors. Device hand fades are
   * controlled by SpecsInteractionModule.
   */
  public show(duration: number = 0.2): void {
    this.requestedVisible = true
    this.publishEffectiveVisibility(duration)
  }

  /**
   * Hides the built-in cursor visual. This does not change {@link cursorAlpha}.
   * @param duration - The fade out duration for locally rendered cursors. Device hand fades are
   * controlled by SpecsInteractionModule.
   */
  public hide(duration: number = 0.2): void {
    this.requestedVisible = false
    this.publishEffectiveVisibility(duration)
  }

  /**
   * Temporarily suppresses this cursor without overwriting its owner's show/hide request.
   * Suppressions compose: the cursor becomes visible again only after every active lease is
   * released and its owner still requests visibility.
   */
  public acquireVisibilitySuppression(): CursorVisibilitySuppression {
    if (this.isDestroyed) {
      return RELEASED_VISIBILITY_SUPPRESSION
    }

    this.visibilitySuppressionCount++
    this.publishEffectiveVisibility(0)

    let released = false
    return {
      release: () => {
        if (released) {
          return
        }
        released = true
        this.visibilitySuppressionCount--
        this.publishEffectiveVisibility(0)
      }
    }
  }

  /**
   * Temporarily reveals this cursor without overwriting its owner's show/hide request. Reveals
   * compose, and an active suppression still wins. Releasing the final reveal restores the
   * owner's current request.
   */
  public acquireVisibilityReveal(): CursorVisibilityReveal {
    if (this.isDestroyed) {
      return RELEASED_VISIBILITY_REVEAL
    }

    this.visibilityRevealCount++
    this.publishEffectiveVisibility(0)

    let released = false
    return {
      release: () => {
        if (released) {
          return
        }
        released = true
        this.visibilityRevealCount--
        this.publishEffectiveVisibility(0)
      }
    }
  }

  /**
   * Temporarily drives the standard IK long-hold arc without synthesizing an Interactable or a
   * secondary trigger. The supplied progress is the visible arc fill, so callers can own their
   * gesture latency while retaining IK's native/local cursor treatment.
   *
   * Requests compose using newest-active-wins semantics. Releasing the newest request restores the
   * previous request, if any; releasing the final request returns the cursor to its Interactor's
   * ordinary secondary-trigger timer.
   */
  public acquireActionTimerProgressOverride(): CursorActionTimerProgressOverride {
    if (this.isDestroyed) {
      return RELEASED_ACTION_TIMER_PROGRESS_OVERRIDE
    }

    const request: ActionTimerProgressRequest = {progress: 0}
    this.actionTimerProgressRequests.push(request)
    this.publishActionTimerProgressOverride()

    let released = false
    return {
      update: (progress: number) => {
        if (released || this.isDestroyed) {
          return
        }
        request.progress = Math.max(0, Math.min(Number.isFinite(progress) ? progress : 0, 1))
        if (this.actionTimerProgressRequests[this.actionTimerProgressRequests.length - 1] === request) {
          this.publishActionTimerProgressOverride()
        }
      },
      release: () => {
        if (released) {
          return
        }
        released = true
        const index = this.actionTimerProgressRequests.indexOf(request)
        if (index !== -1) {
          this.actionTimerProgressRequests.splice(index, 1)
          this.publishActionTimerProgressOverride()
        }
      }
    }
  }

  private publishActionTimerProgressOverride(): void {
    const presentation = this.presentation
    if (presentation === null) {
      return
    }
    const request = this.actionTimerProgressRequests[this.actionTimerProgressRequests.length - 1]
    if (request === undefined) {
      presentation.coordinator.setActionTimerOverride(null, 0)
      return
    }

    const waitFraction = ACTION_TIMER_WAIT_MS / DEFAULT_SECONDARY_TRIGGER_HOLD_THRESHOLD_MS
    const encodedHoldProgress = waitFraction + (1 - waitFraction) * request.progress
    presentation.coordinator.setActionTimerOverride(encodedHoldProgress, DEFAULT_SECONDARY_TRIGGER_HOLD_THRESHOLD_MS)
  }

  private get effectiveVisible(): boolean {
    return (this.requestedVisible || this.visibilityRevealCount > 0) && this.visibilitySuppressionCount === 0
  }

  private publishEffectiveVisibility(duration: number): void {
    const presentation = this.presentation
    const visible = this.effectiveVisible
    if (presentation === null) {
      return
    }

    if (presentation.kind === "module-hand") {
      if (visible === this.lastPublishedVisible) {
        return
      }
      presentation.coordinator.setVisible(visible)
    } else {
      if (visible === this.lastPublishedVisible && duration === this.lastPublishedDuration) {
        return
      }
      presentation.coordinator.setVisible(visible, duration)
      this.lastPublishedDuration = duration
    }
    this.lastPublishedVisible = visible
  }

  // Init
  /** Initializes the cursor. Called by {@link CursorController} after creation. */
  init(_caller: CursorController) {}

  // Interactor
  set interactor(interactor: BaseInteractor) {
    validate(interactor, "InteractorCursor cannot have an undefined Interactor reference.")

    if (this.interactor !== null) {
      this.log.f(`InteractorCursor's Interactor has already been set to: ${this.interactor?.sceneObject?.name}`)
    }

    this._interactor = interactor as BaseInteractor
  }

  get interactor(): BaseInteractor | null {
    return this._interactor ?? null
  }

  // Cursor position
  /**
   * Get the world position of this interactor's cursor visual.
   */
  get cursorPosition(): vec3 | null {
    const position = this.getCursorPositionForFrame()
    if (position === null) {
      return null
    }
    return this.presentation?.kind === "module-hand" ? position.clone() : position
  }

  /**
   * @internal
   * Returns a borrowed position from this cursor's current frame. The value may be reused or
   * replaced during the next frame update; callers must consume it synchronously without mutation.
   */
  getCursorPositionForFrame(): vec3 | null {
    const presentation = this.presentation
    if (presentation?.kind === "module-hand") {
      const frame = presentation.frame
      return frame !== null && frame.cursor.isTracked ? frame.cursor.position : null
    }
    return presentation?.kind === "local" ? presentation.coordinator.cursorPosition : null
  }

  /**
   * Set the world position of this interactor's cursor visual.
   * SpecsInteractionModule rejects non-finite cursor locks, so non-null overrides must contain
   * finite components to keep IK's requested position consistent with the rendered cursor.
   * @param position - vec3 of the worldPosition, null to revert to default raycast behavior.
   */
  set cursorPosition(position: vec3 | null) {
    this.validateCursorPosition(position)
    this.requestedPositionOverride = position
    this.publishEffectiveCursorPositionOverride()
  }

  /**
   * Temporarily locks the cursor to a world position without overwriting its owner's
   * {@link cursorPosition} request. Requests compose using newest-active-wins semantics and the
   * owner's position is restored after the final lease is released.
   */
  public acquireCursorPositionOverride(position: vec3): CursorPositionOverride {
    this.validateCursorPosition(position)
    if (this.isDestroyed) {
      return RELEASED_CURSOR_POSITION_OVERRIDE
    }

    const request: CursorPositionRequest = {position: position.clone()}
    this.cursorPositionRequests.push(request)
    this.publishEffectiveCursorPositionOverride()

    let released = false
    return {
      update: (nextPosition: vec3) => {
        if (released || this.isDestroyed) {
          return
        }
        this.validateCursorPosition(nextPosition)
        request.position.copyFrom(nextPosition)
        if (this.cursorPositionRequests[this.cursorPositionRequests.length - 1] === request) {
          this.publishEffectiveCursorPositionOverride()
        }
      },
      release: () => {
        if (released) {
          return
        }
        released = true
        const index = this.cursorPositionRequests.indexOf(request)
        if (index !== -1) {
          this.cursorPositionRequests.splice(index, 1)
          this.publishEffectiveCursorPositionOverride()
        }
      }
    }
  }

  private validateCursorPosition(position: vec3 | null): void {
    if (
      position !== null &&
      (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z))
    ) {
      throw new Error("InteractorCursor cursorPosition must contain finite values or be null.")
    }
  }

  private get effectiveCursorPositionOverride(): vec3 | null {
    const request = this.cursorPositionRequests[this.cursorPositionRequests.length - 1]
    return request?.position ?? this.requestedPositionOverride
  }

  private publishEffectiveCursorPositionOverride(): void {
    const presentation = this.presentation
    if (presentation !== null) {
      presentation.coordinator.positionOverride = this.effectiveCursorPositionOverride
    }
  }

  // Cursor mode
  private _cursorMode: CursorMode = CursorMode.Auto

  /**
   * Set the {@link CursorMode}. Auto/Disabled/Custom render the pointer family;
   * Translate/ScaleTopLeft/ScaleTopRight render the manipulation family. The
   * cursor visual eases the family blend between the two — no material swap.
   */
  set cursorMode(mode: CursorMode) {
    if (!isCursorMode(mode)) {
      this.log.w("Ignoring an unsupported cursor mode.")
      return
    }
    if (mode === this._cursorMode) {
      return
    }
    const presentation = this.presentation
    if (mode === CursorMode.Custom && this.pendingCustomTexture === null) {
      const willRenderLocally =
        presentation?.kind === "local" || (presentation === null && this.willUseLocalPresentation())
      if (willRenderLocally) {
        throw new Error("InteractorCursor requires customTexture before CursorMode.Custom.")
      }
    }
    if (presentation?.kind === "module-hand") {
      presentation.coordinator.cursorMode = mode
      this._cursorMode = mode
      return
    }
    if (presentation === null) {
      this._cursorMode = mode
      return
    }
    presentation.coordinator.cursorMode = mode
    this._cursorMode = mode
  }

  get cursorMode(): CursorMode {
    return this._cursorMode
  }

  /**
   * Set the {@link Texture} of the cursor when using {@link CursorMode}.Custom.
   * Must explicitly set the {@link CursorMode} to Custom before the texture appears.
   */
  set customTexture(texture: Texture) {
    this.pendingCustomTexture = texture
    if (this.presentation?.kind === "local") {
      this.presentation.coordinator.customTexture = texture
    }
  }

  /**
   * Set the render order of the cursor visual.
   */
  set renderOrder(renderOrder: number) {
    this.pendingRenderOrder = renderOrder
    if (this.presentation?.kind === "local") {
      this.presentation.coordinator.renderOrder = renderOrder
    }
  }

  /**
   * Returns the transform and material parameters of the cursor to allow other
   * cursor implementations to re-use the same values.
   */
  get cursorParameters(): CursorParameters {
    const presentation = this.presentation
    if (presentation?.kind !== "local") {
      // SpecsInteractionModule renders hand cursors without exposing its transform or resolved
      // material parameters. Preserve this compatibility snapshot using module cursor read-back
      // for position and opacity, IK state for interaction fields, and neutral defaults for the
      // remaining renderer-only values. If resolved visual read-back becomes available, project it
      // here instead of reconstructing the module's animation.
      const livePosition = presentation?.frame?.cursor.position
      const worldPosition = livePosition === undefined ? vec3.zero() : livePosition.clone()
      const masterAlpha = this._isShown ? this._cursorAlpha : 0
      return {
        worldPosition,
        worldRotation: vec3.zero(),
        worldScale: vec3.one(),
        isShown: this._isShown,
        progress: 0,
        baseAlpha: masterAlpha,
        masterAlpha,
        timerFillAmount: this.interactor?.holdTimerProgress ?? 0,
        timerStartAngle: 0,
        timerThicknessMult: 0,
        nonInteractableProgress: 0,
        strokeArcExtent: 0,
        strokeArcCenter: 0,
        unifyingProgress: 0,
        unifyingAlpha: 0,
        useTexture: false,
        cursorTexture: this.pendingCustomTexture ?? DEFAULT_CURSOR_TEXTURE,
        maxAlpha: masterAlpha,
        outlineAlpha: masterAlpha,
        outlineOffset: 0,
        circleSquishScale: 1,
        isTriggering: this.interactor?.currentTrigger !== InteractorTriggerType.None,
        handType: handTypeToMaterial(presentation?.hand ?? null),
        multipleInteractorsActive: this.cursorController.hasConvergedActiveCursors()
      }
    }
    const localParameters = presentation.coordinator.cursorParameters

    return {
      ...localParameters,
      // Deprecated v1/v2 fields — kept populated for backward compatibility.
      maxAlpha: localParameters.masterAlpha,
      outlineAlpha: localParameters.baseAlpha,
      outlineOffset: 0,
      circleSquishScale: 1,
      handType: localParameters.handType,
      multipleInteractorsActive: this.cursorController.hasConvergedActiveCursors()
    }
  }

  /**
   * Local cursor mesh for legacy hands, Preview, and non-hand interactors.
   *
   * @deprecated Portable cursor consumers should use {@link show}, {@link hide},
   * {@link cursorPosition}, {@link cursorMode}, and cursor read-back. Module-backed device hand
   * cursors are rendered by SpecsInteractionModule and return `null` here.
   */
  visual: SceneObject | null = null

  // Lifecycle
  onAwake(): void {
    this.defineScriptEvents()
    const profile = interactionRuntime().getRuntimeProfile()
    const interactor = this.interactor
    const handInteractor = handInteractorForCursor(interactor)
    const hand = handInteractor === null ? null : cursorHandForInput(handInteractor.inputType)
    if (profile.kind !== "specs" || (interactor !== null && selectCursorPresentation(profile, hand) === "local")) {
      this.visual = createLocalCursorVisual(this.getSceneObject())
      this.visual.enabled = false
    }
  }

  private defineScriptEvents(): void {
    this.createEvent("OnEnableEvent").bind(() => this.onEnabled())
    this.createEvent("OnDisableEvent").bind(() => this.onDisabled())
    this.createEvent("OnDestroyEvent").bind(() => this.onDestroy())
    this.createEvent("OnStartEvent").bind(() => this.onStart())
  }

  private onEnabled(): void {
    this.lifecycleEnabled = true
    const presentation = this.presentation
    if (presentation?.kind === "module-hand") {
      presentation.coordinator.resume()
      presentation.lateUpdateEvent.enabled = true
    }
    this.show()
  }

  private onDisabled(): void {
    this.lifecycleEnabled = false
    this.hide()
    this._cursorAlpha = 0
    this.rayAlpha = 0
    this.setShown(false)
    const presentation = this.presentation
    if (presentation?.kind === "module-hand") {
      presentation.coordinator.suspend()
      // The suspended coordinator skips read-back and policy work. Its LateUpdate remains active
      // only to reconcile the hidden claim if SpecsInteractionModule replaces the hand handle.
    }
  }

  private onStart(): void {
    const interactor = this.interactor
    if (interactor === null) {
      this.log.f("InteractorCursor must have an Interactor set immediately after initialization.")
      return
    }

    const handInteractor = handInteractorForCursor(interactor)
    const hand = handInteractor === null ? null : cursorHandForInput(handInteractor.inputType)
    const presentationKind = selectCursorPresentation(interactionRuntime().getRuntimeProfile(), hand)
    if (!this.cursorController.registerCursor(this, undefined, presentationKind === "module-hand")) {
      return
    }

    if (presentationKind === "module-hand" && hand !== null && handInteractor !== null) {
      this.startHandPath(hand, handInteractor)
      return
    }

    this.startLocalPath(interactor, handInteractor)
  }

  private startHandPath(hand: HandType, interactor: HandInteractor): void {
    const coordinator = new HandCursorCoordinator(hand, interactor)
    coordinator.cursorMode = this._cursorMode
    coordinator.positionOverride = this.effectiveCursorPositionOverride
    coordinator.setVisible(this.effectiveVisible)
    this.lastPublishedVisible = this.effectiveVisible

    const eventLabel = `${interactor.inputType}`
    const lateUpdateEvent = LensConfig.getInstance().updateDispatcher.createLateUpdateEvent(
      `InteractorCursorModuleUpdate_${eventLabel}`,
      this.onHandLateUpdate,
      HAND_CURSOR_READBACK_PRIORITY
    )
    this.presentation = {kind: "module-hand", hand, coordinator, frame: null, lateUpdateEvent}
    this.publishActionTimerProgressOverride()
    lateUpdateEvent.enabled = true
  }

  private startLocalPath(interactor: BaseInteractor, nearFieldSource: HandInteractor | null): void {
    const coordinator = new LocalCursorCoordinator({
      parent: this.getSceneObject(),
      visual: this.visual ?? undefined,
      interactor,
      nearFieldSource,
      drawDebug: this.drawDebug,
      cursorMode: this._cursorMode,
      positionOverride: this.effectiveCursorPositionOverride,
      customTexture: this.pendingCustomTexture,
      renderOrder: this.pendingRenderOrder,
      defaultTexture: DEFAULT_CURSOR_TEXTURE,
      requestedVisible: this.effectiveVisible,
      onFrameState: this.onLocalFrameState,
      onVisibilityChanged: this.setShown
    })
    this.presentation = {kind: "local", coordinator}
    this.publishActionTimerProgressOverride()
    this.lastPublishedVisible = this.effectiveVisible
    this.lastPublishedDuration = null
    this.visual = coordinator.visual
  }

  private onHandLateUpdate = (): void => {
    const presentation = this.presentation
    if (presentation?.kind !== "module-hand" || !presentation.lateUpdateEvent.enabled) {
      return
    }
    const frame = presentation.coordinator.update()
    presentation.frame = frame
    this._cursorAlpha = this.lifecycleEnabled ? frame.cursorAlpha : 0
    this.rayAlpha = this.lifecycleEnabled ? frame.rayAlpha : 0
    this.setShown(this.lifecycleEnabled && frame.cursorVisible)
  }

  private onLocalFrameState = (cursorAlpha: number, rayAlpha: number): void => {
    this._cursorAlpha = this.lifecycleEnabled ? cursorAlpha : 0
    this.rayAlpha = this.lifecycleEnabled ? rayAlpha : 0
  }

  private setShown = (isShown: boolean): void => {
    if (isShown === this._isShown) {
      return
    }
    this._isShown = isShown
    this.onEnableChangedEvent.invoke(isShown)
  }

  private willUseLocalPresentation(): boolean {
    const interactor = this.interactor
    const handInteractor = handInteractorForCursor(interactor)
    const hand = handInteractor === null ? null : cursorHandForInput(handInteractor.inputType)
    return selectCursorPresentation(interactionRuntime().getRuntimeProfile(), hand) === "local"
  }

  // Cleanup
  private onDestroy(): void {
    this.lifecycleEnabled = false
    this.isDestroyed = true
    this.cursorController.deregisterCursor(this)
    const presentation = this.presentation
    if (presentation?.kind === "module-hand") {
      LensConfig.getInstance().updateDispatcher.removeEvent(presentation.lateUpdateEvent)
      presentation.coordinator.destroy()
    } else if (presentation?.kind === "local") {
      presentation.coordinator.destroy()
    } else if (this.visual !== null && !isNull(this.visual)) {
      this.visual.destroy()
    }
    this.presentation = null
    this.actionTimerProgressRequests.length = 0
    this.cursorPositionRequests.length = 0
    this.lastPublishedVisible = null
    this.lastPublishedDuration = null
    this._cursorAlpha = 0
    this._rayAlpha = 0
    this._wasRayVisible = false
    this._isShown = false
    this.visual = null
  }
}
