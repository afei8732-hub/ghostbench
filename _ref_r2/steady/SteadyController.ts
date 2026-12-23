/**
 * SteadyController — hands-free CPR rehearsal coach state machine.
 * States: IDLE → COMPRESSIONS (30) → BREATHE (10 s) → repeat ×5 → SUMMARY.
 * Beat timing follows the AUDIO CLOCK (AudioComponent.position), not frame time.
 * AudioTrackAsset is a 30-beat 110 BPM tick loop; position advances with hardware. */

const BPM = 110
const BEAT_SEC = 60 / BPM
const BEATS_PER_CYCLE = 30
const TOTAL_CYCLES = 5
const BREATHE_SEC = 10
// No buttons in the shipped Lens: the intro card is readable for AUTO_START_SEC,
// then the rehearsal begins on its own.
const AUTO_START_SEC = 6
const RESTART_SEC = 2
const LOOP_BEATS = 30
const LOOP_SEC = BEAT_SEC * LOOP_BEATS

export enum SteadyState { Idle, Compressions, Breathe, Summary }

import { SteadyWorld } from "./SteadyWorld"

@component
export class SteadyController extends BaseScriptComponent {
    @input world: SteadyWorld
    @input startPanelRoot: SceneObject
    @input stopPanelRoot: SceneObject
    @input summaryPanelRoot: SceneObject
    @input summaryBodyLabel: Text
    @input audio: AudioComponent

    // Local aliases (resolved from world on Start)
    private ringObject: SceneObject
    private counterLabel: Text
    private cycleLabel: Text
    private breatheLabel: Text
    private arcSegments: SceneObject[] = []

    state: SteadyState = SteadyState.Idle
    private cycle = 0
    private lastBeatIndex = -1
    private breatheEnd = 0
    private phaseStartLoop = 0      // audio.position at phase start (mod loop)
    private phaseStartAbs = 0       // monotonic getTime at phase start
    private totalSessionStart = 0
    private pulseStart = 0
    private pulseActive = false
    private audioStalled = false
    private bootAt = 0

    onAwake() {
        this.createEvent("OnStartEvent").bind(() => this.onStart())
        this.createEvent("UpdateEvent").bind(() => this.onUpdate())
    }

    private onStart() {
        if (this.world) {
            this.ringObject = this.world.ringObject
            this.counterLabel = this.world.counterText
            this.cycleLabel = this.world.cycleText
            this.breatheLabel = this.world.breatheText
            this.arcSegments = this.world.arcSegments
        }
        if (this.audio) {
            this.audio.play(-1)
        }
        this.setState(SteadyState.Idle)
        this.bootAt = getTime() + AUTO_START_SEC
    }

    // ── Public API called by UI buttons ──
    startSession() {
        this.cycle = 1
        this.lastBeatIndex = -1
        this.totalSessionStart = getTime()
        this.markPhaseStart()
        this.setState(SteadyState.Compressions)
    }
    stopSession() {
        this.setState(SteadyState.Idle)
        this.bootAt = getTime() + RESTART_SEC
    }
    restartSession() {
        this.setState(SteadyState.Idle)
        this.bootAt = getTime() + RESTART_SEC
    }

    private markPhaseStart() {
        this.audioStalled = false
        this.phaseStartAbs = getTime()
        this.phaseStartLoop = this.audio ? this.audio.position : 0
    }

    // ── State handling ──
    private setState(s: SteadyState) {
        this.state = s
        if (this.startPanelRoot) this.startPanelRoot.enabled = (s === SteadyState.Idle)
        if (this.stopPanelRoot) this.stopPanelRoot.enabled = (s === SteadyState.Compressions || s === SteadyState.Breathe)
        if (this.summaryPanelRoot) this.summaryPanelRoot.enabled = (s === SteadyState.Summary)
        if (this.counterLabel) this.counterLabel.getSceneObject().enabled = (s === SteadyState.Compressions)
        if (this.cycleLabel) this.cycleLabel.getSceneObject().enabled = (s === SteadyState.Compressions || s === SteadyState.Breathe)
        if (this.breatheLabel) this.breatheLabel.getSceneObject().enabled = (s === SteadyState.Breathe)

        if (s === SteadyState.Summary) {
            const totalSec = Math.max(1, getTime() - this.totalSessionStart)
            const totalCompressions = TOTAL_CYCLES * BEATS_PER_CYCLE
            const avgRate = totalCompressions / (totalSec / 60)
            if (this.summaryBodyLabel) {
                this.summaryBodyLabel.text =
                    `${TOTAL_CYCLES} cycles · ${totalCompressions} reps\n` +
                    `time ${this.fmtTime(totalSec)}\n` +
                    `avg ${Math.round(avgRate)}/min`
            }
        }
        if (s === SteadyState.Idle || (s === SteadyState.Compressions && this.cycle === 1 && this.lastBeatIndex === -1)) {
            for (const seg of this.arcSegments) if (seg) seg.enabled = false
        }
        if (s === SteadyState.Idle) {
            if (this.counterLabel) this.counterLabel.text = ""
            if (this.cycleLabel) this.cycleLabel.text = ""
            if (this.breatheLabel) this.breatheLabel.text = ""
        }
    }

