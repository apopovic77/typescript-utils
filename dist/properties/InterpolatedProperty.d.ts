import { EasingFunction } from '../types/easing';
import { SettingsProperty, SettingsChangeHandler } from './SettingsProperty';
export type PropertyChangeHandler<T> = SettingsChangeHandler<T>;
/** A clock: the current time in milliseconds. */
export type PropertyClock = () => number;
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
export declare class InterpolatedProperty<T> extends SettingsProperty<T> {
    /** The clock of every property that has none of its own (milliseconds). */
    static defaultClock: PropertyClock;
    private _targetValue;
    /** When the running move began (clock time); null = no move running. */
    private _animationStartTime;
    private _startValue;
    private _duration;
    private _easing;
    private _clock;
    showCurrentValueInUI: boolean;
    private _springEnabled;
    /** Where the value would be heading at the start of the move: start + velocity/ω (the start itself from rest). */
    private _springLead;
    /** The stiffness ω of the running move (from the duration at its start; a later setDuration counts from the next target on). */
    private _moveOmega;
    /** A spring counts as arrived when less than this share of its way is left. */
    private _restFraction;
    private _sinEnabled;
    private _sinAmplitude;
    private _sinFrequencyHz;
    private _sinPhaseRad;
    private _sinStartTimeMs;
    constructor(name: string, initialValue: T | null, defaultValue: T | null, defaultDuration?: number, groupName?: string, parent?: SettingsProperty<T>);
    /** The current time of this property's clock, in milliseconds. */
    protected now(): number;
    /** Seconds since the running move began (0 if none is running). */
    private elapsed;
    /** The stiffness ω a move gets that starts now: 99.9 % of the way after the duration. */
    private get springOmega();
    /**
     * The share of the way a spring has left after `tau` seconds: (1 + ωτ)·e^(−ωτ), falling from 1 to 0.
     * The value is `target.mix(start.mix(lead, s), k)` with s = ωτ / (1 + ωτ) and k this share, which is the
     * closed form target + ((start − target) + ωτ·(lead − target))·e^(−ωτ) written with interpolations only,
     * so it also works for vectors, colours and anything else that can lerp.
     */
    private springLeft;
    protected duGetValue(): T | null;
    protected doSetValue(newValue: T | null): void;
    setImmediate(value: T | null): void;
    setDuration(duration: number): this;
    setEasing(easing: EasingFunction): this;
    /**
     * Move as a critically damped spring instead of along the easing curve (see the class description).
     * Switching in the middle of a move goes on from where the value is; a number also keeps its speed.
     */
    setSpring(enabled?: boolean): this;
    get isSpring(): boolean;
    /**
     * When a spring counts as arrived: once less than this share of its way is left (default 0.0001, reached
     * about 1.27 × duration after a start from rest). From then on the value is exactly the target.
     */
    setRestFraction(fraction: number): this;
    get restFraction(): number;
    /**
     * Give this property its own clock (milliseconds); null = the shared `InterpolatedProperty.defaultClock`.
     * A running move (or sine) goes on from where it is on the new clock. Replacing `defaultClock` itself
     * cannot do that for the properties that use it: do it before they move.
     */
    setClock(clock: PropertyClock | null): this;
    get isInterpolating(): boolean;
    /**
     * How fast the value changes right now, per second. Numbers only; 0 for other types and at rest. It is the
     * speed of this property's own move: one that has no value of its own and follows a parent reports 0.
     */
    get velocity(): number;
    get duration(): number;
    get targetValue(): T | null;
    set targetValue(newValue: T | null);
    get progress(): number;
    /** Can the two values be mixed (numbers, things that lerp or slerp), or only be switched? */
    private canMix;
    private interpolate;
    protected isEqual(a: T | null, b: T | null): boolean;
    static create<T>(name: string, initialValue: T | null, defaultValue: T | null, duration?: number, groupName?: string, parent?: SettingsProperty<T>): InterpolatedProperty<T>;
    withEasing(easing: EasingFunction): this;
    withDuration(duration: number): this;
    withSpring(enabled?: boolean): this;
    withClock(clock: PropertyClock | null): this;
    withCurrentValueInUI(show?: boolean): this;
    clone(): SettingsProperty<T>;
    /**
     * Enable sinusoidal animation around the target value (numeric-only).
     * While active, normal interpolation is disabled and the property returns target + A*sin(2πft + phase).
     */
    enableSinAnimation(params?: {
        amplitude?: number;
        frequencyHz?: number;
        phaseRad?: number;
    }): this;
    /** Disable sinusoidal animation and restore normal interpolation behavior. */
    disableSinAnimation(): this;
    /** Update sine parameters without toggling the enabled state. */
    setSinParameters(amplitude: number, frequencyHz: number, phaseRad?: number): this;
    private clampToBounds;
}
