import Event, {PublicApi} from "../../Utils/Event"
import {FrameCache} from "../../Utils/FrameCache"
import {CancelToken, setTimeout} from "../../Utils/FunctionTimingUtils"
import NativeLogger from "../../Utils/NativeLogger"
import {PinchDetectionSelection, PinchDetector} from "./GestureProvider/PinchDetection/PinchDetector"
import {JOINT_HIERARCHY, JointNode} from "./Joints"

import {ProximitySensor} from "../../Components/Helpers/ProximitySensor"
import {DegToRad} from "../../Utils/mathUtils"
import {validate} from "../../Utils/validate"
import WorldCameraFinderProvider from "../CameraProvider/WorldCameraFinderProvider"
import {TargetingData} from "../TargetProvider/TargetingData"
import DefaultHandTrackingAssetProvider from "./DefaultHandTrackingAssetProvider"
import GestureModuleProvider from "./GestureProvider/GestureModuleProvider"
import PalmTapDetector from "./GestureProvider/PalmTapDetection/PalmTapDetector"
import {PalmTapDetectionEvent} from "./GestureProvider/PalmTapDetectionEvent"
import {HandType} from "./HandType"
import {Keypoint} from "./Keypoint"
import {LandmarkName} from "./LandmarkNames"

import type {BaseHand} from "./BaseHand"
import type {HandVisuals} from "./HandVisuals"

export type BaseHandConfig = {
  handType: HandType
  isDominantHand: boolean
}

export enum TrackingEvent {
  OnTrackingStarted = "OnTrackingStarted",
  OnTrackingLost = "OnTrackingLost"
}

const TAG = "TrackedHand"
// Module-scope logger: the tag is constant, so one shared instance avoids a
// per-instance field + allocation (matches FrameCache/Interactable convention).
const log = new NativeLogger(TAG)
const HAND_FACING_THRESHOLD = 40.0
const FLAT_JOINT_ANGLE_THRESHOLD = Math.cos(150 * DegToRad)
const BENT_JOINT_ANGLE_THRESHOLD = Math.cos(80 * DegToRad)
const POINTING_PITCH_THRESHOLD = -60.0

// GestureModule can take up to 350ms to determine if a pinch has been sustained.
const OBJECT_TRACKING_3D_TIMEOUT_MS = 400

export type OrientationVectors = {
  forward: vec3
  right: vec3
  up: vec3
  cameraForward: vec3
}

export enum PalmState {
  None,
  Flat,
  Closed
}

/**
 * Manages a tracked hand, instantiates fingers and wrists.
 * Also manages the {@link ObjectTracking3D} and creates
 * the needed scene object hierarchy to achieve hand mesh visualization as well as landmarks tracking
 */
export default class TrackedHand implements BaseHand {
  // Dependency injection — only worldCamera is retained as a field (read on the
  // per-frame cached hand-orientation path); the rest are only needed during
  // construction, so they live as locals in the constructor rather than as fields.
  private worldCamera: WorldCameraFinderProvider = WorldCameraFinderProvider.getInstance()

  // SceneObject
  private _enabled = true
  private isDestroyed = false
  private ownerSceneObject: SceneObject

  private cameraObject: SceneObject

  // Events — the backing Event objects are grouped into one container. Event.publicApi()
  // returns the Event itself, so the public PublicApi surface is exposed via getters that
  // return the backing Event directly, rather than a separate field per event.
  private readonly _events = {
    enabledChanged: new Event<boolean>(),
    handFound: new Event(),
    handLost: new Event(),
    phoneInHandBegin: new Event(),
    phoneInHandEnd: new Event()
  }

  get onEnabledChanged(): PublicApi<boolean> {
    return this._events.enabledChanged
  }

  get onHandFound(): PublicApi<void> {
    return this._events.handFound
  }

  get onHandLost(): PublicApi<void> {
    return this._events.handLost
  }

  get onPhoneInHandBegin(): PublicApi<void> {
    return this._events.phoneInHandBegin
  }

  get onPhoneInHandEnd(): PublicApi<void> {
    return this._events.phoneInHandEnd
  }

  // Pinch events are owned by the PinchDetector; expose them via getters rather than
  // copying the references into fields.
  get onPinchDown(): PublicApi<void> {
    return this.pinchDetector.onPinchDown
  }

  get onPinchUp(): PublicApi<void> {
    return this.pinchDetector.onPinchUp
  }

  get onPinchCancel(): PublicApi<void> {
    return this.pinchDetector.onPinchCancel
  }

