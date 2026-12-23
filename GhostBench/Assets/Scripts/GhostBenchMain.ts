import { Interactable } from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable";
import { InteractableManipulation } from "InteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation";

const DEG = Math.PI / 180;
// Camera sits at logical eye E=(0,160,84), pitched down 19 deg.
// root local = Rx(19) * p + T, T = -Rx(19)*E.
const PITCH_DEG = 19;
const ROOT_POS = [0, -123.9352, -131.5145];
const EYE_Y = 160;
const EYE_Z = 84;
const SNAP_SCREEN_DIST = 0.085;

const CARD_X = 0;
const CARD_Y = 143;
const CARD_Z = -67;
const CARD_TILT = Math.atan2(EYE_Y - CARD_Y, EYE_Z - CARD_Z);

const LETTERS = ["A", "B", "C", "D", "E"];
const TITLES = [
  "A - BASE PLATE",
  "B - POLE",
  "C - ARM",
  "D - SHADE",
  "E - BULB",
];

const PART_DEFS = [
  { letter: "A", mesh: "box", size: [12, 2, 9], restX: 19, restZ: -88, target: [-16, 78, -77] },
  { letter: "B", mesh: "box", size: [2, 12, 2], restX: 33, restZ: -88, target: [-16, 85, -77] },
  { letter: "C", mesh: "box", size: [9, 2, 2.4], restX: 16.5, restZ: -69, target: [-11.5, 92, -77] },
  { letter: "D", mesh: "box", size: [9, 5, 9], restX: 30, restZ: -67, target: [-8.5, 95.5, -77] },
  { letter: "E", mesh: "sphere", size: [3.2, 3.2, 3.2], restX: 35, restZ: -55.5, target: [-8.5, 99.6, -77] },
];

const INSTRS = [
  "Drag it onto the\ncyan ghost",
  "Stand it up on the\ncyan ghost",
  "Fit it onto the\ncyan ghost",
  "Place it over the\ncyan ghost",
  "Drop it into the\ncyan ghost",
];

interface PartRT {
  index: number;
  letter: string;
  obj: SceneObject;
  transform: Transform;
  mat: Material;
  collider: ColliderComponent;
  interactable: Interactable;
  manipulation: InteractableManipulation;
  labelObj: SceneObject;
  label: Text;
  rest: vec3;
  target: vec3;
  halfH: number;
  dragging: boolean;
  returning: boolean;
  retFrom: vec3;
  retStart: number;
  placed: boolean;
  hovered: boolean;
}

interface GhostRT {
  obj: SceneObject;
  transform: Transform;
  mat: Material;
  size: vec3;
}

interface ChipRT {
  obj: SceneObject;
  transform: Transform;
  mat: Material;
  collider: ColliderComponent;
  interactable: Interactable;
  label: Text;
  hovered: boolean;
}

@component
export class GhostBenchMain extends BaseScriptComponent {
  @input boxMesh: RenderMesh;
  @input sphereMesh: RenderMesh;
  @input benchMat: Material;
  @input partMat: Material;
  @input trayMat: Material;
  @input ghostMat: Material;
  @input panelMat: Material;
  @input chipMat: Material;
  @input arrowMat: Material;
  @input audioOk: AudioTrackAsset;
  @input audioWrong: AudioTrackAsset;
  @input audioClick: AudioTrackAsset;

  private camera: Camera;
  private root: SceneObject;

  private parts: PartRT[] = [];
  private ghosts: GhostRT[] = [];
  private dotMats: Material[] = [];

  private step = 0;
  private phase = "play";
  private placed: boolean[] = [false, false, false, false, false];
  private ghostT0 = 0;
  private ghostRedUntil = 0;
  private arrowFlashUntil = 0;
  private pendingDone = false;
  private doneAt = 0;

