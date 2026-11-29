// InterpolatedProperty: the eased move as it always was, the exchangeable clock, the spring mode.
// Run: npm test
import { InterpolatedProperty } from '../src/properties/InterpolatedProperty';
import { Vector3 } from '../src/types/Vector3';
import { Color } from '../src/types/Color';
import { Quaternion } from '../src/types/Quaternion';
import { Easing } from '../src/types/easing';

let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const near = (a: number, b: number, e = 1e-9) => Math.abs(a - b) < e;

// a clock the test moves by hand (seconds in, milliseconds out)
let T = 0;
const clock = () => T * 1000;
const at = (t: number) => { T = t; };
const num = (v: number, duration = 0.5) => new InterpolatedProperty<number>('n', v, null, duration).setClock(clock);
const OMEGA = (duration: number) => 9.233 / duration;

// ------------------------------------------------------------------ eased, as before
{
  at(0);
  const p = num(0);
  ok(p.value === 0 && !p.isInterpolating && p.progress === 1, 'new property: at its value, at rest');
  let fired = 0; p.on(() => fired++);
  p.value = 10;
  ok(p.isInterpolating && p.value === 0 && p.targetValue === 10, 'a move that begins at clock time 0 runs (0 is a time, not "stopped")');
  at(0.25);
  ok(near(p.value!, 10 * (1 - Math.pow(2, -5))), `eased, half way: exponentialOut as before (${p.value})`);
  ok(near(p.progress, 0.5), 'progress is the share of the duration');
  at(0.5);
  ok(p.value === 10 && !p.isInterpolating && p.progress === 1, 'after the duration: exactly the target, at rest');
  ok(fired === 1, 'one change event for one change');
  p.value = 10;
  ok(fired === 1 && !p.isInterpolating, 'the same target again: nothing happens');

  // a new target on the way starts the curve again from where the value is
  at(1); p.value = 20; at(1.1);
  const mid = p.value!;
  p.value = 0;
  ok(near(p.value!, mid), 'eased, new target on the way: goes on from where it is');
  at(1.35); ok(near(p.value!, mid * Math.pow(2, -5)), 'and follows the curve from there');
  at(1.6); ok(p.value === 0, 'and arrives');

  at(2); p.value = 5; at(2.1); p.setImmediate(7);
  ok(p.value === 7 && !p.isInterpolating && p.velocity === 0, 'setImmediate: there at once, at rest');
}
{
  at(0);
  const p = num(0, 1).setEasing(Easing.linear);
  p.value = 8; at(0.3);
  ok(near(p.value!, 2.4) && near(p.velocity, 8, 1e-6), `eased: velocity is the slope of the curve (${p.velocity})`);
  const q = num(0, 1).setEasing(Easing.easeInOutQuad);
  at(1); q.value = 4; at(1.25);
  const v = q.velocity; at(1.2501); const a = q.value!; at(1.2499); const b = q.value!;
  ok(near(v, (a - b) / 0.0002, 1e-3), `eased, any curve: velocity matches the measured slope (${v})`);
}

// ------------------------------------------------------------------ the clock
{
  at(0);
  let own = 0;
  const p = new InterpolatedProperty<number>('n', 0, null, 1).setEasing(Easing.linear).setClock(() => own);
  p.value = 10; own = 500; at(99);
  ok(near(p.value!, 5), 'a property with its own clock listens only to it');
  const before = InterpolatedProperty.defaultClock;
  let shared = 0;
  InterpolatedProperty.defaultClock = () => shared;
  const q = new InterpolatedProperty<number>('n', 0, null, 1).setEasing(Easing.linear);
  q.value = 10; shared = 250;
  ok(near(q.value!, 2.5), 'a property without one uses the shared default clock');
  p.setClock(null); shared = 250;
  InterpolatedProperty.defaultClock = before;
  const r = new InterpolatedProperty<number>('n', 1, null, 0.01);
  r.value = 2;
  ok(r.isInterpolating && typeof r.value === 'number', 'the default clock is the real one');

  at(0);
  const s = num(3);
  s.enableSinAnimation({ amplitude: 2, frequencyHz: 1 });
  at(0.25);
  ok(near(s.value!, 5) && near(s.velocity, 0, 1e-9), 'sine mode runs on the clock (quarter period: at the top, speed 0)');
  at(0.5); ok(near(s.value!, 3, 1e-9) && near(s.velocity, -4 * Math.PI, 1e-9), 'sine mode: velocity at the zero crossing');
}