  // Tracking
  private objectTracking3DComponent: ObjectTracking3D

  // Timeouts for temporary pinch sustain
  private objectTracking3DCancelToken: CancelToken | undefined
  private objectTracking3DRecentlyFound: boolean = false

  // Keypoints — Map kept for external getKeypoint() callers; the direct fields below
  // let hot paths read a joint without a Map.get.
  private keypoints = new Map<string, Keypoint>()
  readonly wrist!: Keypoint
  readonly thumbToWrist!: Keypoint
  readonly thumbBaseJoint!: Keypoint
  readonly thumbKnuckle!: Keypoint
  readonly thumbMidJoint!: Keypoint
  readonly thumbTip!: Keypoint
  readonly indexToWrist!: Keypoint
  readonly indexKnuckle!: Keypoint
  readonly indexMidJoint!: Keypoint
  readonly indexUpperJoint!: Keypoint
  readonly indexTip!: Keypoint
  readonly middleToWrist!: Keypoint
  readonly middleKnuckle!: Keypoint
  readonly middleMidJoint!: Keypoint
  readonly middleUpperJoint!: Keypoint
  readonly middleTip!: Keypoint
  readonly ringToWrist!: Keypoint
  readonly ringKnuckle!: Keypoint
  readonly ringMidJoint!: Keypoint
  readonly ringUpperJoint!: Keypoint
  readonly ringTip!: Keypoint
  readonly pinkyToWrist!: Keypoint
  readonly pinkyKnuckle!: Keypoint
  readonly pinkyMidJoint!: Keypoint
  readonly pinkyUpperJoint!: Keypoint
  readonly pinkyTip!: Keypoint

  private handVisuals?: HandVisuals

  // Per-finger / all-points collections, grouped into one container.
  // Exposed through the public getters below; filled once in setKeypointCollections().
  private readonly _collections: {
    all: Keypoint[]
    thumb: Keypoint[]
    index: Keypoint[]
    middle: Keypoint[]
    ring: Keypoint[]
    pinky: Keypoint[]
  } = {all: [], thumb: [], index: [], middle: [], ring: [], pinky: []}

  // Pinch
  private pinchDetector: PinchDetector

  // Palm Tap
  private palmTapDetector?: PalmTapDetector

  private _isDominantHand = this.config.isDominantHand

  private _targetingData: TargetingData = {
    targetingDirectionInWorld: vec3.zero(),
    targetingLocusInWorld: vec3.zero(),
    intendsToTarget: false
  }
  private _hasTargetingData: boolean = false

  private _isPhoneInHand: boolean = false

  private _isGrabbing: boolean = false

  private proximitySensors: Map<LandmarkName, ProximitySensor> = new Map<LandmarkName, ProximitySensor>()

  // Frame-cached expensive computations, kept as direct fields because they're read on
  // the hottest per-frame paths (isTracked() alone runs 20+ times/frame). Built once in
  // the constructor.
  private cachedHandOrientation!: () => OrientationVectors
  private cachedIsInTargetingPose!: () => boolean
  private cachedIsPinching!: () => boolean
  private cachedIsTracked!: () => boolean
  private cachedGetPinchStrength!: () => number | null

  // Dedicated scratch vectors for computeHandOrientation — these are returned
  // in the FrameCache'd OrientationVectors and must NOT be shared with other methods.
  private readonly _orientRight = new vec3(0, 0, 0)
  private readonly _orientForward = new vec3(0, 0, 0)
  private readonly _orientUp = new vec3(0, 0, 0)
  private readonly _orientCameraForward = new vec3(0, 0, 0)

  // General-purpose scratch vectors for non-cached methods.
  private readonly _scratchA = new vec3(0, 0, 0)
  private readonly _scratchB = new vec3(0, 0, 0)
  private readonly _scratchC = new vec3(0, 0, 0)
  private static readonly UP = new vec3(0, 1, 0)