  private card: SceneObject;
  private cardPanel: RenderMeshVisual;
  private cardStep: Text;
  private cardTitle: Text;
  private cardInstr: Text;
  private nextChip: ChipRT;
  private backChip: ChipRT;
  private replayChip: ChipRT;
  private arrowChip: ChipRT;

  private audioOkComp: AudioComponent;
  private audioWrongComp: AudioComponent;
  private audioClickComp: AudioComponent;

  onAwake() {
    this.root = this.getSceneObject();
    const rt = this.root.getTransform();
    rt.setLocalPosition(new vec3(ROOT_POS[0], ROOT_POS[1], ROOT_POS[2]));
    rt.setLocalRotation(quat.fromEulerAngles(PITCH_DEG * DEG, 0, 0));

    const camObj = this.root.getParent();
    this.camera = camObj.getComponent("Component.Camera") as Camera;

    if (!this.boxMesh || !this.sphereMesh || !this.partMat) {
      print("GB ERROR missing inputs");
      return;
    }

    this.audioOkComp = this.makeAudio(this.audioOk);
    this.audioWrongComp = this.makeAudio(this.audioWrong);
    this.audioClickComp = this.makeAudio(this.audioClick);

    this.buildBench();
    this.buildTray();
    this.buildParts();
    this.buildGhosts();
    this.buildCard();

    this.step = 0;
    this.phase = "play";
    this.ghostT0 = getTime();
    this.refreshGhosts();
    this.updateUI();

    this.createEvent("OnStartEvent").bind(() => this.onStart());
    this.createEvent("UpdateEvent").bind(() => this.onUpdate());
    this.createEvent("KeyPressEvent").bind((e: KeyPressEvent) => this.onKey(e));

    print("GB awake parts=" + this.parts.length + " ghosts=" + this.ghosts.length);
  }

  private makeAudio(track: AudioTrackAsset): AudioComponent {
    const ac = this.getSceneObject().createComponent("Component.AudioComponent") as AudioComponent;
    if (track) ac.audioTrack = track;
    ac.playbackMode = Audio.PlaybackMode.LowLatency;
    ac.volume = 0.85;
    return ac;
  }

  private setColor(m: Material, r: number, g: number, b: number, a: number) {
    if (!m || !m.mainPass) return;
    (m.mainPass as any).baseColor = new vec4(r, g, b, a);
  }

  private cloneMat(src: Material, r: number, g: number, b: number, a: number): Material {
    const m = src.clone();
    try {
      const mp: any = m.mainPass;
      mp.blendMode = BlendMode.Disabled;
      mp.depthWrite = true;
      mp.depthTest = true;
    } catch (e) {
      print("GB cloneMat state ERR " + e);
    }
    this.setColor(m, r, g, b, a);
    return m;
  }

  private makeMesh(name: string, parent: SceneObject, mesh: RenderMesh, mat: Material, size: vec3, pos: vec3): RenderMeshVisual {
    const so = global.scene.createSceneObject(name);
    so.setParent(parent);
    const r = so.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
    r.mesh = mesh;
    r.mainMaterial = mat;
    so.getTransform().setLocalScale(size);
    so.getTransform().setLocalPosition(pos);
    return r;
  }

  private makeText(name: string, parent: SceneObject, str: string, size: number, pos: vec3, color: vec4): Text {
    const so = global.scene.createSceneObject(name);
    so.setParent(parent);
    const t = so.createComponent("Component.Text") as Text;
    t.text = str;
    t.size = size;
    t.depthTest = false;
    t.renderOrder = 80;
    t.horizontalAlignment = HorizontalAlignment.Center;
    t.verticalAlignment = VerticalAlignment.Center;
    t.textFill.color = color;
    so.getTransform().setLocalPosition(pos);
    return t;
  }

  private buildBench() {
    const benchMat = this.cloneMat(this.benchMat, 0.56, 0.45, 0.34, 1);
    this.makeMesh("BenchTop", this.root, this.boxMesh, benchMat, new vec3(80, 4, 44), new vec3(0, 75, -75));
  }