// ------------------------------------------------------------------ spring, numbers
{
  at(0);
  const p = num(0, 0.6).setSpring();
  ok(p.isSpring && !p.isInterpolating, 'spring mode on, still at rest');
  p.value = 100;
  ok(p.value === 0 && p.velocity === 0, 'spring from rest: starts where it is, with speed 0');
  const w = OMEGA(0.6);
  let exact = true, rising = true, last = 0;
  for (let t = 0.02; t < 0.7; t += 0.02) {
    at(t);
    const want = 100 - 100 * (1 + w * t) * Math.exp(-w * t);
    if (!near(p.value!, want, 1e-9)) exact = false;
    if (p.value! < last || p.value! > 100) rising = false;
    last = p.value!;
  }
  ok(exact, 'spring from rest: the closed form target + (c1 + c2·t)·e^(−ωt)');
  ok(rising, 'spring from rest: rises all the way and never passes the target');
  at(0.6); ok(near(p.value!, 99.9, 1e-3) && p.isInterpolating, `after the duration 99.9 % of the way is done (${p.value})`);
  at(0.6 * 1.28); ok(p.value === 100 && !p.isInterpolating && p.progress === 1 && p.velocity === 0, 'a little later it has arrived: exactly the target, at rest');

  // new targets on the way: against a step-by-step integration of the same spring
  at(0);
  const q = num(0, 0.5).setSpring();
  const w2 = OMEGA(0.5);
  let x = 0, v = 0, target = 0, worst = 0, worstV = 0;
  const plan: Record<number, number> = { 0: 100, 120: -40, 200: 300, 205: 10, 500: 55 };
  const h = 0.001;
  const acc = (xx: number, vv: number) => -2 * w2 * vv - w2 * w2 * (xx - target);
  for (let i = 0; i < 900; i++) {
    at(i * h);
    if (plan[i] !== undefined) {
      const xb = q.value!, vb = q.velocity;
      target = plan[i]; q.value = target;
      if (!near(q.value!, xb, 1e-9) || !near(q.velocity, vb, 1e-6)) worstV = Infinity;
    }
    worst = Math.max(worst, Math.abs(q.value! - x));
    worstV = Math.max(worstV, Math.abs(q.velocity - v));
    // RK4
    const k1x = v, k1v = acc(x, v);
    const k2x = v + h / 2 * k1v, k2v = acc(x + h / 2 * k1x, v + h / 2 * k1v);
    const k3x = v + h / 2 * k2v, k3v = acc(x + h / 2 * k2x, v + h / 2 * k2v);
    const k4x = v + h * k3v, k4v = acc(x + h * k3x, v + h * k3v);
    x += h / 6 * (k1x + 2 * k2x + 2 * k3x + k4x); v += h / 6 * (k1v + 2 * k2v + 2 * k3v + k4v);
  }
  ok(worst < 1e-6 && worstV < 1e-3, `five targets on the way: value and speed never jump, same path as the integrated spring (off by ${worst.toExponential(1)}, speed ${worstV.toExponential(1)})`);
  at(2); ok(q.value === 55 && !q.isInterpolating, 'and it comes to rest on the last target');

  // another duration on the way: counts from the next target on, and nothing jumps
  at(0);
  const u = num(0, 0.4).setSpring();
  u.value = 50; at(0.1);
  const ux = u.value!, uv = u.velocity;
  u.setDuration(1.2);
  ok(near(u.value!, ux, 1e-12) && near(u.velocity, uv, 1e-9), 'a new duration alone changes nothing on the running move');
  u.value = -20;
  ok(near(u.value!, ux, 1e-9) && near(u.velocity, uv, 1e-6), 'a new target with another duration: same value, same speed');
  {
    const wu = OMEGA(1.2); let xx = ux, vv = uv, off = 0; const hh = 0.0005;
    const f = (a: number, b: number) => -2 * wu * b - wu * wu * (a + 20);
    for (let i = 0; i < 1200; i++) {
      at(0.1 + i * hh); off = Math.max(off, Math.abs(u.value! - xx));
      const k1x = vv, k1v = f(xx, vv), k2x = vv + hh / 2 * k1v, k2v = f(xx + hh / 2 * k1x, vv + hh / 2 * k1v);
      const k3x = vv + hh / 2 * k2v, k3v = f(xx + hh / 2 * k2x, vv + hh / 2 * k2v), k4x = vv + hh * k3v, k4v = f(xx + hh * k3x, vv + hh * k3v);
      xx += hh / 6 * (k1x + 2 * k2x + 2 * k3x + k4x); vv += hh / 6 * (k1v + 2 * k2v + 2 * k3v + k4v);
    }
    ok(off < 1e-6, `and from there the slower spring (off by ${off.toExponential(1)})`);
  }
  at(0);
  const st = num(0, 0.2); st.value = 1; at(50); st.setSpring();
  ok(!st.isInterpolating && st.value === 1, 'switching to spring long after a move: at rest');

  // rest fraction
  at(0);
  const r = num(0, 1).setSpring().setRestFraction(0.001);
  r.value = 10; at(0.999); const still = r.isInterpolating; at(1.001);
  ok(still && !r.isInterpolating && r.value === 10, 'rest fraction 0.001: arrived exactly after the duration');

  // duration 0
  at(0);
  const z = num(1, 0).setSpring(); z.value = 9;
  ok(z.value === 9 && !z.isInterpolating, 'spring with duration 0: there at once');

  // switching the mode on the way
  at(0);
  const m = num(0, 1).setEasing(Easing.linear);
  m.value = 10; at(0.4);
  m.setSpring();
  ok(near(m.value!, 4) && near(m.velocity, 10, 1e-6), 'eased → spring on the way: same value, same speed');
  // one step later: the speed it had (10/s) plus what the spring adds (½·a·t², a = ω²·6 − 2ω·10 ≈ 327)
  at(0.41); ok(near(m.value!, 4 + 0.1 + 0.5 * (9.233 * 9.233 * 6 - 2 * 9.233 * 10) * 1e-4, 2e-3), `and moves on from that speed (${m.value})`);
  m.setSpring(false);
  const here = m.value!; at(0.4100001);
  ok(near(m.value!, here, 1e-3) && m.isInterpolating && !m.isSpring, 'spring → eased on the way: goes on from where it is');
  at(3); ok(m.value === 10, 'and arrives');

  // clone, parent
  at(0);
  const c = num(2, 0.3).setSpring().setRestFraction(0.01).clone() as InterpolatedProperty<number>;
  c.value = 4; at(0.1);
  ok(c.isSpring && c.restFraction === 0.01 && c.value! > 2 && c.value! < 4, 'clone keeps spring mode, rest fraction and clock');
  at(0);
  const parent = num(5).setSpring();
  const child = new InterpolatedProperty<number>('c', null, null, 0.5, undefined, parent).setClock(clock);
  parent.value = 9; at(0.1);
  ok(child.value === parent.value && child.targetValue === 9, 'a child without a value of its own follows its parent on the way');
}

