import { EasingFunction, Easing } from '../types/easing';
import { Lerpable, Equatable } from '../types/Lerpable';
import { Slerpable } from '../types/Slerpable';
import { isLerpable, isEquatable, isSlerpable } from '../types/type-guards';
import { SettingsProperty, SettingsChangeHandler } from './SettingsProperty';
import { Logger } from '../core/Logger';

export type PropertyChangeHandler<T> = SettingsChangeHandler<T>;

/** A clock: the current time in milliseconds. */
export type PropertyClock = () => number;

/** ω·duration at which a spring from rest has done 99.9 % of its way ((1 + x)·e^(−x) = 0.001). */
const SPRING_DONE = 9.233;

/**
 * A property that interpolates between values over time.
 *
 * Two ways to move:
 * - eased (default): from the value at the moment of the change to the target, along the easing curve, in
 *   `duration` seconds. A new target in the middle of the way starts the curve again from where the value is.
 * - spring (`setSpring()`): critically damped, in closed form. A new target in the middle of the way keeps
 *   both where the value is and how fast it moves, so there is no kink however often the target changes.
 *   `duration` is the time a move from rest needs for 99.9 % of its way; the easing is not used. A changed
 *   duration counts from the next target on, the running move keeps its own.
 *   Numbers and everything that lerps move exactly like that. A rotation (slerp) does not jump and arrives;
 *   at a new target its components may change sign, which is the same rotation. A value that cannot be mixed
 *   (a flag, a name) switches once, when half of the way is done.
 *
 * Time comes from a clock in milliseconds: the browser's high-resolution clock unless another one is set for
 * all properties (`InterpolatedProperty.defaultClock`) or for one (`setClock`), e.g. for tests, slow motion
 * or a paused scene.
 *
 * @template T The type of the property value.
 */
export class InterpolatedProperty<T> extends SettingsProperty<T> {
    /** The clock of every property that has none of its own (milliseconds). */
    public static defaultClock: PropertyClock = () => performance.now();

    private _targetValue: T | null = null;
    /** When the running move began (clock time); null = no move running. */
    private _animationStartTime: number | null = null;
    private _startValue: T | null = null;
    private _duration: number = 0.5;
    private _easing: EasingFunction = Easing.exponentialOut;
    private _clock: PropertyClock | null = null;
    public showCurrentValueInUI: boolean = false;

    // === Spring mode ===
    private _springEnabled: boolean = false;
    /** Where the value would be heading at the start of the move: start + velocity/ω (the start itself from rest). */
    private _springLead: T | null = null;
    /** The stiffness ω of the running move (from the duration at its start; a later setDuration counts from the next target on). */
    private _moveOmega: number = 0;
    /** A spring counts as arrived when less than this share of its way is left. */
    private _restFraction: number = 1e-4;

    // === Sin animation mode (numeric-only) ===
    private _sinEnabled: boolean = false;
    private _sinAmplitude: number = 0;
    private _sinFrequencyHz: number = 1;
    private _sinPhaseRad: number = 0;
    private _sinStartTimeMs: number = 0;

    constructor(
        name: string, 
        initialValue: T | null, 
        defaultValue: T | null, 
        defaultDuration: number = 0.5, 
        groupName?: string, 
        parent?: SettingsProperty<T>
    ) {
        super(name, defaultValue, groupName);
        this._targetValue = initialValue;
        this._duration = defaultDuration;
        
        if (parent) {
            this.addParent(parent);
        }
        
        const effectiveInitialValue = this.value;
        
        if (effectiveInitialValue !== null) {
            this._startValue = effectiveInitialValue;
        } else {
            this._startValue = {} as T; 
        }
        
        this._animationStartTime = null;
    }

    /** The current time of this property's clock, in milliseconds. */
    protected now(): number {
        return (this._clock ?? InterpolatedProperty.defaultClock)();
    }

    /** Seconds since the running move began (0 if none is running). */
    private elapsed(): number {
        return this._animationStartTime === null ? 0 : Math.max(0, (this.now() - this._animationStartTime) / 1000);
    }

    /** The stiffness ω a move gets that starts now: 99.9 % of the way after the duration. */
    private get springOmega(): number {
        return this._duration > 0 ? SPRING_DONE / this._duration : Infinity;
    }

    /**
     * The share of the way a spring has left after `tau` seconds: (1 + ωτ)·e^(−ωτ), falling from 1 to 0.
     * The value is `target.mix(start.mix(lead, s), k)` with s = ωτ / (1 + ωτ) and k this share, which is the
     * closed form target + ((start − target) + ωτ·(lead − target))·e^(−ωτ) written with interpolations only,
     * so it also works for vectors, colours and anything else that can lerp.
     */
    private springLeft(tau: number): number {
        const x = this._moveOmega * tau;
        return (1 + x) * Math.exp(-x);
    }