  private buildTray() {
    const trayMat = this.cloneMat(this.trayMat, 0.07, 0.09, 0.12, 1);
    this.makeMesh("Tray", this.root, this.boxMesh, trayMat, new vec3(27.5, 1.2, 41.5), new vec3(25.75, 77.4, -74.25));
  }

  private buildParts() {
    for (let i = 0; i < PART_DEFS.length; i++) {
      const def = PART_DEFS[i];
      const sizeV = new vec3(def.size[0], def.size[1], def.size[2]);
      const halfH = def.size[1] / 2;
      const rest = new vec3(def.restX, 78 + halfH, def.restZ);
      const target = new vec3(def.target[0], def.target[1], def.target[2]);

      const so = global.scene.createSceneObject("Part_" + def.letter);
      so.setParent(this.root);
      so.getTransform().setLocalPosition(rest);

      const mat = this.cloneMat(this.partMat, 0.96, 0.92, 0.84, 1);
      const mesh = def.mesh === "sphere" ? this.sphereMesh : this.boxMesh;
      this.makeMesh("PartMesh_" + def.letter, so, mesh, mat, sizeV, vec3.zero());
      const label = this.makeText("PartLabel_" + def.letter, so, def.letter, 96, new vec3(0, halfH + 3.8, 0), new vec4(1.0, 0.94, 0.82, 1));

      const col = so.createComponent("Physics.ColliderComponent") as ColliderComponent;
      const shape = Shape.createBoxShape();
      shape.size = new vec3(def.size[0] + 1.4, def.size[1] + 1.4, def.size[2] + 1.4);
      col.shape = shape;

      const inter = so.createComponent(Interactable.getTypeName()) as Interactable;
      inter.enableInstantDrag = true;
      const manip = so.createComponent(InteractableManipulation.getTypeName()) as InteractableManipulation;

      this.parts.push({
        index: i,
        letter: def.letter,
        obj: so,
        transform: so.getTransform(),
        mat: mat,
        collider: col,
        interactable: inter,
        manipulation: manip,
        labelObj: label.getSceneObject(),
        label: label,
        rest: rest,
        target: target,
        halfH: halfH,
        dragging: false,
        returning: false,
        retFrom: rest,
        retStart: 0,
        placed: false,
        hovered: false,
      });
    }
  }

  private buildGhosts() {
    for (let i = 0; i < PART_DEFS.length; i++) {
      const def = PART_DEFS[i];
      const sizeV = new vec3(def.size[0], def.size[1], def.size[2]);
      const so = global.scene.createSceneObject("Ghost_" + def.letter);
      so.setParent(this.root);
      so.getTransform().setLocalPosition(new vec3(def.target[0], def.target[1], def.target[2]));
      const mat = this.cloneMat(this.chipMat, 0.08, 0.68, 0.86, 1);
      const r = so.createComponent("Component.RenderMeshVisual") as RenderMeshVisual;
      r.mesh = def.mesh === "sphere" ? this.sphereMesh : this.boxMesh;
      r.mainMaterial = mat;
      so.getTransform().setLocalScale(sizeV);
      so.enabled = false;
      this.ghosts.push({ obj: so, transform: so.getTransform(), mat: mat, size: sizeV });
    }
  }