  constructor(private config: BaseHandConfig) {
    // Constructor-only dependencies — kept as locals, not fields, since they're only
    // needed here during setup.
    const handTrackingAssetProvider = DefaultHandTrackingAssetProvider.getInstance()
    const sceneObjectManager: ScriptScene = global.scene
    const gestureModuleProvider = GestureModuleProvider.getInstance()
    const frameCache = FrameCache.getInstance()

    this.ownerSceneObject = sceneObjectManager.createSceneObject(
      this.handType === "left" ? "LeftHandModelOwner" : "RightHandModelOwner"
    )

    this.cameraObject = this.worldCamera.getComponent().getSceneObject()
    this.ownerSceneObject.setParent(this.cameraObject)

    this.objectTracking3DComponent = this.ownerSceneObject.createComponent("Component.ObjectTracking3D")

    if (this.objectTracking3DComponent === undefined) {
      throw new Error("Failed to create Component.ObjectTracking3D")
    }

    const asset = handTrackingAssetProvider.get(this.config.handType)
    if (!isNull(asset)) {
      this.objectTracking3DComponent.trackingAsset = asset
    }

    this.objectTracking3DComponent.objectIndex = 0
    this.objectTracking3DComponent.trackingMode = ObjectTracking3D.TrackingMode.Attachment

    const logObjectTrackingEvent = (eventName: TrackingEvent) => {
      log.d(`Received event from ObjectTracking3D: handType: ${this.config.handType}, eventType: ${eventName}`)
    }
    this.objectTracking3DComponent.onTrackingStarted = () => {
      this.objectTracking3DRecentlyFound = true

      logObjectTrackingEvent(TrackingEvent.OnTrackingStarted)
      log.v("HandEvent : " + "Hand Found Event")
      this.setProximitySensorsEnabled(true)
      this._events.handFound.invoke()

      this.objectTracking3DCancelToken = setTimeout(() => {
        this.objectTracking3DRecentlyFound = false
      }, OBJECT_TRACKING_3D_TIMEOUT_MS)
    }
    this.objectTracking3DComponent.onTrackingLost = () => {
      this.objectTracking3DRecentlyFound = false
      this._isGrabbing = false

      if (this.objectTracking3DCancelToken !== undefined) {
        this.objectTracking3DCancelToken.cancelled = true
      }

      this.objectTracking3DCancelToken = undefined
      logObjectTrackingEvent(TrackingEvent.OnTrackingLost)
      this.setProximitySensorsEnabled(false)
      this._events.handLost.invoke()
      log.v("HandEvent : " + "Hand Lost Event")
    }

    this.attachJoints(JOINT_HIERARCHY.children)

    this.wrist = this.keypoints.get(LandmarkName.WRIST as string)!
    this.thumbToWrist = this.keypoints.get(LandmarkName.WRIST_TO_THUMB as string)!
    this.thumbBaseJoint = this.keypoints.get(LandmarkName.THUMB_0 as string)!
    this.thumbKnuckle = this.keypoints.get(LandmarkName.THUMB_1 as string)!
    this.thumbMidJoint = this.keypoints.get(LandmarkName.THUMB_2 as string)!
    this.thumbTip = this.keypoints.get(LandmarkName.THUMB_3 as string)!
    this.indexToWrist = this.keypoints.get(LandmarkName.WRIST_TO_INDEX as string)!
    this.indexKnuckle = this.keypoints.get(LandmarkName.INDEX_0 as string)!
    this.indexMidJoint = this.keypoints.get(LandmarkName.INDEX_1 as string)!
    this.indexUpperJoint = this.keypoints.get(LandmarkName.INDEX_2 as string)!
    this.indexTip = this.keypoints.get(LandmarkName.INDEX_3 as string)!
    this.middleToWrist = this.keypoints.get(LandmarkName.WRIST_TO_MIDDLE as string)!
    this.middleKnuckle = this.keypoints.get(LandmarkName.MIDDLE_0 as string)!
    this.middleMidJoint = this.keypoints.get(LandmarkName.MIDDLE_1 as string)!
    this.middleUpperJoint = this.keypoints.get(LandmarkName.MIDDLE_2 as string)!
    this.middleTip = this.keypoints.get(LandmarkName.MIDDLE_3 as string)!
    this.ringToWrist = this.keypoints.get(LandmarkName.WRIST_TO_RING as string)!
    this.ringKnuckle = this.keypoints.get(LandmarkName.RING_0 as string)!
    this.ringMidJoint = this.keypoints.get(LandmarkName.RING_1 as string)!
    this.ringUpperJoint = this.keypoints.get(LandmarkName.RING_2 as string)!
    this.ringTip = this.keypoints.get(LandmarkName.RING_3 as string)!
    this.pinkyToWrist = this.keypoints.get(LandmarkName.WRIST_TO_PINKY as string)!
    this.pinkyKnuckle = this.keypoints.get(LandmarkName.PINKY_0 as string)!
    this.pinkyMidJoint = this.keypoints.get(LandmarkName.PINKY_1 as string)!
    this.pinkyUpperJoint = this.keypoints.get(LandmarkName.PINKY_2 as string)!
    this.pinkyTip = this.keypoints.get(LandmarkName.PINKY_3 as string)!

    this.setKeypointCollections()

    this.pinchDetector = new PinchDetector({
      handType: this.config.handType,
      onHandLost: this.onHandLost,
      isTracked: () => {
        return this.isTracked()
      },
      pinchDetectionSelection: PinchDetectionSelection.LensCoreML
    })

    // Build the per-frame caches. PinchDetector must exist first because two of the
    // caches bridge to it.
    this.cachedHandOrientation = frameCache.wrapMethod(
      `TrackedHand_${this.config.handType}_getHandOrientation`,
      this,
      this.computeHandOrientation
    )
    this.cachedIsInTargetingPose = frameCache.wrapMethod(
      `TrackedHand_${this.config.handType}_isInTargetingPose`,
      this,
      this.computeIsInTargetingPose
    )
    // Bridges to native objectTracking3DComponent.isTracking() and is called 20+ times
    // per frame across HandInteractor, HandVisual, etc.
    this.cachedIsTracked = frameCache.wrapMethod(
      `TrackedHand_${this.config.handType}_isTracked`,
      this,
      this.computeIsTracked
    )
    this.cachedIsPinching = frameCache.wrapMethod(
      `TrackedHand_${this.config.handType}_isPinching`,
      this.pinchDetector,
      this.pinchDetector.isPinching
    )
    this.cachedGetPinchStrength = frameCache.wrap(`TrackedHand_${this.config.handType}_getPinchStrength`, () =>
      this.computePinchStrength()
    )

    const gestureModule: any = gestureModuleProvider.getModule()

    if (gestureModule !== undefined) {
      const gestureHandType = this.handType === "right" ? GestureModule.HandType.Right : GestureModule.HandType.Left
      try {
        gestureModule.getTargetingDataEvent(gestureHandType).add((args: TargetingDataArgs) => {
          this.rayToWorld(args.rayOriginInWorld, args.rayDirectionInWorld, this._targetingData)
          this._targetingData.intendsToTarget = args.handIntendsToTarget
          this._hasTargetingData = true
        })
      } catch (error) {
        log.e(`Error subscribing to targeting ray event: ${error}`)
      }

      try {
        gestureModule.getIsPhoneInHandBeginEvent(gestureHandType).add(() => {
          this._isPhoneInHand = true
          this._events.phoneInHandBegin.invoke()
          log.i("HandEvent : " + "Phone In Hand Event" + " isPhoneInHand: " + this._isPhoneInHand)
        })
        gestureModule.getIsPhoneInHandEndEvent(gestureHandType).add(() => {
          this._isPhoneInHand = false
          this._events.phoneInHandEnd.invoke()
          log.i("HandEvent : " + "Phone In Hand Event" + " isPhoneInHand: " + this._isPhoneInHand)
        })
      } catch (error) {
        log.e(`Error subscribing to gesture phone in hand event: ${error}`)
      }

      try {
        gestureModule.getGrabBeginEvent(gestureHandType).add(() => {
          this._isGrabbing = true
        })
        gestureModule.getGrabEndEvent(gestureHandType).add(() => {
          this._isGrabbing = false
        })
      } catch (error) {
        log.w(`Grab gesture events are not supported: ${error}`)
      }

      try {
        this.palmTapDetector = new PalmTapDetector(gestureHandType)
      } catch (error) {
        log.w(`PalmTapDetector is not supported: ${error}`)
      }
    }
  }