    protected duGetValue(): T | null {
        // When sine animation is enabled, we oscillate around the target (or parent target) value
        // and ignore normal interpolation. This only applies to numeric properties.
        if (this._sinEnabled) {
            const base = this.targetValue as any; // use hierarchical target value as the center
            if (base === null || base === undefined) {
                return null;
            }
            if (typeof base === 'number') {
                const nowMs = this.now();
                const tSec = (nowMs - this._sinStartTimeMs) / 1000;
                const value = base + this._sinAmplitude * Math.sin(2 * Math.PI * this._sinFrequencyHz * tSec + this._sinPhaseRad);
                return this.clampToBounds(value) as any as T;
            }
            // Non-numeric types are not supported for sine mode; fall back to normal behavior
        }

        if (this._targetValue === null || this._targetValue === undefined) {
            return null;
        }

        if (!this.isInterpolating) {
            return this._targetValue;
        }

        const elapsed = this.elapsed();

        if (this._springEnabled) {
            const x = this._moveOmega * elapsed;
            const left = (1 + x) * Math.exp(-x);
            // a value that cannot be mixed (a flag, a name) switches once, when half of the way is done
            if (!this.canMix(this._startValue, this._targetValue)) return left < 0.5 ? this._targetValue : this._startValue;
            const from = this.interpolate(this._startValue!, this._springLead ?? this._startValue!, x / (1 + x));
            return this.interpolate(this._targetValue, from, left);
        }

        if (elapsed >= this._duration) {
            return this._targetValue;
        }

        const t = Math.min(elapsed / this._duration, 1);
        const easedT = this._easing(t);

        return this.interpolate(this._startValue!, this._targetValue, easedT);
    }

    protected doSetValue(newValue: T | null): void {
        const oldValue = this.duGetValue(); // Use getCurrentValue to avoid re-triggering animation logic

        if (this.isEqual(newValue, this._targetValue)) {
            return;
        }

        // While sine mode is active, we do not run the normal interpolation curve.
        if (this._sinEnabled) {
            this._targetValue = newValue;
            this._startValue = newValue as any; // not used in sine mode
            this._springLead = null;
            this._animationStartTime = null;
            return;
        }

        if (this.isInterpolating) {
            if (this._springEnabled && newValue !== null) {
                const was = this._moveOmega, next = this.springOmega;
                if (this.canMix(oldValue, newValue) && this.canMix(this._targetValue, newValue)) {
                    // keep the speed: the new lead is where the value was heading, value + velocity/ω,
                    // which is the old lead drawn towards the old target by e^(−ωτ)
                    const lead = this._springLead ?? this._startValue!;
                    let heading: T | null = this.interpolate(this._targetValue!, lead, Math.exp(-was * this.elapsed()));
                    // another duration from here on: the same speed is another distance ahead
                    if (next !== was) heading = next > 0 && Number.isFinite(next) ? this.interpolate(oldValue!, heading, was / next) : null;
                    this._springLead = heading;
                } else {
                    this._springLead = null;
                }
                this._moveOmega = next;
            } else {
                this._springLead = null;
            }
            this._targetValue = newValue;
            this._startValue = oldValue!; // Re-capture the start value for the new curve
            this._animationStartTime = this.now(); // Reset time to start the new curve
            return;
        }

        this._targetValue = newValue;
        this._springLead = null; // from rest
        this._moveOmega = this.springOmega;

        if (newValue === null) {
            this._animationStartTime = null;
            return;
        }

        if (oldValue === null) {
            this._startValue = newValue;
            this._animationStartTime = null;
        } else {
            this._startValue = oldValue;
            this._animationStartTime = this.now();
        }
    }

    setImmediate(value: T | null): void {
        const oldValue = this.value;
        const wasChanged = !this.isEqual(value, oldValue);

        // ALWAYS stop any running animation and set value immediately
        // This is critical for physics systems where position must be enforced
        // even if the target value hasn't changed (e.g., RIGID constraints)
        this._targetValue = value;

        if (value !== null) {
            this._startValue = value;
        }
        this._springLead = null;
        this._animationStartTime = null; // ALWAYS stop animation

        // Only fire change event if value actually changed
        if (wasChanged) {
            this.fireChangeEvent(value, oldValue);
        }
    }

    setDuration(duration: number): this {
        // a move that has ended under the old duration has ended: a longer one must not bring it back
        void this.isInterpolating;
        this._duration = duration;
        return this;
    }

    setEasing(easing: EasingFunction): this {
        this._easing = easing;
        return this;
    }