  private buildCard() {
    this.card = global.scene.createSceneObject("StepCard");
    this.card.setParent(this.root);
    const ct = this.card.getTransform();
    ct.setLocalPosition(new vec3(CARD_X, CARD_Y, CARD_Z));
    ct.setLocalRotation(quat.fromEulerAngles(-CARD_TILT, 0, 0));

    const panelMat = this.cloneMat(this.chipMat, 0.55, 0.05, 0.45, 1);
    this.cardPanel = this.makeMesh("CardPanel", this.card, this.boxMesh, panelMat, new vec3(30, 17.5, 0.6), vec3.zero());
    this.cardPanel.renderOrder = 0;

    this.cardStep = this.makeText("CardStep", this.card, "STEP 1 / 5", 104, new vec3(0, 6.2, 0.95), new vec4(1.0, 0.76, 0.32, 1));
    this.cardTitle = this.makeText("CardTitle", this.card, TITLES[0], 155, new vec3(0, 3.2, 0.95), new vec4(0.88, 1.0, 1.0, 1));
    this.cardInstr = this.makeText("CardInstr", this.card, INSTRS[0], 104, new vec3(0, 0.1, 0.95), new vec4(0.93, 0.98, 0.96, 1));

    for (let i = 0; i < 5; i++) {
      const m = this.cloneMat(this.chipMat, 0.12, 0.32, 0.36, 1);
      const x = -5.6 + i * 2.8;
      const dm = this.makeMesh("CardDot" + i, this.card, this.boxMesh, m, new vec3(2.1, 0.5, 0.3), new vec3(x, -2.85, 0.86));
      dm.renderOrder = 60;
      dm.mainPass.depthTest = false;
      this.dotMats.push(m);
    }

    this.backChip = this.makeChip("BackChip", "< BACK", new vec3(-7.1, -6.1, 0.95), new vec3(10.5, 3.7, 0.4), 96);
    this.nextChip = this.makeChip("NextChip", "NEXT >", new vec3(7.1, -6.1, 0.95), new vec3(10.5, 3.7, 0.4), 96);
    this.replayChip = this.makeChip("ReplayChip", "REPLAY", new vec3(0, -6.1, 0.95), new vec3(15.0, 3.7, 0.4), 96);
    this.replayChip.obj.enabled = false;
    this.arrowChip = this.makeChip("ArrowChip", ">", new vec3(-21.2, 2.7, 0.95), new vec3(6.8, 5.6, 0.4), 150);
  }

  private makeChip(name: string, label: string, pos: vec3, size: vec3, fontSize: number): ChipRT {
    const so = global.scene.createSceneObject(name);
    so.setParent(this.card);
    so.getTransform().setLocalPosition(pos);
    const mat = this.cloneMat(this.chipMat, 0.06, 0.42, 0.46, 1);
    const rv = this.makeMesh(name + "Mesh", so, this.boxMesh, mat, size, vec3.zero());
    rv.renderOrder = 60;
    rv.mainPass.depthTest = false;

    const col = so.createComponent("Physics.ColliderComponent") as ColliderComponent;
    const shape = Shape.createBoxShape();
    shape.size = new vec3(size.x, size.y, 1.4);
    col.shape = shape;
    const inter = so.createComponent(Interactable.getTypeName()) as Interactable;
    const txt = this.makeText(name + "Txt", so, label, fontSize, new vec3(0, 0, 0.7), new vec4(0.95, 1.0, 1.0, 1));

    return { obj: so, transform: so.getTransform(), mat: mat, collider: col, interactable: inter, label: txt, hovered: false };
  }

  private onStart() {
    for (const p of this.parts) {
      const ip = p.interactable;
      const mp = p.manipulation;
      ip.onHoverEnter.add(() => {
        p.hovered = true;
        this.refreshPart(p);
      });
      ip.onHoverExit.add(() => {
        p.hovered = false;
        this.refreshPart(p);
      });
      mp.onManipulationStart.add(() => {
        if (p.placed || this.phase === "done" || this.pendingDone) return;
        p.dragging = true;
        p.returning = false;
        this.refreshPart(p);
        print("GB drag " + p.letter);
      });
      mp.onManipulationEnd.add(() => {
        if (!p.dragging) return;
        p.dragging = false;
        this.onDrop(p);
      });
      mp.setCanRotate(false);
      mp.setCanScale(false);
      mp.setCanTranslate(true);
    }
    this.wireChip(this.nextChip, () => this.nextStep());
    this.wireChip(this.backChip, () => this.backStep());
    this.wireChip(this.replayChip, () => {
      if (this.phase === "done") this.replay();
    });
    this.wireChip(this.arrowChip, () => this.nextStep());
    print("GB onStart wired");
    this.logDiagnostics();
  }

