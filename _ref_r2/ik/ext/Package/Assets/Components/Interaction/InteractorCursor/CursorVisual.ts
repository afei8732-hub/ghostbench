// ─────────────────────────────────────────────────────────────────────────────
// CursorVisual — the cursor's single render sink.
//
// One cloned material draws every cursor mode. Three blended shader uniforms pick
// what is rendered: `cursorRenderMode` chooses the family — pointer (Auto /
// Disabled / Custom) or manipulation (Translate / corner scale) — `manipMode`
// chooses the layout within the manipulation family, and `useTexture` mixes the
// texture modes (Disabled / Custom) over the procedural result. All three ease
// toward their targets over FAMILY_TRANSITION_S so mode changes morph rather than
// pop. Known limit: textured→textured (Disabled↔Custom) cannot crossfade — the
// shader has a single cursorTexture sampler, so the texture swaps instantly.
//
// CursorAnimator owns the interaction logic and feeds animation state in through
// setters. This class only caches those values and, once per frame, flushes the
// ones that changed to the GPU. Visibility and master-alpha smoothing live on
// the parent InteractorCursor.
// ─────────────────────────────────────────────────────────────────────────────

import {LensConfig} from "../../../Utils/LensConfig"
import {moveToward} from "../../../Utils/mathUtils"
import NativeLogger from "../../../Utils/NativeLogger"
import {DispatchedUpdateEvent} from "../../../Utils/UpdateDispatcher"
import {validate} from "../../../Utils/validate"
import {CursorMode} from "./CursorMode"

const TAG = "CursorVisual"

export type CursorVisualTextureConfig = {
  disabled: Texture
}

export type CursorVisualConfig = {
  meshSceneObject: SceneObject
  textures: CursorVisualTextureConfig
}

/** Snapshot of the live material state, exposed via {@link InteractorCursor.cursorParameters}. */
export type CursorVisualMaterialParameters = {
  /**
   * Back-compat name for the `pressProgress` uniform. This type flows into the
   * public {@link InteractorCursor.cursorParameters} API consumed by custom cursor
   * implementations — do not rename to `pressProgress`.
   */
  progress: number
  baseAlpha: number
  /** Final opacity of IK's built-in cursor presentation after show/hide policy. */
  masterAlpha: number
  timerFillAmount: number
  timerStartAngle: number
  timerThicknessMult: number
  nonInteractableProgress: number
  strokeArcExtent: number
  strokeArcCenter: number
  unifyingProgress: number
  unifyingAlpha: number
  useTexture: boolean
  cursorTexture: Texture
}

/** The cursor material encodes hand identity as a signed scalar. */
export const enum CursorMaterialHandType {
  Left = -1,
  NonHand = 0,
  Right = 1
}

/** `cursorRenderMode` endpoints — the shader blends between them. */
const enum RenderMode {
  Pointer = 0,
  Manipulation = 1
}

/** `manipMode` endpoints — the manipulation layout the shader draws. */
const enum ManipLayout {
  ScaleLeft = -1,
  Translate = 0,
  ScaleRight = 1
}

const DEFAULT_RENDER_ORDER = 100
const DEFAULT_SCALE = new vec3(2.5, 2.5, 2.5)
const EPSILON = 1e-4

/** Seconds for the render-mode and manip-layout blends to settle. */
const FAMILY_TRANSITION_S = 0.2

// Pointer-family shader design constants.
const STROKE_RADIUS = 0.2
const POINTER_CORE_SCALE = 0.5
const MATERIAL_POINTER_CORE_RADIUS = 0.25
const MATERIAL_STROKE_THICKNESS = 0.05
const MATERIAL_TIMER_RADIUS = 0.2
const MATERIAL_TIMER_THICKNESS = 0.05
const BASE_POINTER_CORE_SCALE_MULTIPLIER = 1.35
const BASE_STROKE_SCALE_MULTIPLIER = 2.0

// Manipulation-family shader design constants.
const MANIP_CORE_RADIUS = 0.1
const ARROW_DISTANCE = 0.4
const ARROW_HEIGHT = 0.14
const ARROW_BASE_HALF = 0.14
const ARROW_ROUNDING = 0.035
const PRESS_SCALE = 1.0
const PRESS_DISTANCE = 0.15

