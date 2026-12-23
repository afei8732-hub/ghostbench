/**
 * SteadyUI — world-space HUD built from plain Text components.
 *
 * History: the first build used the UI Kit (CanvasController + Frame) for three
 * panels. A Frame's innerSize re-scales the canvas, so every label rendered as an
 * unreadable dot and the three panels had to be disabled. That path is gone.
 *
 * Layout rules learned from the runtime (verified with QueryRuntimeSceneTool):
 *  • A Lens Studio camera looks down its local -Z, so the HUD is parented to the
 *    camera object and parked at local z = -60 → it is always 60 cm ahead of the
 *    eye, level, and facing the wearer, no matter where the station sits.
 *  • The Specs/portrait preview is narrow: at 60 cm the 36.6° fov gives ≈ 13 cm
 *    of visible width, so every line stays short (≤ 18 chars) and sizes stay small
 *    (size / 43.886 = em height in cm).
 *  • Text sits in the camera's local XY plane; +y is up.
 */
import { SteadyController } from "./SteadyController"

const DEG = Math.PI / 180
const HUD_DEPTH = 60

@component
export class SteadyUI extends BaseScriptComponent {
    @input controller: SteadyController

    // Legacy inputs from the UI Kit build, kept so the saved scene wiring stays
    // valid (the objects themselves are empty and stay disabled).
    @input startPanelRoot: SceneObject
    @input stopPanelRoot: SceneObject
    @input summaryPanelRoot: SceneObject

    private idleGroup: SceneObject
    private liveGroup: SceneObject
    private summaryGroup: SceneObject
    private summaryBody: Text

    onAwake() {
        this.createEvent("OnStartEvent").bind(() => this.onStart())
    }

    private onStart() {
        const cam = this.findCamera()
        const root = global.scene.createSceneObject("HudRoot")
        root.setParent(cam ? cam : this.getSceneObject())
        const t = root.getTransform()
        if (cam) {
            // 60 cm straight ahead of the eye, lifted 8 cm so the numbers clear
            // the chest and the pulse ring stays visible underneath.
            t.setLocalPosition(new vec3(0, 8, -HUD_DEPTH))
            t.setLocalRotation(quat.quatIdentity())
        } else {
            t.setLocalPosition(new vec3(0, 142.6, -67.6))
            t.setLocalRotation(quat.fromEulerAngles(-45 * DEG, 0, 0))
        }

        this.idleGroup = this.makeGroup(root, "HudIdle")
        this.liveGroup = this.makeGroup(root, "HudLive")
        this.summaryGroup = this.makeGroup(root, "HudSummary")

        this.makeText(this.idleGroup, "IdleTitle", 100, 6, "STEADY")
        this.makeText(
            this.idleGroup, "IdleBody", 48, -1,
            "hands-free CPR practice\n" +
            "ring on the chest\n" +
            "110 per minute\n" +
            "30 : 2 · 5 cycles"
        )
        this.makeText(this.idleGroup, "IdleHint", 34, -11, "practice manikin only")

        this.makeText(this.liveGroup, "LiveTitle", 48, 6, "110 per minute")
        this.makeText(this.liveGroup, "LiveHint", 34, -11, "both hands on the chest")

        this.makeText(this.summaryGroup, "SummaryTitle", 100, 6, "DONE")
        this.summaryBody = this.makeText(this.summaryGroup, "SummaryBody", 48, -1, "")
        this.makeText(this.summaryGroup, "SummaryHint", 34, -11, "reopen to repeat")

        // The controller owns state → visibility, so hand it the live objects.
        if (this.controller) {
            this.controller.startPanelRoot = this.idleGroup
            this.controller.stopPanelRoot = this.liveGroup
            this.controller.summaryPanelRoot = this.summaryGroup
            this.controller.summaryBodyLabel = this.summaryBody
        }

        this.idleGroup.enabled = true
        this.liveGroup.enabled = false
        this.summaryGroup.enabled = false
    }

    /** Depth-first walk for the scene's Camera; the lens has exactly one. */
    private findCamera(): SceneObject {
        const walk = (o: SceneObject, depth: number): SceneObject => {
            if (o.getComponent("Component.Camera")) return o
            if (depth > 6) return null
            const n = o.getChildrenCount()
            for (let i = 0; i < n; i++) {
                const hit = walk(o.getChild(i), depth + 1)
                if (hit) return hit
            }
            return null
        }

        // Candidate roots: the top of this object's own chain, plus whatever the
        // scene API will hand out (the exact accessor differs between versions).
        const roots: SceneObject[] = []
        let top = this.getSceneObject()
        while (top.getParent()) top = top.getParent()
        roots.push(top)
        try {
            const scene: any = global.scene
            for (let i = 0; i < 8; i++) {
                const r = scene.getRootObject ? scene.getRootObject(i) : null
                if (!r) break
                if (roots.indexOf(r) < 0) roots.push(r)
            }
        } catch (e) {
            // fall through with the chain root only
        }

        for (let i = 0; i < roots.length; i++) {
            const hit = walk(roots[i], 0)
            if (hit) return hit
        }
        return null
    }

    private makeGroup(parent: SceneObject, name: string): SceneObject {
        const so = global.scene.createSceneObject(name)
        so.setParent(parent)
        so.getTransform().setLocalPosition(vec3.zero())
        return so
    }

    private makeText(parent: SceneObject, name: string, size: number, y: number, text: string): Text {
        const so = global.scene.createSceneObject(name)
        so.setParent(parent)
        so.getTransform().setLocalPosition(new vec3(0, y, 0))
        const t = so.createComponent("Component.Text") as Text
        t.text = text
        t.size = size
        t.depthTest = false
        t.textFill.color = new vec4(1, 1, 1, 1)
        try {
            t.outlineSettings.enabled = true
            t.outlineSettings.size = 0.3
            t.outlineSettings.fill.color = new vec4(0, 0, 0, 0.9)
        } catch (e) {
            // outline is optional; a plain fill still reads on the mat
        }
        return t
    }
}
