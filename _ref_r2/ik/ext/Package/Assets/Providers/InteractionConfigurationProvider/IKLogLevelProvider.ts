import {Singleton} from "../../Decorators/Singleton"
import LogLevelProvider from "./LogLevelProvider"

/**
 * Provides the level of logging that we want to allow from IK types.
 */
@Singleton
export default class IKLogLevelProvider extends LogLevelProvider {
  public static getInstance: () => IKLogLevelProvider

  constructor() {
    super()
  }
}
