import BaseInteractor from "../../../Core/Interactor/BaseInteractor"
import {Interactor, InteractorInputType, InteractorTriggerType} from "../../../Core/Interactor/Interactor"
import WorldCameraFinderProvider from "../../../Providers/CameraProvider/WorldCameraFinderProvider"
import {LensConfig} from "../../../Utils/LensConfig"
import {SpringAnimate1D} from "../../../Utils/springAnimate"
import {DispatchedUpdateEvent} from "../../../Utils/UpdateDispatcher"
import {InteractorCursor} from "../InteractorCursor/InteractorCursor"

/**
 * The alpha threshold below which the ray is considered invisible and update events are disabled.
 */
export const RAY_VISIBILITY_THRESHOLD = 0.01
const RAY_POSITION_EPSILON_SQ = 1e-4
const RAY_DIRECTION_EPSILON_SQ = 1e-6
const RAY_SCALAR_EPSILON = 1e-3

/**
 * Renders a 3D model to visualize an Interactor's ray, connecting the Interactor's origin to the target cursor
 * position. Its length and opacity is driven by the state of a corresponding InteractorCursor.
 */
@component
export class InteractorRayVisual extends BaseScriptComponent {
  /**
   * Reference to the Interactor component that this ray will visualize.
   */
  _interactor?: BaseInteractor

  /**
   * A reference to the InteractorCursor that controls this ray's endpoint and opacity. This is typically set by the
   * CursorController.
   */
  cursor?: InteractorCursor

  private _rayMaterial?: Material
  private updateEvent: DispatchedUpdateEvent | undefined
  private _isTriggering = false
  private triggerAmountSpring = SpringAnimate1D.smooth(0.2)
  private currentTriggerAmount = 0.0
  private targetTriggerAmount = 0.0

  private modelVisual: SceneObject | null = null
  private modelMesh: RenderMeshVisual | null = null
  private modelTransform: Transform | null = null
  private readonly rayUp = new vec3(0, 1, 0)
  private readonly rayDirection = new vec3(0, 0, 0)
  private readonly rayScale = new vec3(20, 0, 20)
  private readonly lastStartPoint = new vec3(Number.NaN, 0, 0)
  private readonly lastDirection = new vec3(Number.NaN, 0, 0)
  private lastDistance = Number.NaN
  private lastOpacity = Number.NaN
  private lastTriggerAmount = Number.NaN

  private readonly triggerOffValue: number = 0.0
  private readonly triggerOnValue: number = 1.0

