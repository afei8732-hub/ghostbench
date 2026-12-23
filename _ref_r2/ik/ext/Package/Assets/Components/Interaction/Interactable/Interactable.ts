import {InteractionManager} from "../../../Core/InteractionManager/InteractionManager"
import {InteractorInputType} from "../../../Core/Interactor/Interactor"
import type {DragInteractorEvent, InteractorEvent} from "../../../Core/Interactor/InteractorEvent"
import Event, {PublicApi} from "../../../Utils/Event"
import NativeLogger from "../../../Utils/NativeLogger"

export type InteractableEventArgs = Omit<InteractorEvent, "interactable">

/**
 * Shape of {@link Interactable}'s internal `_events` container. Each event is created
 * LAZILY — null until first subscribed via its `onX` getter — so the value type is
 * `Event<…> | null`.
 */
export type InteractableEvents = {
  onHoverEnter: Event<InteractorEvent> | null
  onHoverUpdate: Event<InteractorEvent> | null
  onHoverExit: Event<InteractorEvent> | null
  onInteractorHoverEnter: Event<InteractorEvent> | null
  onInteractorHoverExit: Event<InteractorEvent> | null
  onTriggerStart: Event<InteractorEvent> | null
  onTriggerUpdate: Event<InteractorEvent> | null
  onTriggerEnd: Event<InteractorEvent> | null
  onTriggerEndOutside: Event<InteractorEvent> | null
  onInteractorTriggerStart: Event<InteractorEvent> | null
  onInteractorTriggerEnd: Event<InteractorEvent> | null
  onInteractorTriggerEndOutside: Event<InteractorEvent> | null
  onDragStart: Event<DragInteractorEvent> | null
  onDragUpdate: Event<DragInteractorEvent> | null
  onDragEnd: Event<DragInteractorEvent> | null
  onTriggerCanceled: Event<InteractorEvent> | null
  onSecondaryTriggerStart: Event<InteractorEvent> | null
  onSecondaryTriggerUpdate: Event<InteractorEvent> | null
  onSecondaryTriggerEnd: Event<InteractorEvent> | null
  onSecondaryTriggerEndOutside: Event<InteractorEvent> | null
  onInteractorSecondaryTriggerStart: Event<InteractorEvent> | null
  onInteractorSecondaryTriggerEnd: Event<InteractorEvent> | null
  onInteractorSecondaryTriggerEndOutside: Event<InteractorEvent> | null
  onSecondaryTriggerCanceled: Event<InteractorEvent> | null
}

const TAG = "Interactable"

const log = new NativeLogger(TAG)

/**
 * TargetingVisual is a bitflag that determines the targeting visual representation.
 */
export enum TargetingVisual {
  None = 0,
  Cursor = 1 << 0,
  Ray = 1 << 1
}

/**
 * Determines the targeting priority of an Interactable.
 * Higher-priority interactables are preferred over closer, lower-priority ones
 * during target selection.
 */
export enum TargetingPriority {
  Normal = 0,
  High = 1
}

/**
 * This class represents an interactable object that can respond to various interaction events such as hover, trigger,
 * and drag, providing event handlers for these interactions.
 */
@component
export class Interactable extends BaseScriptComponent {
  /**
   * All event emitters live in one container and are created LAZILY: each starts `null` and is allocated on first
   * subscribe by its `onX` getter (`this._events.X ??= new Event()`).
   */
  private readonly _events: InteractableEvents = {
    onHoverEnter: null,
    onHoverUpdate: null,
    onHoverExit: null,
    onInteractorHoverEnter: null,
    onInteractorHoverExit: null,
    onTriggerStart: null,
    onTriggerUpdate: null,
    onTriggerEnd: null,
    onTriggerEndOutside: null,
    onInteractorTriggerStart: null,
    onInteractorTriggerEnd: null,
    onInteractorTriggerEndOutside: null,
    onDragStart: null,
    onDragUpdate: null,
    onDragEnd: null,
    onTriggerCanceled: null,
    onSecondaryTriggerStart: null,
    onSecondaryTriggerUpdate: null,
    onSecondaryTriggerEnd: null,
    onSecondaryTriggerEndOutside: null,
    onInteractorSecondaryTriggerStart: null,
    onInteractorSecondaryTriggerEnd: null,
    onInteractorSecondaryTriggerEndOutside: null,
    onSecondaryTriggerCanceled: null
  }

  /**
   * Bitflags tracking which interactor input types are currently hovering /
   * triggering / secondary-triggering this Interactable. Used to derive the
   * compound first/last semantics of the hover, trigger, and secondary-trigger
   * events. Inlined from the former InteractableEventHandler.
   */
  private _hoveringInteractor: InteractorInputType = InteractorInputType.None
  private _triggeringInteractor: InteractorInputType = InteractorInputType.None
  private _secondaryTriggeringInteractor: InteractorInputType = InteractorInputType.None

