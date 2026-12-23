import {Interactor, InteractorInputType} from "../../Core/Interactor/Interactor"

import {InteractorCursor} from "../../Components/Interaction/InteractorCursor/InteractorCursor"
import {Singleton} from "../../Decorators/Singleton"
import {LensConfig} from "../../Utils/LensConfig"
import NativeLogger from "../../Utils/NativeLogger"
import {validate} from "../../Utils/validate"
import WorldCameraFinderProvider from "../CameraProvider/WorldCameraFinderProvider"

const TAG = "CursorControllerProvider"

// Hysteresis on the angle (from the camera) between two active cursors.
const ANGLE_CLOSE_RAD = 9 * (Math.PI / 180)
const ANGLE_OPEN_RAD = 10 * (Math.PI / 180)
const COS_SQ_CLOSE = Math.cos(ANGLE_CLOSE_RAD) ** 2
const COS_SQ_OPEN = Math.cos(ANGLE_OPEN_RAD) ** 2

/**
 * Manages InteractorCursor registration and lookup. Each Interactor has at most one cursor.
 * SpecsInteractionModule-backed hand presentations additionally reserve their module hand.
 *
 * When retrieving cursors, make sure to only invoke getCursor APIs during or after the OnStartEvent of a script.
 */
@Singleton
export class CursorControllerProvider {
  public static getInstance: () => CursorControllerProvider

  private log = new NativeLogger(TAG)

  private cursors = new Map<Interactor, InteractorCursor>()

  private cameraProvider = WorldCameraFinderProvider.getInstance()
  private updateDispatcher = LensConfig.getInstance().updateDispatcher
  private _convergedCacheFrame: number = -1
  private _isConverged: boolean = false
  private readonly _activeCursorPositions: vec3[] = []
  private readonly _scratchVecA = vec3.zero()
  private readonly _scratchVecB = vec3.zero()

  /**
   * Registers one cursor for an Interactor.
   *
   * The established two-argument call retains its local registration behavior and `void` return
   * type. IK's presentation path passes the third argument explicitly and receives whether this
   * cursor owns the registration or was already registered.
   */
  registerCursor(cursor: InteractorCursor, interactor?: Interactor | null): void
  registerCursor(
    cursor: InteractorCursor,
    interactor: Interactor | null | undefined,
    reserveModuleHand: boolean
  ): boolean
  registerCursor(
    cursor: InteractorCursor,
    interactor: Interactor | null = null,
    reserveModuleHand?: boolean
  ): boolean | void {
    if (cursor.interactor !== null) {
      interactor = cursor.interactor
    }
    validate(interactor, "InteractorCursor must have a set Interactor before registering to IK.CursorController.")

    const existing = this.cursors.get(interactor)
    if (existing !== undefined) {
      if (reserveModuleHand !== undefined && existing === cursor) {
        return true
      }
      this.log.e(
        `Multiple cursors for a single Interactor have been registered.\nThe CursorController and InteractorCursor components cannot both be present in the scene hierarchy before runtime, use one or the other.`
      )
      return reserveModuleHand === undefined ? undefined : false
    }

    if (reserveModuleHand === true && (interactor.inputType & InteractorInputType.BothHands) !== 0) {
      const handCursor = this.getCursorByInputType(interactor.inputType)
      if (handCursor !== null) {
        this.log.e(
          `Multiple cursors for ${InteractorInputType[interactor.inputType]} were requested. ` +
            "Only one InteractorCursor may present each hand."
        )
        return false
      }
    }

    this.cursors.set(interactor, cursor)
    this._convergedCacheFrame = -1
    return reserveModuleHand === undefined ? undefined : true
  }

  /** Removes the registration owned by this cursor without disturbing a replacement owner. */
  deregisterCursor(cursor: InteractorCursor): void {
    for (const [interactor, registeredCursor] of this.cursors) {
      if (registeredCursor === cursor) {
        this.cursors.delete(interactor)
        this._convergedCacheFrame = -1
        return
      }
    }
  }

  /**
   * @deprecated in favor of getCursorByInteractor
   * Gets the InteractorCursor for a specified interactor
   * @param interactor The interactor to get the cursor for
   * @returns the InteractorCursor for the requested interactor, or null if it doesn't exist
   */
  getCursor(interactor: Interactor): InteractorCursor | null {
    return this.getCursorByInteractor(interactor)
  }

  /**
   * Gets the InteractorCursor for a specified interactor
   * @param interactor The interactor to get the cursor for
   * @returns the InteractorCursor for the requested interactor, or null if it doesn't exist
   */
  getCursorByInteractor(interactor: Interactor): InteractorCursor | null {
    return this.cursors.get(interactor) ?? null
  }

  /**
   * Gets the InteractorCursor for a specified input type
   * @param inputType The InteractorInputType to get the cursor for
   * @returns the InteractorCursor for the requested InteractorInputType, or null if it doesn't exist
   */
  getCursorByInputType(inputType: InteractorInputType): InteractorCursor | null {
    let interactor: Interactor | undefined

    for (const mapInteractor of this.cursors.keys()) {
      if (mapInteractor.inputType === inputType) {
        interactor = mapInteractor
        break
      }
    }

    return interactor !== undefined ? this.getCursorByInteractor(interactor) : null
  }

  /**
   * Gets all InteractorCursors within the scene
   * @returns a list of InteractorCursors
   */
  getAllCursors(): InteractorCursor[] {
    return Array.from(this.cursors.values())
  }

  /**
   * Returns true when at least two active+targeting interactors have cursors that
   * are angularly close from the camera's viewpoint. Uses hysteresis (see
   * ANGLE_CLOSE_RAD / ANGLE_OPEN_RAD). Result is cached per frame.
   */
  hasConvergedActiveCursors(): boolean {
    const frame = this.updateDispatcher.frameCount
    if (frame === this._convergedCacheFrame) {
      return this._isConverged
    }
    this._convergedCacheFrame = frame

    const activeCursorPositions = this._activeCursorPositions
    activeCursorPositions.length = 0
    for (const [interactor, cursor] of this.cursors) {
      if (interactor.isActive() && interactor.isTargeting()) {
        const position = cursor.getCursorPositionForFrame()
        if (position !== null) {
          activeCursorPositions.push(position)
        }
      }
    }

    if (activeCursorPositions.length < 2) {
      this._isConverged = false
      return false
    }

    const cameraPos = this.cameraProvider.getTransform().getWorldPosition()
    const cosSqThreshold = this._isConverged ? COS_SQ_OPEN : COS_SQ_CLOSE
    let converged = false

    for (let i = 0; i < activeCursorPositions.length; i++) {
      for (let j = i + 1; j < activeCursorPositions.length; j++) {
        const endA = activeCursorPositions[i]
        const endB = activeCursorPositions[j]

        this._scratchVecA.x = endA.x - cameraPos.x
        this._scratchVecA.y = endA.y - cameraPos.y
        this._scratchVecA.z = endA.z - cameraPos.z

        this._scratchVecB.x = endB.x - cameraPos.x
        this._scratchVecB.y = endB.y - cameraPos.y
        this._scratchVecB.z = endB.z - cameraPos.z

        const dotProd = this._scratchVecA.dot(this._scratchVecB)
        if (dotProd <= 0) continue

        const lengthSqA = this._scratchVecA.lengthSquared
        const lengthSqB = this._scratchVecB.lengthSquared

        if (dotProd * dotProd > lengthSqA * lengthSqB * cosSqThreshold) {
          converged = true
          break
        }
      }
      if (converged) break
    }

    this._isConverged = converged
    return converged
  }
}