  private wireChip(c: ChipRT, cb: () => void) {
    c.interactable.onHoverEnter.add(() => {
      c.hovered = true;
      this.refreshChip(c);
    });
    c.interactable.onHoverExit.add(() => {
      c.hovered = false;
      this.refreshChip(c);
    });
    c.interactable.onTriggerStart.add(() => {
      if (c.obj.enabled) cb();
    });
  }

  private refreshChip(c: ChipRT) {
    if (!c) return;
    if (c === this.arrowChip) {
      this.refreshArrow();
      return;
    }
    if (c === this.replayChip) {
      if (c.hovered) this.setColor(c.mat, 1.0, 0.70, 0.30, 1);
      else this.setColor(c.mat, 0.92, 0.55, 0.18, 1);
      return;
    }
    if (c.hovered) this.setColor(c.mat, 0.10, 0.66, 0.72, 1);
    else this.setColor(c.mat, 0.06, 0.42, 0.46, 1);
  }

  private refreshArrow() {
    const c = this.arrowChip;
    if (!c) return;
    const t = getTime();
    if (t < this.arrowFlashUntil) {
      const k = 0.75 + 0.25 * Math.sin(t * 18);
      this.setColor(c.mat, 1.0 * k, 0.22 * k, 0.16 * k, 1);
    } else if (c.hovered) {
      this.setColor(c.mat, 1.0, 0.84, 0.42, 1);
    } else {
      this.setColor(c.mat, 1.0, 0.72, 0.25, 1);
    }
  }

  private refreshPart(p: PartRT) {
    if (p.placed) {
      p.transform.setLocalScale(new vec3(1, 1, 1));
      this.setColor(p.mat, 0.98, 0.94, 0.86, 1);
      return;
    }
    if (p.returning) {
      p.transform.setLocalScale(new vec3(1, 1, 1));
      return;
    }
    const s = p.dragging ? 1.12 : p.hovered ? 1.15 : 1.0;
    p.transform.setLocalScale(new vec3(s, s, s));
    if (p.dragging || p.hovered) {
      this.setColor(p.mat, 1.0, 0.93, 0.68, 1);
    } else if (p.index === this.step) {
      this.setColor(p.mat, 0.96, 0.92, 0.84, 1);
    } else {
      this.setColor(p.mat, 0.80, 0.77, 0.70, 1);
    }
  }

  private refreshGhosts() {
    for (let i = 0; i < this.ghosts.length; i++) {
      const g = this.ghosts[i];
      g.obj.enabled = !this.placed[i] && i === this.step && this.phase === "play";
    }
  }

  private updateUI() {
    if (this.phase === "done") {
      this.cardStep.text = "ALL DONE";
      this.cardTitle.text = "LAMP BUILT!";
      this.cardInstr.text = "Five parts, one lamp.\nTap REPLAY to rebuild";
      this.nextChip.obj.enabled = false;
      this.backChip.obj.enabled = false;
      this.replayChip.obj.enabled = true;
      for (let i = 0; i < this.dotMats.length; i++) this.setColor(this.dotMats[i], 0.35, 0.95, 1.0, 1);
      this.arrowChip.label.text = "OK";
      this.refreshArrow();
      this.refreshChip(this.replayChip);
      return;
    }
    const st = this.step;
    this.cardStep.text = "STEP " + (st + 1) + " / 5";
    this.cardTitle.text = TITLES[st];
    this.cardInstr.text = INSTRS[st];
    this.nextChip.obj.enabled = true;
    this.backChip.obj.enabled = true;
    this.replayChip.obj.enabled = false;
    this.refreshChip(this.nextChip);
    this.refreshChip(this.backChip);
    for (let i = 0; i < this.dotMats.length; i++) {
      if (this.placed[i]) this.setColor(this.dotMats[i], 0.35, 0.95, 1.0, 1);
      else if (i === st) this.setColor(this.dotMats[i], 1.0, 0.72, 0.25, 1);
      else this.setColor(this.dotMats[i], 0.10, 0.28, 0.31, 1);
    }
    this.arrowChip.label.text = ">";
    this.refreshArrow();
    for (const p of this.parts) {
      if (!p.placed) {
        p.labelObj.enabled = true;
        const col = p.index === st ? new vec4(1.0, 0.82, 0.38, 1) : new vec4(0.92, 0.90, 0.82, 1);
        p.label.textFill.color = col;
      }
      this.refreshPart(p);
    }
  }

