/**
 * The rendering mode of an {@link InteractorCursor}. Auto / Disabled / Custom
 * render the pointer family; Translate / ScaleTopLeft / ScaleTopRight render
 * the manipulation family.
 *
 * Lives in its own module (rather than InteractorCursor.ts, which re-exports it
 * for API compatibility) so that CursorVisual can consume it at module scope
 * without an InteractorCursor / CursorVisual import cycle — mid-cycle, the
 * enum would be undefined while the importing module evaluates.
 */
export enum CursorMode {
  Auto = "Auto",
  Translate = "Translate",
  ScaleTopLeft = "ScaleTopLeft",
  ScaleTopRight = "ScaleTopRight",
  Disabled = "Disabled",
  Custom = "Custom"
}

/** Runtime guard for values crossing JavaScript or serialized API boundaries. */
export function isCursorMode(value: unknown): value is CursorMode {
  switch (value) {
    case CursorMode.Auto:
    case CursorMode.Translate:
    case CursorMode.ScaleTopLeft:
    case CursorMode.ScaleTopRight:
    case CursorMode.Disabled:
    case CursorMode.Custom:
      return true
    default:
      return false
  }
}