  /**
   * Called whenever the interactable enters the hovered state.
   *
   * The `onX` getters lazily create their backing Event on first subscribe via
   * `this._events.X ??= new Event<…>()` — a STATIC (inline-cacheable) property
   * access, not a dynamic key lookup — and store it so the subscribe route and the
   * dispatch route (`this._events.X?.invoke`) share one instance. Dispatch never
   * creates (it only reads the slot), so an Event exists iff something subscribed.
   */
  get onHoverEnter(): PublicApi<InteractorEvent> {
    return (this._events.onHoverEnter ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever a new interactor hovers over this interactable.
   */
  get onInteractorHoverEnter(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorHoverEnter ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor remains hovering over this interactable.
   */
  get onHoverUpdate(): PublicApi<InteractorEvent> {
    return (this._events.onHoverUpdate ??= new Event<InteractorEvent>())
  }

  /**
   *  Called whenever the interactable is no longer hovered.
   */
  get onHoverExit(): PublicApi<InteractorEvent> {
    return (this._events.onHoverExit ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor exits hovering this interactable.
   */
  get onInteractorHoverExit(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorHoverExit ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever the interactable enters the triggered state.
   */
  get onTriggerStart(): PublicApi<InteractorEvent> {
    return (this._events.onTriggerStart ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor triggers an interactable.
   */
  get onInteractorTriggerStart(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorTriggerStart ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor continues to trigger an interactable.
   */
  get onTriggerUpdate(): PublicApi<InteractorEvent> {
    return (this._events.onTriggerUpdate ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever the interactable exits the triggered state while the interactor is hovering it.
   */
  get onTriggerEnd(): PublicApi<InteractorEvent> {
    return (this._events.onTriggerEnd ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever the interactable exits the triggered state while the interactor is not hovering it.
   */
  get onTriggerEndOutside(): PublicApi<InteractorEvent> {
    return (this._events.onTriggerEndOutside ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor is no longer triggering the interactable while the interactor is hovering it.
   */
  get onInteractorTriggerEnd(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorTriggerEnd ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor is no longer triggering the interactable while the interactor is not hovering it.
   */
  get onInteractorTriggerEndOutside(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorTriggerEndOutside ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor is lost and was in a down event with this interactable.
   */
  get onTriggerCanceled(): PublicApi<InteractorEvent> {
    return (this._events.onTriggerCanceled ??= new Event<InteractorEvent>())
  }

  /**
   * Called when an interactor is in a down event with this interactable and
   * has moved a minimum drag distance.
   */
  get onDragStart(): PublicApi<DragInteractorEvent> {
    return (this._events.onDragStart ??= new Event<DragInteractorEvent>())
  }

  /**
   * Called when an interactor is in a down event with this interactable and
   * is moving.
   */
  get onDragUpdate(): PublicApi<DragInteractorEvent> {
    return (this._events.onDragUpdate ??= new Event<DragInteractorEvent>())
  }

  /**
   * Called when an interactor was in a down event with this interactable and
   * was dragging.
   */
  get onDragEnd(): PublicApi<DragInteractorEvent> {
    return (this._events.onDragEnd ??= new Event<DragInteractorEvent>())
  }

  /**
   * Called whenever the interactable enters the secondary triggered state.
   * This is the gate event for the hold-based secondary trigger: the hold
   * timer only starts if the directly targeted Interactable has a listener
   * for this event. Ancestors still receive the dispatched event, but a
   * listener on an ancestor alone will not arm the timer.
   */
  get onSecondaryTriggerStart(): PublicApi<InteractorEvent> {
    return (this._events.onSecondaryTriggerStart ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor secondary-triggers this interactable.
   */
  get onInteractorSecondaryTriggerStart(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorSecondaryTriggerStart ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor continues to secondary-trigger this interactable.
   */
  get onSecondaryTriggerUpdate(): PublicApi<InteractorEvent> {
    return (this._events.onSecondaryTriggerUpdate ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever the interactable exits the secondary triggered state while the interactor is hovering it.
   */
  get onSecondaryTriggerEnd(): PublicApi<InteractorEvent> {
    return (this._events.onSecondaryTriggerEnd ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever the interactable exits the secondary triggered state while the interactor is not hovering it.
   */
  get onSecondaryTriggerEndOutside(): PublicApi<InteractorEvent> {
    return (this._events.onSecondaryTriggerEndOutside ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor is no longer secondary-triggering the interactable while hovering it.
   */
  get onInteractorSecondaryTriggerEnd(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorSecondaryTriggerEnd ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor is no longer secondary-triggering the interactable while not hovering it.
   */
  get onInteractorSecondaryTriggerEndOutside(): PublicApi<InteractorEvent> {
    return (this._events.onInteractorSecondaryTriggerEndOutside ??= new Event<InteractorEvent>())
  }

  /**
   * Called whenever an interactor is lost and was in a secondary trigger event with this interactable.
   */
  get onSecondaryTriggerCanceled(): PublicApi<InteractorEvent> {
    return (this._events.onSecondaryTriggerCanceled ??= new Event<InteractorEvent>())
  }

  /**
   * Per-Interactable override for the secondary trigger plane-distance threshold (in cm).
   * This is the maximum distance on the Interactable's plane from the initial hit point
   * that the ray intersection can drift before the hold timer is aborted.
   * When null, the interactor's global threshold is used.
   */
  secondaryTriggerPlaneDistanceThreshold: number | null = null

  /**
   * Provides all colliders associated with this Interactable.
   */
  colliders: ColliderComponent[] = []

  @ui.separator
  @ui.label('<span style="color: #60A5FA;">Targeting Mode</span>')
  @ui.label(
    '<span style="color: #94A3B8; font-size: 11px;">Define how interactors can target and interact with this object</span>'
  )

  /**
   * Defines how an interactor can interact with this interactable.
   * Values are:
   * 1: Direct: Only allows close pinch interactions where a hand directly touches the Interactable.
   * 2: Indirect: Allows interactions from a distance with raycasting.
   * 3: Direct/Indirect: Supports both direct and indirect interaction methods.
   * 4: Poke: Enables finger poking interactions.
   * 7: All: Supports all targeting modes (Direct, Indirect, and Poke).
   *
   * Serialized under its public name so Lens Studio keeps authored values across package updates. The constructor
   * replaces the serialized data property with a per-instance accessor
   * (see {@link installInputAccessors}) so later assignments refresh this Interactable's runtime registration.
   */
  @input
  @label("Targeting Mode")
  @hint(
    "Defines how Interactors can target and interact with this Interactable. Options include:\n\
- Direct: Only allows close pinch interactions where a hand directly touches the Interactable.\n\
- Indirect: Allows interactions from a distance with raycasting.\n\
- Direct/Indirect: Supports both direct and indirect interaction methods.\n\
- Poke: Enables finger poking interactions.\n\
- All: Supports all targeting modes (Direct, Indirect, and Poke)."
  )
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("Direct", 1),
      new ComboBoxItem("Indirect", 2),
      new ComboBoxItem("Direct/Indirect", 3),
      new ComboBoxItem("Poke", 4),
      new ComboBoxItem("All", 7)
    ])
  )
  targetingMode: number = 3

  /** Backing store for {@link targetingMode} once its instance accessor is installed. */
  private _targetingModeValue: number = 3

  /**
   * Determines the targeting priority of this Interactable.
   * Higher-priority interactables are preferred over closer, lower-priority ones
   * during target selection. Set programmatically (not exposed in the Inspector).
   */
  private _targetingPriority: TargetingPriority = TargetingPriority.Normal

  /** @returns the targeting priority of this Interactable (higher wins over closer). */
  get targetingPriority(): TargetingPriority {
    return this._targetingPriority
  }

  /** Sets the targeting priority and refreshes this Interactable's runtime registration. */
  set targetingPriority(value: TargetingPriority) {
    if (this._targetingPriority === value) return
    this._targetingPriority = value
    InteractionManager.getInstance().notifyInteractableOptionsChanged(this)
  }

  /**
   * Sets the preferred targeting visual.
   * An enclosing InteractionPlane's value overrides this unless `ignoreInteractionPlane` is set.
   * - 0: None
   * - 1: Cursor (default)
   * - 2: Ray
   */
  @input
  @label("Targeting Visual")
  @hint(
    "Sets the preferred targeting visual. An enclosing InteractionPlane overrides this unless Ignore Interaction Plane is set.\n\n\
- None: No visual feedback.\n\
- Cursor (default): Shows a cursor at the interaction point.\n\
- Ray: Shows a ray from the interactor to the target."
  )
  @widget(new ComboBoxWidget([new ComboBoxItem("None", 0), new ComboBoxItem("Cursor", 1), new ComboBoxItem("Ray", 2)]))
  targetingVisual: number = TargetingVisual.Cursor

  /** Backing store for {@link targetingVisual} once its instance accessor is installed. */
  private _targetingVisualValue: number = TargetingVisual.Cursor

  @ui.separator
  @ui.label('<span style="color: #60A5FA;">Interaction Behavior</span>')
  @ui.label(
    '<span style="color: #94A3B8; font-size: 11px;">Configure how this interactable responds to user interactions</span>'
  )

  /**
   * When enabled, this Interactable ignores any parent InteractionPlane and factors into the cursor's position and
   * targetingVisual. Use when the Interactable is parented for organization but not spatially within that plane.
   */
  @input
  @label("Ignore Interaction Plane")
  @hint(
    "When enabled, this Interactable ignores any parent InteractionPlane and factors into the cursor's position and \
targetingVisual. Use when the Interactable is parented for organization but not spatially within that plane."
  )
  ignoreInteractionPlane: boolean = false

  /** Backing store for {@link ignoreInteractionPlane} once its instance accessor is installed. */
  private _ignoreInteractionPlaneValue: boolean = false

  /**
   * When SpecsInteractionModule is active, enables this Interactable's colliders for Physics
   * raycasts, overlaps, and collision events in addition to interaction queries. The legacy
   * Physics implementation always leaves registered colliders Physics-queryable, so this value is
   * an authored module preference rather than a report of their current Physics participation.
   */
  @input
  @label("Include Colliders In Physics")
  @hint(
    "When enabled, this Interactable's colliders also participate in Lens physics: they collide with physics \
bodies and respond to Physics raycasts and overlap and collision events. Leave off (default) if the colliders are \
only used for interaction; this keeps them out of the physics simulation for better performance."
  )
  includeCollidersInPhysics: boolean = false

  /**
   * Backing store for {@link includeCollidersInPhysics} once its instance accessor is installed.
   * This option has no effect while IK is using its legacy Physics implementation, where the
   * colliders necessarily remain queryable.
   */
  private _includeCollidersInPhysicsValue: boolean = false

  /**
   * Defines the singular source of truth for feedback + UI + cursor components to poll to check
   * if the Interactable should exhibit sticky behavior during trigger
   * (cursor locks on Interactable, remains in active visual state even after de-hovering).
   */
  @input
  @label("Keep Hover On Trigger")
  @hint(
    "When enabled, the Interactable exhibits sticky behavior during trigger - the cursor locks on the Interactable \
and remains in an active visual state even after de-hovering. This is the singular source of truth for feedback, \
UI, and cursor components."
  )
  keepHoverOnTrigger: boolean = false

  /**
   * Enable this to allow the Interactable to instantly be dragged on trigger rather than obeying the Interactor's
   * drag threshold.
   */
  @input
  @label("Enable Instant Drag")
  @hint(
    "Enable this to allow the Interactable to instantly be dragged on trigger rather than obeying the Interactor's \
drag threshold."
  )
  enableInstantDrag: boolean = false

  /**
   * A flag that enables scroll interactions when this element is interacted with. When true, interactions with this
   * element can scroll a parent ScrollView that has content extending beyond its visible bounds.
   */
  @input
  @label("Is Scrollable")
  @hint(
    "When true, interactions with this element can scroll a parent ScrollView that has content extending beyond \
its visible bounds."
  )
  isScrollable: boolean = false

  /**
   * Determines whether this Interactable can be simultaneously controlled by multiple Interactors. When false, only
   * one Interactor type (e.g., left hand or right hand) can interact with this Interactable at a time, and subsequent
   * interaction attempts from different Interactors will be blocked. Set to true to enable interactions from multiple
   * sources simultaneously, such as allowing both hands to manipulate the Interactable at once.
   */
  @input
  @label("Allow Multiple Interactors")
  @hint(
    "Determines whether this Interactable can be simultaneously controlled by multiple Interactors. When false, only \
one Interactor type (e.g., left hand or right hand) can interact at a time. Set to true to enable interactions from \
multiple sources simultaneously, such as allowing both hands to manipulate the Interactable at once."
  )
  allowMultipleInteractors: boolean = true

  @ui.separator
  @ui.label('<span style="color: #60A5FA;">Poke Directionality</span>')
  @ui.label(
    '<span style="color: #94A3B8; font-size: 11px;">Restrict poke interactions to specific approach directions to prevent accidental triggers</span>'
  )

  /**
   * Enable Poke Directionality to help prevent accidental interactions when users approach from unwanted angles.
   */
  @input
  @label("Enable Poke Directionality")
  @hint(
    "Enable Poke Directionality to help prevent accidental interactions when users approach from unwanted angles. \
When enabled, you can specify which directions are valid for poke interactions on each axis."
  )
  enablePokeDirectionality: boolean = false

  /**
   * Controls from which directions a poke interaction can trigger this Interactable along the X-axis:
   * - Left: Finger must approach from -X direction.
   * - Right: Finger must approach from +X direction.
   * - All: Accepts both directions.
   * - None: Disables X-axis poke detection.
   */
  @input
  @label("X")
  @showIf("enablePokeDirectionality")
  @hint(
    "Controls from which directions a poke interaction can trigger this Interactable along the X-axis:\n\
- None: Disables X-axis poke detection.\n\
- Right: Finger must approach from +X direction.\n\
- Left: Finger must approach from -X direction.\n\
- All: Accepts both directions."
  )
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("None", 0),
      new ComboBoxItem("Right", 1),
      new ComboBoxItem("Left", 2),
      new ComboBoxItem("All", 3)
    ])
  )
  acceptableXDirections: number = 0

  /**
   * Controls from which directions a poke interaction can trigger this Interactable along the Y-axis:
   * - Top: Finger must approach from +Y direction
   * - Bottom: Finger must approach from -Y direction
   * - All: Accepts both directions
   * - None: Disables Y-axis poke detection
   */
  @input
  @label("Y")
  @showIf("enablePokeDirectionality")
  @hint(
    "Controls from which directions a poke interaction can trigger this Interactable along the Y-axis:\n\
- None: Disables Y-axis poke detection.\n\
- Top: Finger must approach from +Y direction.\n\
- Bottom: Finger must approach from -Y direction.\n\
- All: Accepts both directions."
  )
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("None", 0),
      new ComboBoxItem("Top", 1),
      new ComboBoxItem("Bottom", 2),
      new ComboBoxItem("All", 3)
    ])
  )
  acceptableYDirections: number = 0

  /**
   * Controls from which directions a poke interaction can trigger this Interactable along the Z-axis:
   * - Front: Finger must approach from +Z direction.
   * - Back: Finger must approach from -Z direction.
   * - All: Accepts both directions.
   * - None: Disables Z-axis poke detection.
   */
  @input
  @label("Z")
  @showIf("enablePokeDirectionality")
  @hint(
    "Controls from which directions a poke interaction can trigger this Interactable along the Z-axis:\n\
- None: Disables Z-axis poke detection.\n\
- Front: Finger must approach from +Z direction.\n\
- Back: Finger must approach from -Z direction.\n\
- All: Accepts both directions."
  )
  @widget(
    new ComboBoxWidget([
      new ComboBoxItem("None", 0),
      new ComboBoxItem("Front", 1),
      new ComboBoxItem("Back", 2),
      new ComboBoxItem("All", 3)
    ])
  )
  acceptableZDirections: number = 1

  @ui.separator
  @ui.label('<span style="color: #60A5FA;">Advanced</span>')
  @ui.label(
    '<span style="color: #94A3B8; font-size: 11px;">Additional options for fine-tuning interaction behavior</span>'
  )

  /**
   * Determines if the Interactable should listen to filtered pinch events when targeted by a HandInteractor.
   * Filtered pinch events are more stable when the hand is quickly moving but may add latency in non-moving cases.
   * Most interactions should use raw pinch events by default.
   * Spatial interactions with large hand movement (such as dragging, scrolling) should use filtered pinch events.
   * If an Interactable has a parent Interactable that uses filtered pinch events,
   * the Interactable will also use filtered pinch events.
   */
  @input
  @label("Use Filtered Pinch")
  @hint(
    "Determines if the Interactable should listen to filtered pinch events when targeted by a HandInteractor. \
Filtered pinch events are more stable when the hand is quickly moving but may add latency in non-moving cases. \
Most interactions should use raw pinch events by default. Spatial interactions with large hand movement (such as \
dragging, scrolling) should use filtered pinch events. If an Interactable has a parent Interactable that uses \
filtered pinch events, this Interactable will also use filtered pinch events."
  )
  useFilteredPinch: boolean = false

  constructor() {
    super()
    // Runs when the compiled component body is evaluated, which the runtime does even for components that start
    // disabled in the hierarchy (OnAwake does not fire until they are enabled). Serialized inputs are already
    // present on the instance at this point, so the accessors exist for the component's whole lifetime.
    this.installInputAccessors()
  }

  onAwake(): void {
    this.createEvent("OnDestroyEvent").bind(() => this.release())
    this.createEvent("OnEnableEvent").bind(() => {
      this.enableColliders(true)
    })
    this.createEvent("OnDisableEvent").bind(() => {
      this.enableColliders(false)
    })

    InteractionManager.getInstance().registerInteractable(this)
  }

  release(): void {
    InteractionManager.getInstance().deregisterInteractable(this)
  }

  /**
   * Replaces the four serialized targeting inputs (`targetingMode`, `targetingVisual`, `ignoreInteractionPlane`,
   * `includeCollidersInPhysics`) with per-instance accessors whose setters refresh runtime registration.
   *
   * The `@input` fields keep their public names so Lens Studio serializes authored values under keys that survive
   * package updates (renaming the field to a private `_name` drops every user-set value from `.ts.meta` and scene
   * files). The host writes those values as plain data properties before the component body is evaluated; each is
   * copied into its `_<name>Value` backing field here, then `Object.defineProperty` swaps the data property for an
   * accessor. Values assigned later (for example after a runtime `createComponent`) flow through the setters.
   *
   * Cost: 4 `Object.defineProperty` calls per Interactable, once, in the constructor. The getter/setter functions and
   * descriptors are class statics shared by every instance, so no per-instance closures are allocated.
   * Idempotent: a second call reads the captured values back through the accessors and re-installs them.
   */
  private installInputAccessors(): void {
    this._targetingModeValue = this.targetingMode
    this._targetingVisualValue = this.targetingVisual
    this._ignoreInteractionPlaneValue = this.ignoreInteractionPlane
    this._includeCollidersInPhysicsValue = this.includeCollidersInPhysics

    Object.defineProperty(this, "targetingMode", Interactable.TARGETING_MODE_ACCESSOR)
    Object.defineProperty(this, "targetingVisual", Interactable.TARGETING_VISUAL_ACCESSOR)
    Object.defineProperty(this, "ignoreInteractionPlane", Interactable.IGNORE_INTERACTION_PLANE_ACCESSOR)
    Object.defineProperty(this, "includeCollidersInPhysics", Interactable.INCLUDE_COLLIDERS_IN_PHYSICS_ACCESSOR)
  }

  // Accessor bodies for the instance-installed targeting inputs. They are `static` so a single function object per
  // class serves every instance (module-scope functions cannot reach the private backing fields); `this` is the
  // Interactable the accessor was installed on. Each setter mirrors the former prototype setter: early-out when the
  // value is unchanged, otherwise store and notify the InteractionManager once.

  /** @returns how Interactors can target and interact with this Interactable (bitmask of Direct=1, Indirect=2, Poke=4). */
  private static getTargetingMode(this: Interactable): number {
    return this._targetingModeValue
  }

  /** Sets the targeting mode and refreshes this Interactable's runtime registration. */
  private static setTargetingMode(this: Interactable, value: number): void {
    if (this._targetingModeValue === value) return
    this._targetingModeValue = value
    InteractionManager.getInstance().notifyInteractableOptionsChanged(this)
  }

  /** @returns the preferred targeting visual (None=0, Cursor=1, Ray=2). */
  private static getTargetingVisual(this: Interactable): number {
    return this._targetingVisualValue
  }

  /** Sets the preferred targeting visual and refreshes this Interactable's runtime registration. */
  private static setTargetingVisual(this: Interactable, value: number): void {
    if (this._targetingVisualValue === value) return
    this._targetingVisualValue = value
    InteractionManager.getInstance().notifyInteractableOptionsChanged(this)
  }

  /** @returns whether this Interactable ignores its parent InteractionPlane. */
  private static getIgnoreInteractionPlane(this: Interactable): boolean {
    return this._ignoreInteractionPlaneValue
  }

  /** Sets whether this Interactable ignores its parent InteractionPlane and refreshes runtime registration. */
  private static setIgnoreInteractionPlane(this: Interactable, value: boolean): void {
    if (this._ignoreInteractionPlaneValue === value) return
    this._ignoreInteractionPlaneValue = value
    InteractionManager.getInstance().notifyInteractableOptionsChanged(this)
  }

  /** @returns whether this Interactable asks SpecsInteractionModule to keep its colliders in Physics. */
  private static getIncludeCollidersInPhysics(this: Interactable): boolean {
    return this._includeCollidersInPhysicsValue
  }

  /** Sets the SpecsInteractionModule Physics-participation preference and refreshes registration. */
  private static setIncludeCollidersInPhysics(this: Interactable, value: boolean): void {
    if (this._includeCollidersInPhysicsValue === value) return
    this._includeCollidersInPhysicsValue = value
    InteractionManager.getInstance().notifyInteractableOptionsChanged(this)
  }

  // Shared descriptors: `configurable` so a later install (or test) can redefine; `enumerable` to match the data
  // property each one replaces.
  private static readonly TARGETING_MODE_ACCESSOR: PropertyDescriptor = {
    get: Interactable.getTargetingMode,
    set: Interactable.setTargetingMode,
    enumerable: true,
    configurable: true
  }

  private static readonly TARGETING_VISUAL_ACCESSOR: PropertyDescriptor = {
    get: Interactable.getTargetingVisual,
    set: Interactable.setTargetingVisual,
    enumerable: true,
    configurable: true
  }

  private static readonly IGNORE_INTERACTION_PLANE_ACCESSOR: PropertyDescriptor = {
    get: Interactable.getIgnoreInteractionPlane,
    set: Interactable.setIgnoreInteractionPlane,
    enumerable: true,
    configurable: true
  }

  private static readonly INCLUDE_COLLIDERS_IN_PHYSICS_ACCESSOR: PropertyDescriptor = {
    get: Interactable.getIncludeCollidersInPhysics,
    set: Interactable.setIncludeCollidersInPhysics,
    enumerable: true,
    configurable: true
  }

  /**
   * Notifies the interactable that it is entering hover state
   * @param eventArgs - the interactor that is driving the event {@link Interactor}
   */
  hoverEnter(eventArgs: InteractableEventArgs): void {
    if (this._hoveringInteractor === InteractorInputType.None) {
      this._events.onHoverEnter?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Hover Enter Event")
    }

    this._hoveringInteractor |= eventArgs.interactor.inputType
    this._events.onInteractorHoverEnter?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Hover Enter Event")
  }

  /**
   * Notifies the interactable that it is still hovering
   * @param eventArgs - event parameters, with omitted interactable
   */
  hoverUpdate(eventArgs: InteractableEventArgs): void {
    if (this._hoveringInteractor === InteractorInputType.None) {
      return
    }

    this._events.onHoverUpdate?.invoke({...eventArgs, interactable: this})
  }

  /**
   * Notifies the interactable that it is exiting hover state
   * @param eventArgs - event parameters, with omitted interactable
   */
  hoverExit(eventArgs: InteractableEventArgs): void {
    this._hoveringInteractor &= ~eventArgs.interactor.inputType

    this._events.onInteractorHoverExit?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Hover Exit Event")

    if (this._hoveringInteractor === InteractorInputType.None) {
      this._events.onHoverExit?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Hover Exit Event")
    }
  }

  /**
   * Notifies the interactable that it is entering trigger state
   * @param eventArgs - event parameters, with omitted interactable
   */
  triggerStart(eventArgs: InteractableEventArgs): void {
    if (this._triggeringInteractor === InteractorInputType.None) {
      this._events.onTriggerStart?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Trigger Start Event")
    }

    this._triggeringInteractor |= eventArgs.interactor.inputType
    this._events.onInteractorTriggerStart?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Trigger Start Event")
  }

  /**
   * Notifies the interactable that it is still in a triggering state
   * @param eventArgs - event parameters, with omitted interactable
   */
  triggerUpdate(eventArgs: InteractableEventArgs): void {
    this._events.onTriggerUpdate?.invoke({...eventArgs, interactable: this})

    this.dragStartOrUpdate(eventArgs)
  }

  /**
   * Notifies the interactable that it is exiting trigger state while the interactor is hovering it
   * @param eventArgs - event parameters, with omitted interactable
   */
  triggerEnd(eventArgs: InteractableEventArgs): void {
    this._triggeringInteractor &= ~eventArgs.interactor.inputType

    this._events.onInteractorTriggerEnd?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Trigger End Event")

    if (this._triggeringInteractor === InteractorInputType.None) {
      this._events.onTriggerEnd?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Trigger End Event")
    }

    this.dragEndInternal(eventArgs)
  }

  /**
   * Notifies the interactable that it is exiting trigger state while the interactor is not hovering it.
   * @param eventArgs - event parameters, with omitted interactable
   */
  triggerEndOutside(eventArgs: InteractableEventArgs): void {
    this._triggeringInteractor &= ~eventArgs.interactor.inputType

    this._events.onInteractorTriggerEndOutside?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Trigger End Outside Event")

    if (this._triggeringInteractor === InteractorInputType.None) {
      this._events.onTriggerEndOutside?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Trigger End Outside Event")
    }

    this.dragEndInternal(eventArgs)
  }

  /**
   * Notifies the interactable that it is a cancelled state with the interactor
   * @param eventArgs - event parameters, with omitted interactable
   */
  triggerCanceled(eventArgs: InteractableEventArgs): void {
    this._triggeringInteractor &= ~eventArgs.interactor.inputType

    this._events.onTriggerCanceled?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Trigger Canceled Event")

    this.dragEndInternal(eventArgs)
  }

  /**
   * Notifies the interactable that it is entering secondary trigger state
   * @param eventArgs - event parameters, with omitted interactable
   */
  secondaryTriggerStart(eventArgs: InteractableEventArgs): void {
    if (this._secondaryTriggeringInteractor === InteractorInputType.None) {
      this._events.onSecondaryTriggerStart?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Secondary Trigger Start Event")
    }

    this._secondaryTriggeringInteractor |= eventArgs.interactor.inputType
    this._events.onInteractorSecondaryTriggerStart?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Secondary Trigger Start Event")
  }

  /**
   * Notifies the interactable that it is still in a secondary triggering state
   * @param eventArgs - event parameters, with omitted interactable
   */
  secondaryTriggerUpdate(eventArgs: InteractableEventArgs): void {
    this._events.onSecondaryTriggerUpdate?.invoke({...eventArgs, interactable: this})
  }

  /**
   * Notifies the interactable that it is exiting secondary trigger state while the interactor is hovering it
   * @param eventArgs - event parameters, with omitted interactable
   */
  secondaryTriggerEnd(eventArgs: InteractableEventArgs): void {
    this._secondaryTriggeringInteractor &= ~eventArgs.interactor.inputType

    this._events.onInteractorSecondaryTriggerEnd?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Secondary Trigger End Event")

    if (this._secondaryTriggeringInteractor === InteractorInputType.None) {
      this._events.onSecondaryTriggerEnd?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Secondary Trigger End Event")
    }
  }

  /**
   * Notifies the interactable that it is exiting secondary trigger state while the interactor is not hovering it
   * @param eventArgs - event parameters, with omitted interactable
   */
  secondaryTriggerEndOutside(eventArgs: InteractableEventArgs): void {
    this._secondaryTriggeringInteractor &= ~eventArgs.interactor.inputType

    this._events.onInteractorSecondaryTriggerEndOutside?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Interactor Secondary Trigger End Outside Event")

    if (this._secondaryTriggeringInteractor === InteractorInputType.None) {
      this._events.onSecondaryTriggerEndOutside?.invoke({...eventArgs, interactable: this})
      log.v("InteractionEvent : " + "On Secondary Trigger End Outside Event")
    }
  }

  /**
   * Notifies the interactable that a secondary trigger was cancelled
   * @param eventArgs - event parameters, with omitted interactable
   */
  secondaryTriggerCanceled(eventArgs: InteractableEventArgs): void {
    this._secondaryTriggeringInteractor &= ~eventArgs.interactor.inputType

    this._events.onSecondaryTriggerCanceled?.invoke({...eventArgs, interactable: this})
    log.v("InteractionEvent : " + "On Secondary Trigger Canceled Event")
  }

  /**
   * Notifies the interactable that a drag has ended.
   *
   * Note: This public method exists to support the deprecated ScrollArea component,
   * which calls dragEnd directly during scroll event propagation.
   * Consider removing when ScrollArea/ScrollView is deprecated.
   *
   * @param eventArgs - event parameters, with omitted interactable
   */
  dragEnd(eventArgs: InteractableEventArgs): void {
    const previousDragVector = eventArgs.interactor.previousDragVector
    if (previousDragVector === null) {
      return
    }

    this._events.onDragEnd?.invoke({
      ...eventArgs,
      interactable: this,
      dragVector: previousDragVector,
      planecastDragVector: eventArgs.interactor.planecastDragVector
    })

    log.v("InteractionEvent : " + "On Drag End Event")
  }

  /**
   * Interactors that are hovering this interactable
   */
  get hoveringInteractor(): InteractorInputType {
    return this._hoveringInteractor
  }

  /**
   * Interactors that are triggering this interactable
   */
  get triggeringInteractor(): InteractorInputType {
    return this._triggeringInteractor
  }

  /**
   * Interactors that are secondary-triggering this interactable
   */
  get secondaryTriggeringInteractor(): InteractorInputType {
    return this._secondaryTriggeringInteractor
  }

  /**
   * @returns if this Interactable is a descendant of the given Interactable.
   */
  public isDescendantOf(interactable: Interactable) {
    return this.sceneObject.isDescendantOf(interactable.sceneObject)
  }

  private enableColliders(enable: boolean) {
    // `colliders` is a public field populated by external sources (editor @input wiring,
    // UIKit Element subclasses, and IK's own InteractionManager auto-discovery). Any of
    // those can leave a stale entry when its collider's SceneObject is destroyed without
    // unwiring. Guard at this iteration boundary to match the pattern UIKit's own
    // Element.disableManagedComponents uses, and to keep enable/disable cascades robust
    // when an external caller's lifecycle gets ahead of ours.
    for (let i = 0; i < this.colliders.length; i++) {
      const collider = this.colliders[i]
      if (collider && !isNull(collider)) {
        collider.enabled = enable
      }
    }
  }

  /**
   * Derives a drag-start or drag-update from a trigger update: the first frame
   * with a current drag vector and no previous one is a start; thereafter it is
   * an update. The drag events augment the payload with `planecastDragVector`,
   * building a fresh `{...eventArgs, interactable: this, ...}` object (the same
   * per-emission copy firewall the non-drag events use).
   */
  private dragStartOrUpdate(eventArgs: InteractableEventArgs): void {
    const currentDrag = eventArgs.interactor.currentDragVector
    if (currentDrag === null) {
      return
    }

    if (eventArgs.interactor.previousDragVector === null) {
      this._events.onDragStart?.invoke({
        ...eventArgs,
        interactable: this,
        dragVector: currentDrag,
        planecastDragVector: eventArgs.interactor.planecastDragVector
      })
      log.v("InteractionEvent : " + "On Drag Start Event")
    } else {
      this._events.onDragUpdate?.invoke({
        ...eventArgs,
        interactable: this,
        dragVector: currentDrag,
        planecastDragVector: eventArgs.interactor.planecastDragVector
      })
    }
  }

  /**
   * Derives a drag-end from a trigger end / end-outside / canceled: fires only
   * if the interactor was dragging (had a previous drag vector). A single spread
   * already includes `planecastDragVector`, matching the public `dragEnd`.
   * Named distinctly from the public `dragEnd` (which ScrollArea calls) since both
   * now live on Interactable.
   */
  private dragEndInternal(eventArgs: InteractableEventArgs): void {
    const previousDrag = eventArgs.interactor.previousDragVector
    if (previousDrag === null) {
      return
    }

    this._events.onDragEnd?.invoke({
      ...eventArgs,
      interactable: this,
      dragVector: previousDrag,
      planecastDragVector: eventArgs.interactor.planecastDragVector
    })
    log.v("InteractionEvent : " + "On Drag End Event")
  }
}