  private onUpdate() {
    const t = getTime();
    if (this.pendingDone && t >= this.doneAt) {
      this.pendingDone = false;
      this.phase = "done";
      this.updateUI();
    }
    if (this.phase === "play") {
      const g = this.ghosts[this.step];
      if (g && g.obj.enabled) {
        const k = 0.5 + 0.5 * Math.sin((t - this.ghostT0) * 5.0);
        if (t < this.ghostRedUntil) {
          this.setColor(g.mat, 1.0, 0.18, 0.12, 1);
          const s = 1.05 + 0.04 * Math.sin(t * 28);
          g.transform.setLocalScale(new vec3(g.size.x * s, g.size.y * s, g.size.z * s));
        } else {
          const b = 0.72 + 0.28 * k;
          this.setColor(g.mat, 0.08 * b, 0.68 * b, 0.86 * b, 1);
          const s = 1.0 + 0.035 * k;
          g.transform.setLocalScale(new vec3(g.size.x * s, g.size.y * s, g.size.z * s));
        }
      }
    }
    if (this.arrowFlashUntil > 0) {
      if (t >= this.arrowFlashUntil) this.arrowFlashUntil = 0;
      this.refreshArrow();
    }
    for (const p of this.parts) {
      if (!p.returning) continue;
      const k = Math.min(1, (t - p.retStart) / 0.3);
      const e = 1 - Math.pow(1 - k, 3);
      const hop = Math.sin(k * Math.PI) * 1.5;
      const pos = new vec3(
        p.retFrom.x + (p.rest.x - p.retFrom.x) * e,
        p.retFrom.y + (p.rest.y - p.retFrom.y) * e + hop,
        p.retFrom.z + (p.rest.z - p.retFrom.z) * e
      );
      p.transform.setLocalPosition(pos);
      if (k >= 1) {
        p.returning = false;
        p.transform.setLocalPosition(p.rest);
      }
    }
  }

  private logScreen(tag: string, w: vec3) {
    try {
      const s = this.camera.worldSpaceToScreenSpace(w);
      print("GB scr " + tag + " " + s.x.toFixed(3) + "," + s.y.toFixed(3));
    } catch (e) {
      print("GB scr " + tag + " ERR");
    }
  }