  get enabled(): boolean {
    return this._enabled
  }

  setEnabled(isEnabled: boolean) {
    if (this._enabled === isEnabled) {
      return
    }

    this._enabled = isEnabled
    this.objectTracking3DComponent.enabled = this.enabled
    this.setProximitySensorsEnabled(isEnabled && this.objectTracking3DComponent.isTracking())
    this._events.enabledChanged.invoke(this._enabled)
    log.v("HandEvent : " + "Hand Enabled Changed Event" + " to " + this._enabled)
  }

  isFacingCamera(): boolean {
    if (!this.isTracked()) {
      return false
    }

    const facingCameraAngle = this.getFacingCameraAngle()
    return Boolean(facingCameraAngle !== null && facingCameraAngle < HAND_FACING_THRESHOLD)
  }

  /**
   * Check if hand is in targeting pose, cached per frame for performance.
   * This method is automatically cached by FrameCache utility.
   */
  isInTargetingPose(): boolean {
    return this.cachedIsInTargetingPose()
  }

  /**
   * Expensive computation for targeting pose detection.
   * This is wrapped by FrameCache and called only once per frame.
   */
  private computeIsInTargetingPose(): boolean {
    if (!this.isTracked()) {
      return false
    }

    const pitchAngle = this.getPalmPitchAngle()
    const isFacingCamera = this.isFacingCamera()

    const isPitchAngleValid = pitchAngle !== null && pitchAngle > POINTING_PITCH_THRESHOLD
    return !isFacingCamera && isPitchAngleValid
  }