    /**
     * Move as a critically damped spring instead of along the easing curve (see the class description).
     * Switching in the middle of a move goes on from where the value is; a number also keeps its speed.
     */
    setSpring(enabled: boolean = true): this {
        if (enabled === this._springEnabled) return this;
        if (this.isInterpolating) {
            const current = this.duGetValue();
            const speed = this.velocity;
            this._startValue = current;
            this._springLead = enabled && typeof current === 'number' && this._duration > 0
                ? ((current + speed / this.springOmega) as any as T)
                : null;
            this._moveOmega = this.springOmega;
            this._animationStartTime = this.now();
        } else {
            this._animationStartTime = null; // a move that ended long ago is not a move of the other kind
        }
        this._springEnabled = enabled;
        return this;
    }

    get isSpring(): boolean {
        return this._springEnabled;
    }

    /**
     * When a spring counts as arrived: once less than this share of its way is left (default 0.0001, reached
     * about 1.27 × duration after a start from rest). From then on the value is exactly the target.
     */
    setRestFraction(fraction: number): this {
        if (Number.isFinite(fraction)) this._restFraction = Math.min(Math.max(fraction, 1e-12), 0.5);
        return this;
    }

    get restFraction(): number {
        return this._restFraction;
    }

    /**
     * Give this property its own clock (milliseconds); null = the shared `InterpolatedProperty.defaultClock`.
     * A running move (or sine) goes on from where it is on the new clock. Replacing `defaultClock` itself
     * cannot do that for the properties that use it: do it before they move.
     */
    setClock(clock: PropertyClock | null): this {
        if (clock === this._clock) return this;
        const moving = this.isInterpolating, before = this.now();
        this._clock = clock;
        const shift = this.now() - before;
        if (moving && this._animationStartTime !== null) this._animationStartTime += shift;
        this._sinStartTimeMs += shift;
        return this;
    }

    get isInterpolating(): boolean {
        if (this._sinEnabled) return false; // sine mode overrides normal interpolation
        if (this._animationStartTime === null || this._targetValue === null) return false;

        const running = this._springEnabled
            ? Number.isFinite(this._moveOmega) && this.springLeft(this.elapsed()) >= this._restFraction
            : this.elapsed() < this._duration;

        // a move that was seen finished stays finished, whatever the clock reads later (another clock,
        // a clock set back): it must never run a second time
        if (!running) {
            this._animationStartTime = null;
            this._springLead = null;
        }
        return running;
    }

    /**
     * How fast the value changes right now, per second. Numbers only; 0 for other types and at rest. It is the
     * speed of this property's own move: one that has no value of its own and follows a parent reports 0.
     */
    get velocity(): number {
        if (this._sinEnabled) {
            const base = this.targetValue;
            if (typeof base !== 'number') return 0;
            const w = 2 * Math.PI * this._sinFrequencyHz;
            const angle = w * (this.now() - this._sinStartTimeMs) / 1000 + this._sinPhaseRad;
            const raw = base + this._sinAmplitude * Math.sin(angle);
            if (this.clampToBounds(raw) !== raw) return 0; // held at a bound
            return this._sinAmplitude * w * Math.cos(angle);
        }
        if (!this.isInterpolating) return 0;
        const start = this._startValue, target = this._targetValue;
        if (typeof start !== 'number' || typeof target !== 'number') return 0;
        const tau = this.elapsed();

        if (this._springEnabled) {
            const w = this._moveOmega, x = w * tau;
            const lead = typeof this._springLead === 'number' ? this._springLead : start;
            return w * Math.exp(-x) * ((lead - target) * (1 - x) - (start - target));
        }

        // the slope of the easing curve, measured over a small step that stays inside the curve (some curves
        // jump at their very end, e.g. exponentialOut from 0.999 to 1)
        const t = tau / this._duration, h = 1e-4;
        const a = t + h < 1 ? Math.max(0, t - h) : t - h;
        const b = t + h < 1 ? t + h : t;
        return (target - start) * (this._easing(b) - this._easing(a)) / ((b - a) * this._duration);
    }

    get duration(): number {
        return this._duration;
    }

    get targetValue(): T | null {
        // 1. Check for a local target value first.
        if (this._targetValue !== null) {
            return this._targetValue;
        }

        // 2. If no local value, traverse the parent chain recursively.
        for (const parent of this.getParents()) {
            if ('targetValue' in parent && parent.targetValue !== null) {
                return parent.targetValue as T | null;
            }
            // Fallback for simple properties where value is the target
            if (parent.value !== null) {
                return parent.value;
            }
        }
        
        // 3. If no target found anywhere, return the default value.
        return this._defaultValue;
    }

    set targetValue(newValue: T | null) {
        this.value = newValue;
    }

    get progress(): number {
        if (this._animationStartTime === null) return 1;

        if (this._springEnabled) {
            return this.isInterpolating ? 1 - this.springLeft(this.elapsed()) : 1;
        }

        return this._duration > 0 ? Math.min(this.elapsed() / this._duration, 1) : 1;
    }