  private logDiagnostics() {
    try {
      const camT = this.camera.getSceneObject().getTransform();
      const cp = camT.getWorldPosition();
      const rp = this.root.getTransform().getWorldPosition();
      print("GB cam world " + cp.x.toFixed(1) + "," + cp.y.toFixed(1) + "," + cp.z.toFixed(1));
      print("GB root world " + rp.x.toFixed(1) + "," + rp.y.toFixed(1) + "," + rp.z.toFixed(1));
      try {
        const pr = this.cardPanel;
        const pso = pr.getSceneObject();
        const pt = pso.getTransform();
        const ls = pt.getLocalScale();
        const ws = pt.getWorldScale();
        const wp = pt.getWorldPosition();
        const bc = (pr.mainMaterial.mainPass as any).baseColor;
        print("GB panel so=" + pso.name + " parent=" + pso.getParent().name + " enabled=" + pso.enabled + " ren=" + pr.enabled + " mesh=" + (pr.mesh ? pr.mesh.name : "null") + " mat=" + pr.mainMaterial.name);
        print("GB panel ls=" + ls.x.toFixed(2) + "," + ls.y.toFixed(2) + "," + ls.z.toFixed(2) + " ws=" + ws.x.toFixed(2) + "," + ws.y.toFixed(2) + "," + ws.z.toFixed(2) + " wp=" + wp.x.toFixed(1) + "," + wp.y.toFixed(1) + "," + wp.z.toFixed(1));
        print("GB panel col=" + bc.x.toFixed(3) + "," + bc.y.toFixed(3) + "," + bc.z.toFixed(3) + "," + bc.w.toFixed(3));
        print("GB panel state blend=" + (pr.mainPass as any).blendMode + " dt=" + (pr.mainPass as any).depthTest + " dw=" + (pr.mainPass as any).depthWrite + " ro=" + pr.renderOrder);
      } catch (e) { print("GB panel ERR " + e); }
      const cw = this.card.getTransform().getWorldTransform();
      this.logScreen("card_c", this.card.getTransform().getWorldPosition());
      this.logScreen("card_tl", cw.multiplyPoint(new vec3(-15, 8.75, 0)));
      this.logScreen("card_br", cw.multiplyPoint(new vec3(15, -8.75, 0)));
      this.logScreen("ghostA", this.ghosts[0].obj.getTransform().getWorldPosition());
      this.logScreen("ghostE", this.ghosts[4].obj.getTransform().getWorldPosition());
      this.logScreen("partA", this.parts[0].transform.getWorldPosition());
      this.logScreen("partE", this.parts[4].transform.getWorldPosition());
      this.logScreen("arrow", this.arrowChip.transform.getWorldPosition());
      this.logScreen("bench_c", this.localToWorld(new vec3(0, 75, -75)));
      this.logScreen("bench_FL", this.localToWorld(new vec3(-40, 77, -53)));
      this.logScreen("bench_FR", this.localToWorld(new vec3(40, 77, -53)));
      this.logScreen("bench_BL", this.localToWorld(new vec3(-40, 77, -97)));
      this.logScreen("bench_BR", this.localToWorld(new vec3(40, 77, -97)));
    } catch (e) {
      print("GB diag ERR " + e);
    }
  }

  private localToWorld(p: vec3): vec3 {
    return this.root.getTransform().getWorldTransform().multiplyPoint(p);
  }

  private isNearGhost(p: PartRT): boolean {
    try {
      const cur = this.camera.worldSpaceToScreenSpace(p.transform.getWorldPosition());
      const tgt = this.camera.worldSpaceToScreenSpace(this.localToWorld(p.target));
      const dx = cur.x - tgt.x;
      const dy = cur.y - tgt.y;
      return isFinite(dx) && isFinite(dy) && Math.sqrt(dx * dx + dy * dy) <= SNAP_SCREEN_DIST;
    } catch (e) {
      return false;
    }
  }

  private onDrop(p: PartRT) {
    if (this.phase === "done" || this.phase === "between" || p.placed) {
      this.returnToRest(p);
      return;
    }
    const near = this.isNearGhost(p);
    if (p.index === this.step) {
      if (near) this.snapPart(p);
      else this.returnToRest(p);
    } else {
      if (near) this.wrongFeedback(p);
      this.returnToRest(p);
    }
    this.refreshPart(p);
  }

  private returnToRest(p: PartRT) {
    if (p.placed) return;
    if (p.dragging) p.dragging = false;
    p.hovered = false;
    p.returning = true;
    p.retFrom = p.transform.getLocalPosition();
    p.retStart = getTime();
    p.transform.setLocalScale(new vec3(1, 1, 1));
  }