  getPinchDirection(): quat | null {
    if (!this.isTracked()) {
      return null
    }

    const thumbTipPos = this.thumbTip.position
    const thumbKnucklePos = this.thumbKnuckle.position
    const indexMidPos = this.indexMidJoint.position

    const forward = this._scratchA
    const right = this._scratchB
    const up = this._scratchC

    forward.copyFrom(thumbTipPos)
    forward.subInPlace(thumbKnucklePos)
    forward.normalizeInPlace()

    right.copyFrom(indexMidPos)
    right.subInPlace(thumbKnucklePos)
    right.normalizeInPlace()

    if (this.handType === "right") {
      up.copyFrom(right)
      up.crossInPlace(forward)
    } else {
      up.copyFrom(forward)
      up.crossInPlace(right)
    }

    return quat.lookAt(forward, up)
  }

  /**
   * Get the hand orientation vectors, cached per frame for performance.
   * This method is automatically cached by FrameCache utility.
   */
  private getHandOrientation(): OrientationVectors {
    return this.cachedHandOrientation()
  }

  /**
   * Expensive computation for hand orientation vectors.
   * This is wrapped by FrameCache and called only once per frame.
   */
  private computeHandOrientation(): OrientationVectors {
    const indexMidPos = this.indexMidJoint.position
    const middleMidPos = this.middleMidJoint.position
    const wristPos = this.wrist.position

    // right = (indexMid - middleMid).normalize()
    this._orientRight.copyFrom(indexMidPos)
    this._orientRight.subInPlace(middleMidPos)
    this._orientRight.normalizeInPlace()

    // forward = (middleMid - wrist).normalize()
    this._orientForward.copyFrom(middleMidPos)
    this._orientForward.subInPlace(wristPos)
    this._orientForward.normalizeInPlace()

    // up = right x forward
    this._orientUp.copyFrom(this._orientRight)
    this._orientUp.crossInPlace(this._orientForward)

    // cameraForward = (cameraPos - wrist).normalize()
    this._orientCameraForward.copyFrom(this.worldCamera.getWorldPosition())
    this._orientCameraForward.subInPlace(wristPos)
    this._orientCameraForward.normalizeInPlace()

    return {
      forward: this._orientForward,
      right: this._orientRight,
      up: this._orientUp,
      cameraForward: this._orientCameraForward
    }
  }

  getFacingCameraAngle(): number | null {
    if (!this.isTracked()) {
      return null
    }

    /**
     * Apply the camera to wrist direction against the derived up vector to get facing angle
     */
    const handOrientationVectors = this.getHandOrientation()
    const dotHandCamera = handOrientationVectors.up.dot(handOrientationVectors.cameraForward)

    const angle = MathUtils.RadToDeg * Math.acos(this.config.handType === "right" ? dotHandCamera : -dotHandCamera)

    return angle
  }

  get palmState(): PalmState {
    if (this._isGrabbing && this.isTracked()) {
      return PalmState.Closed
    }

    const middleKnuckleBendDotProduct = this.getKnuckleBendDotProduct(
      this.middleUpperJoint,
      this.middleMidJoint,
      this.middleKnuckle
    )
    const ringKnuckleBendDotProduct = this.getKnuckleBendDotProduct(
      this.ringUpperJoint,
      this.ringMidJoint,
      this.ringKnuckle
    )

    if (
      (middleKnuckleBendDotProduct !== null && middleKnuckleBendDotProduct > BENT_JOINT_ANGLE_THRESHOLD) ||
      (ringKnuckleBendDotProduct !== null && ringKnuckleBendDotProduct > BENT_JOINT_ANGLE_THRESHOLD)
    ) {
      return PalmState.Closed
    } else if (
      middleKnuckleBendDotProduct !== null &&
      middleKnuckleBendDotProduct < FLAT_JOINT_ANGLE_THRESHOLD &&
      ringKnuckleBendDotProduct !== null &&
      ringKnuckleBendDotProduct < FLAT_JOINT_ANGLE_THRESHOLD
    ) {
      return PalmState.Flat
    }
    return PalmState.None
  }