// ------------------------------------------------------------------ spring, things that lerp
{
  at(0);
  const d = 0.5;
  const p = new InterpolatedProperty<Vector3>('v', new Vector3(0, 0, 0), null, d).setClock(clock).setSpring();
  const nx = num(0, d).setSpring(), ny = num(0, d).setSpring(), nz = num(0, d).setSpring();
  let worst = 0;
  const targets: Record<number, [number, number, number]> = { 0: [10, -4, 2], 9: [-3, 8, 2], 14: [20, 20, -20], 40: [1, 2, 3] };
  for (let i = 0; i < 90; i++) {
    at(i * 0.01);
    const tg = targets[i];
    if (tg) { p.value = new Vector3(...tg); nx.value = tg[0]; ny.value = tg[1]; nz.value = tg[2]; }
    const v = p.value!;
    worst = Math.max(worst, Math.abs(v.x - nx.value!), Math.abs(v.y - ny.value!), Math.abs(v.z - nz.value!));
  }
  ok(worst < 1e-9, `a vector moves exactly like three numbers, also across new targets (off by ${worst.toExponential(1)})`);
  at(5); { const v = p.value!; ok(v.x === 1 && v.y === 2 && v.z === 3 && !p.isInterpolating, 'and rests exactly on the target'); }

  at(0);
  const c = new InterpolatedProperty<Color>('c', new Color(0, 0, 0, 1), null, d).setClock(clock).setSpring();
  const cr = num(0, d).setSpring();
  c.value = new Color(1, 0.5, 0.25, 1); cr.value = 1;
  at(0.07); c.value = new Color(0.2, 1, 1, 0.5); cr.value = 0.2;
  at(0.2);
  ok(near(c.value!.r, cr.value!, 1e-9), 'a colour moves like its numbers too');
  at(4); ok(near(c.value!.g, 1) && near(c.value!.a, 0.5), 'and arrives');

  at(0);
  const q = new InterpolatedProperty<Quaternion>('q', Quaternion.identity(), null, d).setClock(clock).setSpring();
  const a = Quaternion.fromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2), b = Quaternion.fromAxisAngle(new Vector3(1, 0, 0), -1);
  q.value = a; at(0.1);
  const before = q.value!; q.value = b; const after = q.value!;
  ok(before.equals(after, 1e-9), 'a rotation: a new target on the way does not jump');
  let unit = true;
  for (let t = 0.1; t < 0.8; t += 0.03) { at(t); if (!near(q.value!.length(), 1, 1e-6)) unit = false; }
  ok(unit, 'a rotation stays a rotation on the way (unit length)');
  at(3); ok(q.value!.equals(b, 1e-12) && !q.isInterpolating, 'and arrives');

  at(0);
  const s = new InterpolatedProperty<string>('s', 'a', null, d).setClock(clock).setSpring();
  s.value = 'b';
  ok(s.value === 'a', 'a value that cannot be mixed keeps the old one at first');
  at(0.3); ok(s.value === 'b', 'and switches on the way');
}

console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
process.exit(fail ? 1 : 0);
