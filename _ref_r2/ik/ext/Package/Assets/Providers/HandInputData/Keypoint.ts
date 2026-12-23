import {FrameCache} from "../../Utils/FrameCache"
import {validate} from "../../Utils/validate"
import WorldCameraFinderProvider from "../CameraProvider/WorldCameraFinderProvider"

/**
 * This class represents a keypoint represneting one of the many joints of a Hand in 3D space, providing methods to retrieve its world position, world rotation, and screen-space position. It uses an ObjectTracking3D component to create an attachment point and a WorldCameraFinderProvider to convert world coordinates to screen coordinates.
 *
 */
export class Keypoint {
  private worldCamera = WorldCameraFinderProvider.getInstance()
  private transform: Transform
  private attachmentPoint: SceneObject

  // Per-frame position cache — avoids redundant getWorldPosition() bridge crossings
  // when the same keypoint's position is read from multiple call sites in one frame.
  private cachedGetPosition: () => vec3

  constructor(
    readonly name: string,
    private objectTracking3DComponent: ObjectTracking3D,
    handType: string = ""
  ) {
    this.attachmentPoint = this.objectTracking3DComponent.createAttachmentPoint(this.name)
    this.transform = this.attachmentPoint.getTransform()

    this.cachedGetPosition = FrameCache.getInstance().wrap(`Keypoint_${handType}_${name}`, () =>
      this.transform.getWorldPosition()
    )
  }

  /**
   * Returns the world position of this keypoint, cached per frame.
   * First access each frame calls getWorldPosition(); subsequent accesses return the cached value.
   */
  get position(): vec3 {
    return this.cachedGetPosition()
  }

  /**
   * Returns the world rotation of this keypoint
   */
  get rotation(): quat {
    return this.transform.getWorldRotation()
  }

  /**
   * Returns the screen-space position of this keypoint
   */
  get screenPosition(): vec2 {
    return this.worldCamera.worldSpaceToScreenSpace(this.position.x, this.position.y, this.position.z)
  }

  /**
   * Returns the normalized right vector of this keypoint
   */
  get right(): vec3 {
    return this.transform.right
  }

  /**
   * Returns the normalized right vector of this keypoint
   */
  get up(): vec3 {
    return this.transform.up
  }

  /**
   * Returns the normalized right vector of this keypoint
   */
  get forward(): vec3 {
    return this.transform.forward
  }

  /**
   * Returns the normalized right vector of this keypoint
   */
  get left(): vec3 {
    return this.transform.left
  }

  /**
   * Returns the normalized right vector of this keypoint
   */
  get down(): vec3 {
    return this.transform.down
  }

  /**
   * Returns the normalized right vector of this keypoint
   */
  get back(): vec3 {
    return this.transform.back
  }

  // Children registered with attachChild(). They are re-parented onto the current attachment
  // point whenever it is replaced (visual rig bind/unbind), so components hosted on them —
  // e.g. ProximitySensors — survive attachment-point swaps without being orphaned, frozen,
  // or destroyed. Lazily allocated: most keypoints never host children.
  private attachedChildren: SceneObject[] | undefined

  /**
   * Get the {@link SceneObject} attached to this keypoint
   *
   * @returns sceneObject - object attached to this keypoint
   */
  getAttachmentPoint(): SceneObject {
    return this.attachmentPoint
  }

  /**
   * Parents `child` to the current attachment point and keeps it parented across
   * attachment-point replacement (e.g. when a lazily loaded hand rig binds or unbinds).
   * Use this instead of creating components directly on {@link getAttachmentPoint}'s result
   * when the component must outlive the current attachment point.
   *
   * @param child - object to keep attached to this keypoint
   */
  attachChild(child: SceneObject): void {
    child.setParent(this.attachmentPoint)
    if (this.attachedChildren === undefined) {
      this.attachedChildren = []
    }
    this.attachedChildren.push(child)
  }

  /**
   * Overrides the {@link SceneObject} attached to this keypoint
   *
   * @param sceneObject - object to attach
   */
  addAttachmentPoint(sceneObject: SceneObject | undefined): void {
    validate(sceneObject)
    const previousAttachmentPoint = this.attachmentPoint
    this.attachmentPoint = sceneObject
    this.transform = sceneObject.getTransform()
    // Migrate persistent children BEFORE removing the previous attachment point, which may
    // release/destroy it together with anything still parented underneath.
    this.migrateAttachedChildren()
    this.objectTracking3DComponent.removeAttachmentPoint(previousAttachmentPoint)
    this.objectTracking3DComponent.addAttachmentPoint(this.name, sceneObject)
  }

  /**
   * Sets the attachment point to the default created one. This function
   * is usually called when the {@link HandVisuals} rig is unloaded or destroyed, and we don't
   * need to remove the attachment point.
   */
  clearAttachmentPoint(): void {
    this.attachmentPoint = this.objectTracking3DComponent.createAttachmentPoint(this.name)
    this.transform = this.attachmentPoint.getTransform()
    // Rescue persistent children from the outgoing attachment point (the visual rig joint,
    // typically about to be destroyed by its owner).
    this.migrateAttachedChildren()
  }

  private migrateAttachedChildren(): void {
    const children = this.attachedChildren
    if (children === undefined || children.length === 0) {
      return
    }
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (child === null || isNull(child)) {
        continue
      }
      child.setParent(this.attachmentPoint)
    }
  }
}