type ModeSelectors = {
  /** Manipulation layout, or null for pointer-family modes. */
  layout: ManipLayout | null
  useTexture: boolean
}

/**
 * Per-mode render selectors, keyed exhaustively: adding a {@link CursorMode}
 * without updating this table is a compile error. Texture *sources* stay
 * imperative in the setter — they are runtime values (config / customTexture).
 * Safe at module scope because CursorMode lives in its own cycle-free module.
 */
const MODE_SELECTORS: Record<CursorMode, ModeSelectors> = {
  [CursorMode.Auto]: {layout: null, useTexture: false},
  [CursorMode.Disabled]: {layout: null, useTexture: true},
  [CursorMode.Custom]: {layout: null, useTexture: true},
  [CursorMode.Translate]: {layout: ManipLayout.Translate, useTexture: false},
  [CursorMode.ScaleTopLeft]: {layout: ManipLayout.ScaleLeft, useTexture: false},
  [CursorMode.ScaleTopRight]: {layout: ManipLayout.ScaleRight, useTexture: false}
}

/** True for modes that render the manipulation family. */
export function isManipulationMode(mode: CursorMode): boolean {
  const selectors: ModeSelectors | undefined = MODE_SELECTORS[mode]
  return selectors !== undefined && selectors.layout !== null
}

/**
 * A numeric shader uniform with deferred, change-gated upload.
 *
 * Setters write {@link value} freely each frame; {@link flush} pushes it to the
 * pass only once it has moved past EPSILON, so steady uniforms cost nothing.
 */
class CachedUniform {
  private rendered: number

  constructor(
    private readonly pass: Pass,
    private readonly name: string,
    public value: number
  ) {
    pass[name] = value
    this.rendered = value
  }

  flush(): void {
    if (Math.abs(this.value - this.rendered) > EPSILON) {
      this.pass[this.name] = this.value
      this.rendered = this.value
    }
  }
}

export class CursorVisual {
  private readonly logger = new NativeLogger(TAG)

  private readonly sceneObject: SceneObject
  private readonly _transform: Transform
  private readonly visual: RenderMeshVisual
  private readonly material: Material
  private updateEvent?: DispatchedUpdateEvent

  private _cursorMode = CursorMode.Auto
  private _useTexture = false
  private _materialTexture: Texture | null = null
  private _customTexture: Texture | null = null

  // Family selectors ease toward these goals; pointer modes leave the manip
  // layout untouched so a later manip transition resumes from where it left off.
  private targetRenderMode: RenderMode = RenderMode.Pointer
  private targetManipLayout: ManipLayout = ManipLayout.Translate
  private targetTextureMix = 0
  // Set when a blend target changes while the update event is disabled (hidden
  // cursor); tells snapBlendsAndFlush a snap is required, not just a flush.
  private targetsChangedWhileDisabled = false

  /**
   * Every change-tracked uniform. Setters update `.value`; {@link onUpdate}
   * flushes the whole set, uploading only those that changed. Keys are listed
   * explicitly so a typo'd accessor fails to compile instead of at runtime.
   */
  private readonly uniforms: {
    renderMode: CachedUniform
    manipLayout: CachedUniform
    textureMix: CachedUniform
    masterAlpha: CachedUniform
    pressProgress: CachedUniform
    baseAlpha: CachedUniform
    timerFillAmount: CachedUniform
    timerStartAngle: CachedUniform
    timerThicknessMult: CachedUniform
    nonInteractableProgress: CachedUniform
    strokeArcExtent: CachedUniform
    strokeArcCenter: CachedUniform
    unifyingProgress: CachedUniform
    unifyingAlpha: CachedUniform
  }
  private readonly flushList: CachedUniform[]

  // Material parameter snapshot, reused across reads to avoid per-call allocation.
  // Values are placeholders — the materialParameters getter overwrites every field.
  private readonly _materialParameters: CursorVisualMaterialParameters = {
    progress: 0,
    baseAlpha: 0,
    masterAlpha: 0,
    timerFillAmount: 0,
    timerStartAngle: 0,
    timerThicknessMult: 0,
    nonInteractableProgress: 0,
    strokeArcExtent: 0,
    strokeArcCenter: 0,
    unifyingProgress: 0,
    unifyingAlpha: 0,
    useTexture: false,
    cursorTexture: null as unknown as Texture
  }