  private wrongFeedback(p: PartRT) {
    this.playWrong();
    this.ghostRedUntil = getTime() + 0.45;
    this.arrowFlashUntil = getTime() + 0.95;
    this.refreshArrow();
  }

  private snapPart(p: PartRT) {
    p.placed = true;
    p.returning = false;
    p.dragging = false;
    p.hovered = false;
    this.placed[p.index] = true;
    p.transform.setLocalPosition(p.target);
    p.transform.setLocalScale(new vec3(1, 1, 1));
    p.labelObj.enabled = false;
    this.setColor(p.mat, 0.98, 0.94, 0.86, 1);
    try { p.collider.enabled = false; } catch (e) {}
    try { p.interactable.enabled = false; } catch (e) {}
    this.ghosts[p.index].obj.enabled = false;
    this.arrowFlashUntil = 0;
    this.playOk();
    print("GB snap " + p.letter);

    if (this.allPlaced()) {
      this.phase = "between";
      this.pendingDone = true;
      this.doneAt = getTime() + 0.55;
      return;
    }
    this.step = this.nextUnplaced(p.index);
    this.ghostT0 = getTime();
    this.refreshGhosts();
    this.updateUI();
  }

  private allPlaced(): boolean {
    for (let i = 0; i < 5; i++) if (!this.placed[i]) return false;
    return true;
  }

  private nextUnplaced(from: number): number {
    for (let k = 1; k <= 5; k++) {
      const i = (from + k) % 5;
      if (!this.placed[i]) return i;
    }
    return from;
  }

  private prevUnplaced(from: number): number {
    for (let k = 1; k <= 5; k++) {
      const i = (from - k + 5) % 5;
      if (!this.placed[i]) return i;
    }
    return from;
  }

  private nextStep() {
    if (this.phase !== "play" || this.pendingDone) return;
    this.step = this.nextUnplaced(this.step);
    this.ghostT0 = getTime();
    this.ghostRedUntil = 0;
    this.arrowFlashUntil = 0;
    this.playClick();
    this.refreshGhosts();
    this.updateUI();
    print("GB step next " + this.step);
  }

  private backStep() {
    if (this.phase !== "play" || this.pendingDone) return;
    this.step = this.prevUnplaced(this.step);
    this.ghostT0 = getTime();
    this.ghostRedUntil = 0;
    this.arrowFlashUntil = 0;
    this.playClick();
    this.refreshGhosts();
    this.updateUI();
    print("GB step back " + this.step);
  }

  private replay() {
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      p.placed = false;
      p.dragging = false;
      p.hovered = false;
      p.returning = false;
      this.placed[i] = false;
      p.transform.setLocalPosition(p.rest);
      p.transform.setLocalScale(new vec3(1, 1, 1));
      p.labelObj.enabled = true;
      try { p.collider.enabled = true; } catch (e) {}
      try { p.interactable.enabled = true; } catch (e) {}
    }
    this.phase = "play";
    this.pendingDone = false;
    this.step = 0;
    this.ghostT0 = getTime();
    this.ghostRedUntil = 0;
    this.arrowFlashUntil = 0;
    this.playClick();
    this.refreshGhosts();
    this.updateUI();
    print("GB replay");
  }

  private onKey(e: KeyPressEvent) {
    try {
      const k = e.key;
      if (k === Keys.N) this.nextStep();
      else if (k === Keys.B) this.backStep();
      else if (k === Keys.R) this.replay();
    } catch (err) {}
  }

  private playOk() {
    try {
      if (this.audioOkComp && this.audioOkComp.audioTrack) this.audioOkComp.play(1);
    } catch (e) {}
  }

  private playWrong() {
    try {
      if (this.audioWrongComp && this.audioWrongComp.audioTrack) this.audioWrongComp.play(1);
    } catch (e) {}
  }

  private playClick() {
    try {
      if (this.audioClickComp && this.audioClickComp.audioTrack) this.audioClickComp.play(1);
    } catch (e) {}
  }
}