  private getKnuckleBendDotProduct(upperJoint: Keypoint, midJoint: Keypoint, knuckle: Keypoint): number | null {
    const upperPos = upperJoint?.position ?? null
    const midPos = midJoint?.position ?? null
    const knucklePos = knuckle?.position ?? null

    if (upperPos === null || midPos === null || knucklePos === null) {
      return null
    }

    const midToUpperDirection = this._scratchA
    const midToKnuckleDirection = this._scratchB

    midToUpperDirection.copyFrom(upperPos)
    midToUpperDirection.subInPlace(midPos)
    midToUpperDirection.normalizeInPlace()

    midToKnuckleDirection.copyFrom(knucklePos)
    midToKnuckleDirection.subInPlace(midPos)
    midToKnuckleDirection.normalizeInPlace()

    return midToUpperDirection.dot(midToKnuckleDirection)
  }

  getPalmPitchAngle(): number | null {
    if (!this.isTracked()) {
      return null
    }

    /**
     * Compare the hand's forward direction to world up
     */
    const handOrientationVectors = this.getHandOrientation()
    const dotHandUp = handOrientationVectors.forward.dot(TrackedHand.UP)
    const angle = 90 - MathUtils.RadToDeg * Math.acos(dotHandUp)

    return angle
  }

  getPalmCenter(): vec3 | null {
    if (!this.isTracked()) {
      return null
    }

    const result = vec3.zero()
    result.copyFrom(this.indexKnuckle.position)
    result.addInPlace(this.pinkyKnuckle.position)
    result.addInPlace(this.middleToWrist.position)
    result.uniformScaleInPlace(1.0 / 3.0)
    return result
  }

  get thumbFinger(): Keypoint[] {
    return this._collections.thumb
  }

  get indexFinger(): Keypoint[] {
    return this._collections.index
  }

  get middleFinger(): Keypoint[] {
    return this._collections.middle
  }

  get ringFinger(): Keypoint[] {
    return this._collections.ring
  }

  get pinkyFinger(): Keypoint[] {
    return this._collections.pinky
  }

  get points(): Keypoint[] {
    return this._collections.all
  }

  get handType(): HandType {
    return this.config.handType
  }

  get isDominantHand(): boolean {
    return this._isDominantHand
  }

  get objectTracking3D(): ObjectTracking3D {
    return this.objectTracking3DComponent
  }

  get targetingData(): TargetingData | null {
    return this._hasTargetingData ? this._targetingData : null
  }

  get isPhoneInHand(): boolean {
    return this._isPhoneInHand
  }

  isTracked(): boolean {
    return this.cachedIsTracked()
  }

  private computeIsTracked(): boolean {
    return this.objectTracking3DComponent.isTracking()
  }

  isRecentlyFound(): boolean {
    return this.objectTracking3DRecentlyFound
  }

  getSceneObject(): SceneObject {
    return this.ownerSceneObject
  }

  setIsDominantHand(isDominantHand: boolean): void {
    this._isDominantHand = isDominantHand
  }

  isPinching(): boolean {
    return this.cachedIsPinching()
  }

  isTapping(): PalmTapDetectionEvent {
    if (this.palmTapDetector === undefined) {
      return {
        state: "unsupported"
      }
    } else {
      return {
        state: "available",
        data: {
          isTapping: this.palmTapDetector.isTapping
        }
      }
    }
  }

  /**
   * Set if the hand's pinch detector should use filtered events or not.
   */
  set useFilteredPinch(useFilteredPinch: boolean) {
    if (useFilteredPinch === this.pinchDetector.useFilteredPinch) {
      return
    }
    this.pinchDetector.useFilteredPinch = useFilteredPinch
  }

  /**
   * Returns if the hand's pinch detector should use filtered events or not.
   */
  get useFilteredPinch(): boolean {
    return this.pinchDetector.useFilteredPinch
  }

  getPinchStrength(): number | null {
    return this.cachedGetPinchStrength()
  }

  private computePinchStrength(): number | null {
    if (!this.isTracked()) {
      return null
    }
    return this.pinchDetector.getPinchStrength()
  }

  /**
   * Sets the tracking mode for the hand.
   * @param trackingMode - The new mode.
   */
  setTrackingMode(trackingMode: ObjectTracking3D.TrackingMode): void {
    this.objectTracking3DComponent.trackingMode = trackingMode
  }

