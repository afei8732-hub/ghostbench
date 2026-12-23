/**
 * SteadyWorld — builds pulse ring + heel disc + counter/cycle/breathe labels + 5-segment arc.
 * All anchored on the sternum (above torso top). World units = cm.
 */
@component
export class SteadyWorld extends BaseScriptComponent {
    @input cylMesh: RenderMesh
    @input ringMat: Material
    @input arcMat: Material

    @input torsoTopY: number = 19
    @input cx: number = 0
    @input cz: number = -90

    ringObject: SceneObject
    discObject: SceneObject
    counterText: Text
    cycleText: Text
    breatheText: Text
    arcSegments: SceneObject[] = []

    onAwake() {
        this.buildRing()
        this.buildCounter()
        this.buildCycleLabel()
        this.buildBreatheLabel()
        this.buildArc()
    }

    private addCylinder(name: string, dia: number, height: number, pos: vec3, mat: Material): SceneObject {
        const so = global.scene.createSceneObject(name)
        so.setParent(this.getSceneObject())
        const r = so.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
        r.mesh = this.cylMesh
        r.mainMaterial = mat
        const t = so.getTransform()
        t.setLocalScale(new vec3(dia, height, dia))
        t.setLocalPosition(pos)
        return so
    }

    private buildRing() {
        this.ringObject = this.addCylinder(
            "PulseRing", 12, 0.05,
            new vec3(this.cx, this.torsoTopY + 2, this.cz),
            this.ringMat
        )
        this.discObject = this.addCylinder(
            "HeelDisc", 4, 0.06,
            new vec3(this.cx, this.torsoTopY + 2.05, this.cz),
            this.ringMat
        )
    }

    private makeText(name: string, size: number, pos: vec3): Text {
        const so = global.scene.createSceneObject(name)
        so.setParent(this.getSceneObject())
        const t = so.createComponent("Component.Text") as Text
        t.size = size
        t.depthTest = false
        so.getTransform().setLocalPosition(pos)
        return t
    }

    private buildCounter() {
        // size/43.886 = em height in cm: 110 → 2.5 cm, readable at arm's length
        this.counterText = this.makeText("CompressionCounter", 110,
            new vec3(this.cx + 16, this.torsoTopY + 2 + 9, this.cz))
        this.counterText.text = ""
        this.counterText.getSceneObject().enabled = false
    }

    private buildCycleLabel() {
        this.cycleText = this.makeText("CycleLabel", 110,
            new vec3(this.cx + 16, this.torsoTopY + 2 + 16, this.cz))
        this.cycleText.text = ""
        this.cycleText.getSceneObject().enabled = false
    }

    private buildBreatheLabel() {
        this.breatheText = this.makeText("BreatheLabel", 150,
            new vec3(this.cx + 16, this.torsoTopY + 2 + 9, this.cz))
        this.breatheText.text = ""
        this.breatheText.getSceneObject().enabled = false
    }

    private buildArc() {
        // Progress arc: five 60-degree segments, each built from short cylinder
        // "dots" on the ring plane. Boxes/cylinders are the only primitives that
        // reliably render in this Lens, so the arc is a chain of them.
        const R = 8
        const perSeg = 8
        const total = 5 * perSeg
        const center = new vec3(this.cx, this.torsoTopY + 2.1, this.cz)
        for (let i = 0; i < 5; i++) {
            const seg = global.scene.createSceneObject(`ArcSegment_${i}`)
            seg.setParent(this.getSceneObject())
            seg.getTransform().setLocalPosition(center)
            for (let d = 0; d < perSeg; d++) {
                const a = ((i * perSeg + d + 0.5) / total) * Math.PI * 2
                const dot = global.scene.createSceneObject(`ArcDot_${i}_${d}`)
                dot.setParent(seg)
                const rm = dot.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
                rm.mesh = this.cylMesh
                rm.mainMaterial = this.arcMat
                dot.getTransform().setLocalPosition(new vec3(Math.cos(a) * R, 0, Math.sin(a) * R))
                dot.getTransform().setLocalScale(new vec3(1.9, 0.06, 1.9))
            }
            seg.enabled = false
            this.arcSegments.push(seg)
        }
    }
}
