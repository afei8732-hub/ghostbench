import {VersionNumber} from "../../VersionNumber"

/**
 * This class is responsible for validating the configuration settings for running the InteractionKit (IK) in Lens Studio.
 *
 */
@component
export class ConfigurationValidator extends BaseScriptComponent {
  onAwake(): void {
    if (!global.deviceInfoSystem.isSpectacles() && global.deviceInfoSystem.isEditor()) {
      throw new Error(
        "To run InteractionKit in the Lens Studio Preview, set the Preview Panel's Device Type Override to SPECS, or the Simulation Mode to SPECS 27!"
      )
    }

    print("IK Version : " + VersionNumber)
  }
}