  constructor(private readonly config: CursorVisualConfig) {
    this.sceneObject = config.meshSceneObject
    this._transform = this.sceneObject.getTransform()
    const visual = this.sceneObject.getComponent("Component.RenderMeshVisual")
    validate(visual, "CursorVisual requires a RenderMeshVisual on the mesh SceneObject.")
    this.visual = visual

    this.material = this.visual.mainMaterial.clone()
    this.visual.mainMaterial = this.material

    const pass = this.material.mainPass
    this.applyDesignConstants(pass)

    this.uniforms = {
      renderMode: new CachedUniform(pass, "cursorRenderMode", RenderMode.Pointer),
      manipLayout: new CachedUniform(pass, "manipMode", ManipLayout.Translate),
      textureMix: new CachedUniform(pass, "useTexture", 0),
      masterAlpha: new CachedUniform(pass, "masterAlpha", 0),
      pressProgress: new CachedUniform(pass, "pressProgress", 0),
      baseAlpha: new CachedUniform(pass, "baseAlpha", 0.5),
      timerFillAmount: new CachedUniform(pass, "timerFillAmount", 0),
      timerStartAngle: new CachedUniform(pass, "timerStartAngle", Math.PI / 2),
      timerThicknessMult: new CachedUniform(pass, "timerThicknessMult", 0),
      nonInteractableProgress: new CachedUniform(pass, "nonInteractableProgress", 0),
      strokeArcExtent: new CachedUniform(pass, "strokeArcExtent", Math.PI * 2),
      strokeArcCenter: new CachedUniform(pass, "strokeArcCenter", 0),
      unifyingProgress: new CachedUniform(pass, "unifyingProgress", 0),
      unifyingAlpha: new CachedUniform(pass, "unifyingAlpha", 0)
    }
    this.flushList = Object.values(this.uniforms)

    this.renderOrder = DEFAULT_RENDER_ORDER
    this._transform.setWorldScale(DEFAULT_SCALE)
  }

  /** Writes the write-once design constants and shared tint to the pass. */
  private applyDesignConstants(pass: Pass): void {
    pass.strokeRadius = STROKE_RADIUS
    pass.pointerCoreScale = POINTER_CORE_SCALE
    pass.materialPointerCoreRadius = MATERIAL_POINTER_CORE_RADIUS
    pass.materialStrokeThickness = MATERIAL_STROKE_THICKNESS
    pass.materialTimerRadius = MATERIAL_TIMER_RADIUS
    pass.materialTimerThickness = MATERIAL_TIMER_THICKNESS
    pass.basePointerCoreScaleMultiplier = BASE_POINTER_CORE_SCALE_MULTIPLIER
    pass.baseStrokeScaleMultiplier = BASE_STROKE_SCALE_MULTIPLIER

    pass.manipCoreRadius = MANIP_CORE_RADIUS
    pass.arrowDistance = ARROW_DISTANCE
    pass.arrowHeight = ARROW_HEIGHT
    pass.arrowBaseHalf = ARROW_BASE_HALF
    pass.arrowRounding = ARROW_ROUNDING
    pass.pressScale = PRESS_SCALE
    pass.pressDistance = PRESS_DISTANCE

    pass.baseColor = new vec4(1, 1, 1, 1)
    // The manipulation family always draws its center core.
    pass.showManipCore = 1
  }

  // Transform
  get transform(): Transform {
    return this._transform
  }

  // Lifecycle
  onStart(eventLabel?: string): void {
    const dispatcher = LensConfig.getInstance().updateDispatcher
    const nameSuffix = eventLabel ?? this.sceneObject.name
    this.updateEvent = dispatcher.createUpdateEvent(`CursorVisualUpdate_${nameSuffix}`, () => this.onUpdate())
    this.updateEvent.enabled = false
  }

  enableUpdateEvent(enabled: boolean): void {
    if (this.updateEvent) {
      this.updateEvent.enabled = enabled
    }
  }

  destroy(): void {
    if (this.updateEvent) {
      LensConfig.getInstance().updateDispatcher.removeEvent(this.updateEvent)
      this.updateEvent = undefined
    }
  }

