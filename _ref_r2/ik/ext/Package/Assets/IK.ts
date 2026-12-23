import {InteractionManager} from "./Core/InteractionManager/InteractionManager"
import {CursorControllerProvider} from "./Providers/CursorControllerProvider/CursorControllerProvider"
import {HandInputData} from "./Providers/HandInputData/HandInputData"
import IKLogLevelProvider from "./Providers/InteractionConfigurationProvider/IKLogLevelProvider"
import {InteractionConfigurationProvider} from "./Providers/InteractionConfigurationProvider/InteractionConfigurationProvider"
import {MobileInputData} from "./Providers/MobileInputData/MobileInputData"

export type IKAPI = typeof IK

export const IK = {
  get IKLogLevelProvider() {
    return IKLogLevelProvider.getInstance()
  },
  get InteractionConfiguration() {
    return InteractionConfigurationProvider.getInstance()
  },
  get HandInputData() {
    return HandInputData.getInstance()
  },
  get MobileInputData() {
    return MobileInputData.getInstance()
  },
  get InteractionManager() {
    return InteractionManager.getInstance()
  },
  get CursorController() {
    return CursorControllerProvider.getInstance()
  }
}

export default IK
