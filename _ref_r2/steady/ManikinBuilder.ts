/**
 * ManikinBuilder — abstract CPR practice manikin built from project mesh+material assets.
 * Real-world scale in centimetres. Mat at floor, torso above mat, neck+head to the LEFT.
 */
@component
export class ManikinBuilder extends BaseScriptComponent {
    // Asset inputs (wired by bootstrap)
    @input boxMesh: RenderMesh
    @input cylMesh: RenderMesh
    @input sphereMesh: RenderMesh
    @input torsoMat: Material
    @input matMat: Material

    // Geometry constants (cm)
    @input matW: number = 90
    @input matD: number = 70
    @input torsoW: number = 60
    @input torsoD: number = 34
    @input torsoH: number = 18
    @input headDia: number = 22
    @input cx: number = 0
    @input cz: number = -90

    onAwake() {
        // The project materials are mid-grey on a grey floor, which reads as one
        // flat mass in the preview. Tint private copies for contrast instead of
        // touching the shared assets.
        this.torsoMat = this.tint(this.torsoMat, new vec4(0.88, 0.86, 0.82, 1))
        this.matMat = this.tint(this.matMat, new vec4(0.09, 0.13, 0.16, 1))
        this.buildMat()
        this.buildTorso()
        this.buildNeckAndHead()
        this.buildFloorLabel()
    }

    private tint(src: Material, color: vec4): Material {
        try {
            const m = src.clone()
            m.mainPass.baseColor = color
            return m
        } catch (e) {
            return src
        }
    }

    private addMesh(name: string, mesh: RenderMesh, mat: Material, scale: vec3, pos: vec3): SceneObject {
        const so = global.scene.createSceneObject(name)
        so.setParent(this.getSceneObject())
        const r = so.createComponent("Component.RenderMeshVisual") as RenderMeshVisual
        r.mesh = mesh
        r.mainMaterial = mat
        const t = so.getTransform()
        t.setLocalScale(scale)
        t.setLocalPosition(pos)
        return so
    }

    private buildMat() {
        this.addMesh("ManikinMat", this.boxMesh, this.matMat,
            new vec3(this.matW, 1, this.matD),
            new vec3(this.cx, 0.5, this.cz))
    }

    private buildTorso() {
        this.addMesh("ManikinTorso", this.boxMesh, this.torsoMat,
            new vec3(this.torsoW, this.torsoH, this.torsoD),
            new vec3(this.cx, this.torsoH / 2 + 1, this.cz))
    }

    private buildNeckAndHead() {
        const topY = this.torsoH + 1
        const neckX = this.cx - this.torsoW / 2 - 2
        const neckZ = this.cz
        // cylinder's native axis is Y — lay it on its side (rotate 90° around Z) for horizontal neck
        const neck = this.addMesh("ManikinNeck", this.cylMesh, this.torsoMat,
            new vec3(10, 4, 10),
            new vec3(neckX, topY - 2, neckZ))
        neck.getTransform().setLocalRotation(quat.fromEulerAngles(0, 0, Math.PI / 2))

        const headX = this.cx - this.torsoW / 2 + 4 - this.headDia / 2
        this.addMesh("ManikinHead", this.sphereMesh, this.torsoMat,
            new vec3(this.headDia, this.headDia, this.headDia),
            new vec3(headX, topY + this.headDia / 2 - 4, neckZ))
    }

    private buildFloorLabel() {
        const so = global.scene.createSceneObject("ManikinFloorLabel")
        so.setParent(this.getSceneObject())
        const t = so.createComponent("Component.Text") as Text
        t.text = "PRACTICE MANIKIN"
        t.size = 160
        t.depthTest = false
        so.getTransform().setLocalRotation(quat.fromEulerAngles(-Math.PI / 2, 0, 0))
        so.getTransform().setLocalPosition(new vec3(this.cx, 0.6, this.cz + 28))
    }
}