  // Animation-state setters (called by InteractorCursor each frame)
  /** Visual progression from idle ring (0) to pressed unified circle (1). */
  set pressProgress(value: number) {
    this.uniforms.pressProgress.value = value
  }

  /** Base opacity: 0.5 when released, 1.0 when pressed. */
  set baseAlpha(value: number) {
    this.uniforms.baseAlpha.value = value
  }

  /** Final cursor opacity (already spring-smoothed by the parent). */
  set overallOpacity(opacity: number) {
    this.uniforms.masterAlpha.value = opacity
  }

  get overallOpacity(): number {
    return this.uniforms.masterAlpha.value
  }

  /** Timer arc fill amount, 0 (empty) to 1 (full). */
  set timerFillAmount(value: number) {
    this.uniforms.timerFillAmount.value = value
  }

  /** Timer arc start angle in radians. */
  set timerStartAngle(value: number) {
    this.uniforms.timerStartAngle.value = value
  }

  /** Timer arc thickness multiplier for ramp-in and thin-out. */
  set timerThicknessMult(value: number) {
    this.uniforms.timerThicknessMult.value = value
  }

  /** 0 when hovering over an interactable, 1 when not. */
  set nonInteractableProgress(value: number) {
    this.uniforms.nonInteractableProgress.value = value
  }

  /** Stroke arc extent in radians. 2π for a full ring, π for a half in two-hand mode. */
  set strokeArcExtent(value: number) {
    this.uniforms.strokeArcExtent.value = value
  }

  /** Stroke arc center angle in radians. Positioned by hand type. */
  set strokeArcCenter(value: number) {
    this.uniforms.strokeArcCenter.value = value
  }

  /** Two-hand unifying circle grow progress, 0 (hidden) to 1 (full). */
  set unifyingProgress(value: number) {
    this.uniforms.unifyingProgress.value = value
  }

  /** Two-hand unifying circle release fade alpha. */
  set unifyingAlpha(value: number) {
    this.uniforms.unifyingAlpha.value = value
  }

  // Texture mode. The boolean is the target state; the shader-side mix eases
  // toward it in onUpdate so textured<->procedural transitions morph.
  set useTexture(useTexture: boolean) {
    if (useTexture === this._useTexture) {
      return
    }
    this._useTexture = useTexture
    this.targetTextureMix = useTexture ? 1 : 0
    this.markTargetsChangedIfIdle()
  }

  get useTexture(): boolean {
    return this._useTexture
  }

  set materialTexture(texture: Texture) {
    if (texture === this._materialTexture) {
      return
    }
    this.material.mainPass.cursorTexture = texture
    this._materialTexture = texture
  }

  get materialTexture(): Texture | null {
    return this._materialTexture
  }

  set customTexture(texture: Texture) {
    if (texture === this._customTexture) {
      return
    }
    if (this._cursorMode === CursorMode.Custom) {
      this.materialTexture = texture
    }
    this._customTexture = texture
  }

  get customTexture(): Texture | null {
    return this._customTexture
  }

  /**
   * Sets the {@link CursorMode}. Auto/Disabled/Custom render the pointer family;
   * Translate/ScaleTopLeft/ScaleTopRight render the manipulation family. The
   * family and layout blends are retargeted here and eased in {@link onUpdate} —
   * no material swap occurs.
   */
  set cursorMode(mode: CursorMode) {
    if (mode === this._cursorMode) {
      return
    }

    const selectors: ModeSelectors | undefined = MODE_SELECTORS[mode]
    if (selectors === undefined) {
      this.logger.w(`CursorVisual received unsupported mode: ${mode}`)
      return
    }

    if (mode === CursorMode.Disabled) {
      this.materialTexture = this.config.textures.disabled
    } else if (mode === CursorMode.Custom) {
      validate(this.customTexture)
      this.materialTexture = this.customTexture
    }
    this.useTexture = selectors.useTexture

    this.targetRenderMode = selectors.layout === null ? RenderMode.Pointer : RenderMode.Manipulation
    if (selectors.layout !== null) {
      this.targetManipLayout = selectors.layout
    }
    this._cursorMode = mode
    this.markTargetsChangedIfIdle()
  }