    /** Can the two values be mixed (numbers, things that lerp or slerp), or only be switched? */
    private canMix(a: T | null, b: T | null): boolean {
        if (typeof a === 'number' && typeof b === 'number') return true;
        return (isSlerpable(a) && isSlerpable(b)) || (isLerpable(a) && isLerpable(b));
    }

    private interpolate(start: T, end: T, t: number): T {
        if (isSlerpable(start) && isSlerpable(end)) {
            return (start as Slerpable<T>).slerp(end, t);
        }

        if (isLerpable(start) && isLerpable(end)) {
            return (start as Lerpable<T>).lerp(end, t);
        }

        if (typeof start === 'number' && typeof end === 'number') {
            return (start + (end - start) * t) as T;
        }

        return t < 0.5 ? start : end;
    }

    protected isEqual(a: T | null, b: T | null): boolean {
        if (a === null || a === undefined) return a === b;
        if (b === null || b === undefined) return false;

        if (isEquatable(a)) {
            return (a as Equatable<T>).equals(b as T);
        }

        if (typeof a === 'number' && typeof b === 'number') {
            return Math.abs(a - b) < 0.000001;
        }
        
        return a === b;
    }

    static create<T>(
        name: string, 
        initialValue: T | null, 
        defaultValue: T | null, 
        duration: number = 0.5, 
        groupName?: string, 
        parent?: SettingsProperty<T>
    ): InterpolatedProperty<T> {
        return new InterpolatedProperty(name, initialValue, defaultValue, duration, groupName, parent);
    }

    withEasing(easing: EasingFunction): this {
        this._easing = easing;
        return this;
    }

    withDuration(duration: number): this {
        return this.setDuration(duration);
    }

    withSpring(enabled: boolean = true): this {
        return this.setSpring(enabled);
    }

    withClock(clock: PropertyClock | null): this {
        return this.setClock(clock);
    }

    withCurrentValueInUI(show: boolean = true): this {
        this.showCurrentValueInUI = show;
        return this;
    }

    public clone(): SettingsProperty<T> {
        const cloned = new InterpolatedProperty<T>(
            this.name,
            this.targetValue,
            this._defaultValue,
            this._duration,
            this.groupName
        );
        cloned.setEasing(this._easing);
        cloned.setClock(this._clock);
        cloned.setSpring(this._springEnabled);
        cloned.setRestFraction(this._restFraction);
        cloned.withCurrentValueInUI(this.showCurrentValueInUI);
        cloned.setBounds(this.boundsMin, this.boundsMax, this.boundsStep);
        this.getParents().forEach(p => cloned.addParent(p));
        // Copy sine animation state
        (cloned as any)._sinEnabled = this._sinEnabled;
        (cloned as any)._sinAmplitude = this._sinAmplitude;
        (cloned as any)._sinFrequencyHz = this._sinFrequencyHz;
        (cloned as any)._sinPhaseRad = this._sinPhaseRad;
        (cloned as any)._sinStartTimeMs = cloned.now();
        return cloned;
    }

    // === Public API: Sine animation ===
    /**
     * Enable sinusoidal animation around the target value (numeric-only).
     * While active, normal interpolation is disabled and the property returns target + A*sin(2πft + phase).
     */
    public enableSinAnimation(params?: { amplitude?: number; frequencyHz?: number; phaseRad?: number }): this {
        if (params) {
            if (typeof params.amplitude === 'number') this._sinAmplitude = params.amplitude;
            if (typeof params.frequencyHz === 'number') this._sinFrequencyHz = params.frequencyHz;
            if (typeof params.phaseRad === 'number') this._sinPhaseRad = params.phaseRad;
        }
        this._sinStartTimeMs = this.now();
        this._sinEnabled = true;
        // Stop any ongoing interpolation
        this._springLead = null;
        this._animationStartTime = null;
        return this;
    }

    /** Disable sinusoidal animation and restore normal interpolation behavior. */
    public disableSinAnimation(): this {
        this._sinEnabled = false;
        return this;
    }

    /** Update sine parameters without toggling the enabled state. */
    public setSinParameters(amplitude: number, frequencyHz: number, phaseRad: number = 0): this {
        this._sinAmplitude = amplitude;
        this._sinFrequencyHz = frequencyHz;
        this._sinPhaseRad = phaseRad;
        return this;
    }

    // Clamp helper for numeric bounds
    private clampToBounds(value: number): number {
        let v = value;
        if (typeof this.boundsMin === 'number' && v < this.boundsMin) v = this.boundsMin;
        if (typeof this.boundsMax === 'number' && v > this.boundsMax) v = this.boundsMax;
        return v;
    }
}