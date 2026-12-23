import {Singleton} from "../../Decorators/Singleton"
import WorldCameraFinderProvider from "../CameraProvider/WorldCameraFinderProvider"

// Offset from the camera to the base of the neck for the average person, in camera-local centimeters.
const CERVICAL_LINK_OFFSET_CM = new vec3(0, -7.5, 8)

/**
 * Provides the user's cervical link: an approximately stabilized point at the base of the neck that stays
 * independent of head rotation for the average person. Measure body-relative quantities such as hand reach from it.
 * @Singleton
 */
@Singleton
export class CervicalLinkProvider {
  public static getInstance: () => CervicalLinkProvider

  private camera = WorldCameraFinderProvider.getInstance()

  /**
   * @returns The cervical link position in world space, in centimeters.
   */
  public getWorldPosition(): vec3 {
    const cameraTransform = this.camera.getTransform()
    // Rotating the offset directly keeps camera scale out of the centimeter distance.
    const offsetInWorld = cameraTransform.getWorldRotation().multiplyVec3(CERVICAL_LINK_OFFSET_CM)
    return cameraTransform.getWorldPosition().add(offsetInWorld)
  }

  /**
   * @returns The distance in centimeters from the cervical link to a world-space point.
   */
  public distanceTo(worldPoint: vec3): number {
    return this.getWorldPosition().distance(worldPoint)
  }
}