  get cursorMode(): CursorMode {
    return this._cursorMode
  }

  // Render order
  set renderOrder(renderOrder: number) {
    this.visual.setRenderOrder(renderOrder)
  }

  get renderOrder(): number {
    return this.visual.getRenderOrder()
  }

  get materialParameters(): CursorVisualMaterialParameters {
    const p = this._materialParameters
    p.progress = this.uniforms.pressProgress.value
    p.baseAlpha = this.uniforms.baseAlpha.value
    p.masterAlpha = this.uniforms.masterAlpha.value
    p.timerFillAmount = this.uniforms.timerFillAmount.value
    p.timerStartAngle = this.uniforms.timerStartAngle.value
    p.timerThicknessMult = this.uniforms.timerThicknessMult.value
    p.nonInteractableProgress = this.uniforms.nonInteractableProgress.value
    p.strokeArcExtent = this.uniforms.strokeArcExtent.value
    p.strokeArcCenter = this.uniforms.strokeArcCenter.value
    p.unifyingProgress = this.uniforms.unifyingProgress.value
    p.unifyingAlpha = this.uniforms.unifyingAlpha.value
    // JS-side caches back the snapshot (their setters are the only pass writers),
    // so reads cost no host crossings. useTexture stays the boolean target even
    // while the shader-side mix eases. cursorTexture falls back to the built-in
    // disabled icon before any textured mode is entered: the public type is
    // non-null, and the old material shipped a default texture, so external
    // custom-cursor implementations have never had to handle null here.
    p.useTexture = this._useTexture
    p.cursorTexture = this._materialTexture ?? this.config.textures.disabled
    return p
  }

  // Per-frame flush. The dt fetch (a host crossing) is skipped once every blend
  // has settled — the steady state; the flush walk still runs so uniforms written
  // by the animation-state setters upload on their next frame.
  private onUpdate(): void {
    if (
      this.uniforms.renderMode.value !== this.targetRenderMode ||
      this.uniforms.manipLayout.value !== this.targetManipLayout ||
      this.uniforms.textureMix.value !== this.targetTextureMix
    ) {
      this.advanceFamilyBlends(getDeltaTime())
    }
    for (let i = 0; i < this.flushList.length; i++) {
      this.flushList[i].flush()
    }
  }

  /** Eases the family, layout, and texture selectors toward their retargeted goals. */
  private advanceFamilyBlends(dtSeconds: number): void {
    const step = dtSeconds / FAMILY_TRANSITION_S

    const renderMode = this.uniforms.renderMode
    renderMode.value = moveToward(renderMode.value, this.targetRenderMode, step)

    // Snap across opposite-signed layouts; easing through 0 would render the
    // Translate layout (full-size side arrows) mid-transition.
    const manipLayout = this.uniforms.manipLayout
    if (manipLayout.value * this.targetManipLayout < 0) {
      manipLayout.value = this.targetManipLayout
    } else {
      manipLayout.value = moveToward(manipLayout.value, this.targetManipLayout, step)
    }

    const textureMix = this.uniforms.textureMix
    textureMix.value = moveToward(textureMix.value, this.targetTextureMix, step)
  }

  /**
   * Uploads all pending uniform values, and — only if a blend target changed
   * while the update event was disabled — jumps the blends to their targets.
   * Called when the cursor becomes visible again: without the snap, a mode
   * change made while hidden would visibly morph on reappearance. A blend that
   * was merely mid-ease when a transient hide occurred is NOT snapped, so a
   * one-frame visibility blip resumes the morph instead of popping it.
   */
  snapBlendsAndFlush(): void {
    if (this.targetsChangedWhileDisabled) {
      this.targetsChangedWhileDisabled = false
      this.uniforms.renderMode.value = this.targetRenderMode
      this.uniforms.manipLayout.value = this.targetManipLayout
      this.uniforms.textureMix.value = this.targetTextureMix
    }
    for (let i = 0; i < this.flushList.length; i++) {
      this.flushList[i].flush()
    }
  }

  private markTargetsChangedIfIdle(): void {
    if (this.updateEvent === undefined || !this.updateEvent.enabled) {
      this.targetsChangedWhileDisabled = true
    }
  }
}