  /**
   * Returns the proximity sensor for a given landmark. Creates a new one if it doesn't exist.
   *
   * Never forces hand-visual instantiation: the sensor lives on its own host SceneObject that
   * the {@link Keypoint} keeps parented to the current attachment point, so a sensor created
   * before a lazy hand rig loads keeps tracking correctly after the rig binds (and after it
   * unbinds again).
   *
   * @param landmarkName - The landmark to get the proximity sensor for.
   * @returns The proximity sensor component.
   */
  public getProximitySensor(landmarkName: LandmarkName): ProximitySensor {
    if (this.proximitySensors.has(landmarkName)) {
      return this.proximitySensors.get(landmarkName)!
    }

    const sensorHost = global.scene.createSceneObject(`ProximitySensor_${this.config.handType}_${landmarkName}`)
    this.getKeypoint(landmarkName).attachChild(sensorHost)
    const proximitySensor: ProximitySensor = sensorHost.createComponent(ProximitySensor.getTypeName())
    proximitySensor.enabled = this.enabled && this.objectTracking3DComponent.isTracking()
    this.proximitySensors.set(landmarkName, proximitySensor)

    return proximitySensor
  }

  private setProximitySensorsEnabled(enabled: boolean): void {
    for (const sensor of this.proximitySensors.values()) {
      sensor.enabled = enabled && this.enabled
    }
  }

  /**
   * Returns the attached {@link HandVisuals} controller, or null when none is attached. Never
   * forces visual instantiation — the returned controller reports lazy readiness explicitly
   * (see {@link HandVisuals.isReady}).
   */
  public getHandVisuals(): HandVisuals | null {
    return this.handVisuals ?? null
  }

  public attachHandVisuals(handVisuals: HandVisuals): void {
    this.handVisuals = handVisuals
  }

  public initHandVisuals(): void {
    if (!this.handVisuals) {
      throw new Error("initHandVisuals called before attachHandVisuals")
    }

    this.objectTracking3DComponent.trackingMode = ObjectTracking3D.TrackingMode.ProportionsAndPose

    validate(this.handVisuals.root)
    this.handVisuals.root.setParent(this.ownerSceneObject)

    // Wrist
    this.wrist.addAttachmentPoint(this.handVisuals.wrist)

    // Thumb
    this.thumbToWrist.addAttachmentPoint(this.handVisuals.thumbToWrist)
    this.thumbBaseJoint.addAttachmentPoint(this.handVisuals.thumbBaseJoint)
    this.thumbKnuckle.addAttachmentPoint(this.handVisuals.thumbKnuckle)
    this.thumbMidJoint.addAttachmentPoint(this.handVisuals.thumbMidJoint)
    this.thumbTip.addAttachmentPoint(this.handVisuals.thumbTip)

    // Index
    this.indexToWrist.addAttachmentPoint(this.handVisuals.indexToWrist)
    this.indexKnuckle.addAttachmentPoint(this.handVisuals.indexKnuckle)
    this.indexMidJoint.addAttachmentPoint(this.handVisuals.indexMidJoint)
    this.indexUpperJoint.addAttachmentPoint(this.handVisuals.indexUpperJoint)
    this.indexTip.addAttachmentPoint(this.handVisuals.indexTip)

    // Middle
    this.middleToWrist.addAttachmentPoint(this.handVisuals.middleToWrist)
    this.middleKnuckle.addAttachmentPoint(this.handVisuals.middleKnuckle)
    this.middleMidJoint.addAttachmentPoint(this.handVisuals.middleMidJoint)
    this.middleUpperJoint.addAttachmentPoint(this.handVisuals.middleUpperJoint)
    this.middleTip.addAttachmentPoint(this.handVisuals.middleTip)

    // Ring
    this.ringToWrist.addAttachmentPoint(this.handVisuals.ringToWrist)
    this.ringKnuckle.addAttachmentPoint(this.handVisuals.ringKnuckle)
    this.ringMidJoint.addAttachmentPoint(this.handVisuals.ringMidJoint)
    this.ringUpperJoint.addAttachmentPoint(this.handVisuals.ringUpperJoint)
    this.ringTip.addAttachmentPoint(this.handVisuals.ringTip)

    // Pinky
    this.pinkyToWrist.addAttachmentPoint(this.handVisuals.pinkyToWrist)
    this.pinkyKnuckle.addAttachmentPoint(this.handVisuals.pinkyKnuckle)
    this.pinkyMidJoint.addAttachmentPoint(this.handVisuals.pinkyMidJoint)
    this.pinkyUpperJoint.addAttachmentPoint(this.handVisuals.pinkyUpperJoint)
    this.pinkyTip.addAttachmentPoint(this.handVisuals.pinkyTip)
  }