  private isRayEnabled: boolean = true
  private isRayVisible: boolean = false
  private usesModuleHandPresentation: boolean = false
  private onRayVisibilityChangedUnsubscribe: (() => void) | null = null

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("OnEnableEvent").bind(() => {
      this.isRayEnabled = true
      this.updateEventEnabledState()
    })
    this.createEvent("OnDisableEvent").bind(() => {
      this.isRayEnabled = false
      this.updateEventEnabledState()
    })
    this.createEvent("OnDestroyEvent").bind(() => this.onDestroy())
  }

  onStart(): void {
    this.createModelVisual()

    const inputType = this.interactor?.inputType ?? InteractorInputType.None
    this.usesModuleHandPresentation = this.cursor?.usesModuleHandPresentation ?? false
    const dispatcher = LensConfig.getInstance().updateDispatcher
    const eventName = `InteractorRayVisualUpdate_${inputType}`
    this.updateEvent = this.usesModuleHandPresentation
      ? dispatcher.createLateUpdateEvent(eventName, () => this.update())
      : dispatcher.createUpdateEvent(eventName, () => this.update())

    if (this.cursor) {
      this.onRayVisibilityChangedUnsubscribe = this.cursor.onRayVisibilityChanged.add((isVisible) => {
        this.isRayVisible = isVisible
        this.updateEventEnabledState()
      })

      this.isRayVisible = this.cursor.rayAlpha > RAY_VISIBILITY_THRESHOLD
    } else {
      this.isRayVisible = false
    }

    this.updateEventEnabledState()

    this.currentTriggerAmount = this.triggerOffValue
    this.targetTriggerAmount = this.triggerOffValue
  }

  private updateEventEnabledState(): void {
    if (this.updateEvent) {
      const shouldBeEnabled = this.isRayEnabled && this.isRayVisible

      if (this.updateEvent.enabled && !shouldBeEnabled) {
        this.hideVisual()
      }

      this.updateEvent.enabled = shouldBeEnabled
    }
  }

  private hideVisual(): void {
    if (this.modelVisual?.enabled) {
      this.modelVisual.enabled = false
    }
  }

  /**
   * Clean up.
   */
  onDestroy(): void {
    if (this.modelVisual) {
      this.modelVisual.destroy()
    }
    if (this.updateEvent) {
      LensConfig.getInstance().updateDispatcher.removeEvent(this.updateEvent)
      this.updateEvent = undefined
    }
    if (this.onRayVisibilityChangedUnsubscribe) {
      this.onRayVisibilityChangedUnsubscribe()
      this.onRayVisibilityChangedUnsubscribe = null
    }
  }

  /**
   * The Material used to render the ray model. Cloning the material ensures that opacity changes do not affect other
   * objects using the same source material.
   */
  set rayMaterial(material: Material) {
    this._rayMaterial = material.clone()
    this.lastOpacity = Number.NaN
    this.lastTriggerAmount = Number.NaN
    if (this.modelMesh) {
      this.modelMesh.mainMaterial = this._rayMaterial
    }
  }

  /**
   * The Material used to render the ray model.
   */
  get rayMaterial(): Material | undefined {
    return this._rayMaterial
  }

  /**
   * Sets if the ray should reflect a triggered state.
   */
  set isTriggering(triggering: boolean) {
    if (triggering === this._isTriggering) {
      return
    }

    this.targetTriggerAmount = triggering ? this.triggerOnValue : this.triggerOffValue
    this._isTriggering = triggering
  }

  /**
   * Returns if the ray is in a triggered state.
   */
  get isTriggering(): boolean {
    return this._isTriggering
  }

  private update(): void {
    if (!this.modelVisual) {
      return
    }

    if (!this.cursor) {
      this.modelVisual.enabled = false
      return
    }

    if (this.usesModuleHandPresentation) {
      this.updateHandRay()
      return
    }

    this.updateLocalRay()
  }

  private updateHandRay(): void {
    const state = this.cursor?.moduleHandCursorState
    if (state === null || state === undefined || !state.rayVisible || !state.cursor.isTracked || !state.ray.isTracked) {
      this.hideVisual()
      return
    }

    this.drawRay(state.ray.origin, state.cursor.position, state.rayAlpha)
  }

  private updateLocalRay(): void {
    if (!this.cursor || !this.interactor || !this.interactor.startPoint || !this.cursor.cursorPosition) {
      this.hideVisual()
      return
    }

    let startPoint = this.interactor.startPoint
    let endPoint = this.cursor.cursorPosition

    if (global.deviceInfoSystem.isEditor() && this.interactor.inputType === InteractorInputType.Mouse) {
      const camera = WorldCameraFinderProvider.getInstance()
      const cameraUp = camera.getTransform().up
      const offsetDistance = 2.0
      const offset = cameraUp.uniformScale(-offsetDistance)
      startPoint = startPoint.add(offset)
      endPoint = endPoint.add(offset)
    }

    this.drawRay(startPoint, endPoint, this.cursor.rayAlpha)
  }

  private updateTriggerState(): void {
    const isTriggering = this.interactor !== null && this.interactor.currentTrigger !== InteractorTriggerType.None
    this.isTriggering = isTriggering

    this.currentTriggerAmount = this.triggerAmountSpring.evaluate(this.currentTriggerAmount, this.targetTriggerAmount)
    this.applyTriggerParam(this.currentTriggerAmount)
  }

  private drawRay(startPoint: vec3, endPoint: vec3, opacity: number): void {
    this.rayDirection.copyFrom(endPoint)
    this.rayDirection.subInPlace(startPoint)
    const distance = this.rayDirection.length
    if (distance < 0.1) {
      this.hideVisual()
      return
    }

    this.updateTriggerState()
    if (!this.modelVisual!.enabled) {
      this.modelVisual!.enabled = true
    }
    if (
      Number.isNaN(this.lastStartPoint.x) ||
      startPoint.distanceSquared(this.lastStartPoint) > RAY_POSITION_EPSILON_SQ
    ) {
      this.modelTransform!.setWorldPosition(startPoint)
      this.lastStartPoint.copyFrom(startPoint)
    }

    this.rayDirection.uniformScaleInPlace(1.0 / distance)
    if (
      Number.isNaN(this.lastDirection.x) ||
      this.rayDirection.distanceSquared(this.lastDirection) > RAY_DIRECTION_EPSILON_SQ
    ) {
      this.modelTransform!.setWorldRotation(quat.rotationFromTo(this.rayUp, this.rayDirection))
      this.lastDirection.copyFrom(this.rayDirection)
    }

    if (Number.isNaN(this.lastDistance) || Math.abs(distance - this.lastDistance) > RAY_SCALAR_EPSILON) {
      this.rayScale.y = distance
      this.modelTransform!.setWorldScale(this.rayScale)
      this.lastDistance = distance
    }

    if (
      this.modelMesh &&
      this.modelMesh.mainMaterial &&
      (Number.isNaN(this.lastOpacity) || Math.abs(opacity - this.lastOpacity) > RAY_SCALAR_EPSILON)
    ) {
      this.modelMesh.mainMaterial.mainPass.opacity = opacity
      this.lastOpacity = opacity
    }
  }

  private createModelVisual(): void {
    const rayMesh = requireAsset("../../../Assets/Meshes/RayMesh.mesh") as RenderMesh

    this.modelVisual = global.scene.createSceneObject("RayModel")
    this.modelVisual.setParent(this.getSceneObject())
    this.modelTransform = this.modelVisual.getTransform()
    this.modelMesh = this.modelVisual.createComponent("Component.RenderMeshVisual")
    this.modelMesh.mesh = rayMesh
    if (this._rayMaterial) {
      this.modelMesh.mainMaterial = this._rayMaterial
    } else {
      this.modelMesh.mainMaterial = requireAsset("../../../Assets/Materials/RayMaterial.mat") as Material
    }
    this.modelVisual.enabled = false
  }

  private get interactor(): Interactor | null {
    return this._interactor ?? null
  }

  private applyTriggerParam(value: number): void {
    if (!this.modelMesh || !this.modelMesh.mainMaterial) {
      return
    }
    if (!Number.isNaN(this.lastTriggerAmount) && Math.abs(value - this.lastTriggerAmount) <= RAY_SCALAR_EPSILON) {
      return
    }
    this.modelMesh.mainMaterial.mainPass.triggerAmount = value
    this.lastTriggerAmount = value
  }
}