    private onUpdate() {
        if (this.state === SteadyState.Idle && this.bootAt > 0 && getTime() >= this.bootAt) {
            this.bootAt = 0
            this.startSession()
        }
        switch (this.state) {
            case SteadyState.Compressions: this.tickCompressions(); break
            case SteadyState.Breathe: this.tickBreathe(); break
        }
        this.tickPulse()
    }

    // ── Audio clock: seconds since phaseStartAbs, derived from audio.position ──
    private audioPhaseTimeSec(): number {
        const real = getTime() - this.phaseStartAbs
        if (!this.audio) return real
        const nowPos = this.audio.position
        let delta = nowPos - this.phaseStartLoop
        // unwrap if the loop wrapped
        while (delta < 0) delta += LOOP_SEC
        // Some preview hosts advance the audio mixer slower than wall time. If the
        // audio clock visibly lags after the first second of a phase, fall back to
        // the wall clock so the 110 BPM cadence stays correct.
        if (real > 1.0 && delta < real * 0.85) this.audioStalled = true
        if (this.audioStalled) return real
        return delta
    }

    private tickCompressions() {
        const t = this.audioPhaseTimeSec()
        const beatIndex = Math.floor(t / BEAT_SEC)
        if (beatIndex !== this.lastBeatIndex && beatIndex >= 0 && beatIndex < BEATS_PER_CYCLE) {
            this.lastBeatIndex = beatIndex
            this.triggerPulse()
            if (this.counterLabel) this.counterLabel.text = `${beatIndex + 1} / ${BEATS_PER_CYCLE}`
            if (this.cycleLabel) this.cycleLabel.text = `cycle ${this.cycle} / ${TOTAL_CYCLES}`
        }
        if (beatIndex >= BEATS_PER_CYCLE) {
            this.breatheEnd = getTime() + BREATHE_SEC
            this.setState(SteadyState.Breathe)
        }
    }

    private tickBreathe() {
        const remain = Math.max(0, this.breatheEnd - getTime())
        if (this.breatheLabel) {
            this.breatheLabel.text = `give 2 breaths\n${remain.toFixed(1)}`
        }
        if (remain <= 0) {
            this.completeCycle()
        }
    }

    private completeCycle() {
        const idx = this.cycle - 1
        if (this.arcSegments && idx < this.arcSegments.length) {
            const seg = this.arcSegments[idx]
            if (seg) seg.enabled = true
        }
        if (this.cycle >= TOTAL_CYCLES) {
            this.setState(SteadyState.Summary)
        } else {
            this.cycle += 1
            this.lastBeatIndex = -1
            this.markPhaseStart()
            this.setState(SteadyState.Compressions)
        }
    }

    // ── Ring pulse (driven by audio-time since beat, 180 ms) ──
    private triggerPulse() {
        this.pulseStart = getTime()
        this.pulseActive = true
    }
    private tickPulse() {
        if (!this.ringObject) return
        const t = this.ringObject.getTransform()
        if (!this.pulseActive) {
            t.setLocalScale(new vec3(12, 0.05, 12))
            return
        }
        const k = (getTime() - this.pulseStart) / 0.18
        if (k >= 1) {
            t.setLocalScale(new vec3(12, 0.05, 12))
            this.pulseActive = false
            return
        }
        const s = 1 + 0.25 * (1 - k) * (1 - k)
        t.setLocalScale(new vec3(12 * s, 0.05, 12 * s))
    }

    private fmtTime(sec: number): string {
        const m = Math.floor(sec / 60)
        const s = Math.floor(sec % 60)
        return `${m}:${s.toString().padStart(2, "0")}`
    }
}