  /**
   * Unbinds the visual rig's joints from tracking without detaching the {@link HandVisuals}
   * controller: restores the default attachment-based tracking mode and recreates default
   * attachment points (migrating any attached children, e.g. proximity-sensor hosts, onto
   * them). Used when the lazily loaded rig is unloaded (Full → None) while the controller
   * component stays alive and may load a fresh rig later.
   */
  unbindHandVisualsJoints(handVisuals: HandVisuals): void {
    if (this.handVisuals !== handVisuals) {
      return
    }

    this.objectTracking3DComponent.trackingMode = ObjectTracking3D.TrackingMode.Attachment
    this.keypoints.forEach((keypoint) => keypoint.clearAttachmentPoint())
  }

  detachHandVisuals(handVisuals: HandVisuals): void {
    if (this.handVisuals !== handVisuals) {
      return
    }

    this.objectTracking3DComponent.trackingMode = ObjectTracking3D.TrackingMode.Attachment
    this.keypoints.forEach((keypoint) => keypoint.clearAttachmentPoint())
    this.handVisuals = undefined
  }

  /**
   * Destroys the hand and associated keypoints
   */
  destroy(): void {
    if (this.isDestroyed) {
      return
    }

    this.ownerSceneObject.destroy()
    this.isDestroyed = true
  }

  private attachJoints(children: JointNode[]) {
    for (const joint of children) {
      this.keypoints.set(joint.name, new Keypoint(joint.name, this.objectTracking3DComponent, this.config.handType))
      this.attachJoints(joint.children)
    }
  }

  private getKeypoint(landmarkName: LandmarkName): Keypoint {
    const keypoint = this.keypoints.get(landmarkName as string)
    if (!keypoint) {
      throw new Error(`Keypoint ${landmarkName} is not supported.`)
    }

    return keypoint
  }

  private setKeypointCollections() {
    this._collections.thumb.push(
      this.thumbToWrist,
      this.thumbBaseJoint,
      this.thumbKnuckle,
      this.thumbMidJoint,
      this.thumbTip
    )
    this._collections.index.push(
      this.indexToWrist,
      this.indexKnuckle,
      this.indexMidJoint,
      this.indexUpperJoint,
      this.indexTip
    )
    this._collections.middle.push(
      this.middleToWrist,
      this.middleKnuckle,
      this.middleMidJoint,
      this.middleUpperJoint,
      this.middleTip
    )
    this._collections.ring.push(
      this.ringToWrist,
      this.ringKnuckle,
      this.ringMidJoint,
      this.ringUpperJoint,
      this.ringTip
    )
    this._collections.pinky.push(
      this.pinkyToWrist,
      this.pinkyKnuckle,
      this.pinkyMidJoint,
      this.pinkyUpperJoint,
      this.pinkyTip
    )
    this._collections.all.push(
      this.wrist,
      ...this._collections.thumb,
      ...this._collections.index,
      ...this._collections.middle,
      ...this._collections.ring,
      ...this._collections.pinky
    )
  }

  private rayToWorld(rayOriginInCameraRootSpace: vec3, rayDirectionInCameraRootSpace: vec3, out: TargetingData): void {
    const cameraParent = this.cameraObject.getParent()

    if (!cameraParent) {
      out.targetingLocusInWorld.copyFrom(rayOriginInCameraRootSpace)
      out.targetingDirectionInWorld.copyFrom(rayDirectionInCameraRootSpace)
      return
    }
    const cameraRoot = cameraParent.getTransform().getWorldTransform()

    this._scratchA.copyFrom(rayOriginInCameraRootSpace)
    this._scratchA.addInPlace(rayDirectionInCameraRootSpace)

    const rayOriginInWorld = cameraRoot.multiplyPoint(rayOriginInCameraRootSpace)
    const rayEndInWorld = cameraRoot.multiplyPoint(this._scratchA)

    out.targetingLocusInWorld.copyFrom(rayOriginInWorld)
    out.targetingDirectionInWorld.copyFrom(rayEndInWorld)
    out.targetingDirectionInWorld.subInPlace(rayOriginInWorld)
  }
}
