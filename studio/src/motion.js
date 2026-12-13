// Studio motion (studio/DESIGN.md §6). One place for every duration and ease;
// d() turns all of it off under prefers-reduced-motion.
import * as GSAP from 'gsap/dist/gsap.js';

// The UMD build loads in Node 18 (tests) and in the bundle alike.
const gsap = GSAP.gsap || (GSAP.default && GSAP.default.gsap) || GSAP.default;

const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
const finePointer = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : { matches: false };

// A tab loaded in the background gets ~1 frame per second; animating there
// would leave the page blank until it is shown, so it renders final states.
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const still = () => reduced.matches || hidden();
export const isReduced = () => reduced.matches;
export const d = (seconds) => (still() ? 0 : seconds);

// The full page entrance plays once, on the first page of a visit. Route
// changes (tens a day, often from the keyboard) get only the 320ms view slide:
// the title, tiles, cards, rows and counters render in their final state.
let firstEntrance = true;
const settled = () => !firstEntrance;

const all = (root, selector) => (root ? [...root.querySelectorAll(selector)] : []);

// Only what the eye can see on arrival is worth animating. A list of 120 Runs
// used to start 120 tweens (and finish six seconds later); rows below the fold
// now render in their final state and cost nothing.
export function inView(targets, margin = 80) {
  if (typeof innerHeight !== 'number') return targets;
  return targets.filter((el) => {
    const box = el.getBoundingClientRect();
    return box.bottom > -margin && box.top < innerHeight + margin && box.width > 0;
  });
}

// A stagger that never runs longer than `max` seconds in total, whatever
// the count, so a long list still lands in one beat.
const spread = (count, each, max) => d(count > 1 ? Math.min(each, max / (count - 1)) : 0);

// Entrances and route changes run on the Web Animations API: transform and
// opacity there can run on the compositor, so they keep their frames while
// the main thread renders the new page and fetches its data. GSAP (a rAF
// loop on the main thread) stays for what WAAPI cannot do: the split title,
// counters, the stretchy pill, the magnetic button.
export const EASE = {
  out: 'cubic-bezier(.16,1,.3,1)', // expo.out
  soft: 'cubic-bezier(.33,1,.68,1)', // power3.out
  back: 'cubic-bezier(.34,1.45,.64,1)', // back.out
  in: 'cubic-bezier(.55,0,1,.45)' // power2.in; kept for reference, exits use out curves
};
function arrive(targets, from, { duration, delay = 0, each = 0, max = 0.4, easing = EASE.out }) {
  if (!targets.length || still() || typeof Element === 'undefined' || !Element.prototype.animate) return;
  const step = spread(targets.length, each, max);
  targets.forEach((el, index) => {
    el.animate([from(index), { opacity: 1, transform: 'none' }], { duration: d(duration) * 1000, delay: (d(delay) + index * step) * 1000, easing, fill: 'backwards' });
  });
}

function letters(el) {
  const text = el.dataset.text ?? el.textContent ?? '';
  if (el.dataset.split === text) return all(el, '.ch');
  el.setAttribute('aria-label', text);
  el.textContent = '';
  text.trim().split(' ').forEach((word, index) => {
    if (index) el.append(' ');
    const box = document.createElement('span');
    box.className = 'word';
    box.setAttribute('aria-hidden', 'true');
    for (const char of word) {
      const span = document.createElement('span');
      span.className = 'ch';
      span.textContent = char;
      box.append(span);
    }
    el.append(box);
  });
  el.dataset.split = text;
  return all(el, '.ch');
}

// Title letters rise from below their word box; the highlighter draws after.
export function title(el, mark) {
  if (!el) return;
  if (settled()) {
    if (!el.textContent) el.textContent = el.dataset.text ?? '';
    return;
  }
  gsap.fromTo(letters(el), { yPercent: 115, rotation: 6 }, { yPercent: 0, rotation: 0, duration: d(0.85), ease: 'power4.out', stagger: d(0.022), clearProps: 'transform' });
  if (mark) gsap.fromTo(mark, { scaleX: 0 }, { scaleX: 1, duration: d(0.7), delay: d(0.32), ease: 'power3.inOut' });
}

// KPI tiles tilt and drop in, alternating ±2.5°.
export function tiles(targets, { delay = 0.06 } = {}) {
  arrive(targets, (i) => ({ opacity: 0, transform: `translateY(32px) rotate(${i % 2 ? 2.5 : -2.5}deg) scale(.95)` }), { duration: 0.75, delay, each: 0.06, max: 0.25, easing: EASE.back });
}

export function cards(targets, { delay = 0.1, stagger = 0.05 } = {}) {
  arrive(targets, () => ({ opacity: 0, transform: 'translateY(20px) scale(.985)' }), { duration: 0.6, delay, each: stagger, max: 0.3 });
}

export function rows(targets, { delay = 0.18, y = 10, x = 0, stagger = 0.03 } = {}) {
  arrive(targets, () => ({ opacity: 0, transform: `translate(${x}px, ${y}px)` }), { duration: 0.45, delay, each: stagger, max: 0.35, easing: EASE.soft });
}

// Meters grow from the left to their --f value.
export function grow(targets, { delay = 0.4, stagger = 0.04 } = {}) {
  targets.forEach((el, index) => {
    const to = parseFloat(getComputedStyle(el).getPropertyValue('--f')) || 0;
    gsap.fromTo(el, { scaleX: 0 }, { scaleX: to, duration: d(0.95), delay: d(delay + index * stagger), ease: 'expo.out', clearProps: 'transform' });
  });
}

export function pop(targets, { delay = 0.6, stagger = 0.03, from = 0.6 } = {}) {
  if (!targets.length || still()) return;
  gsap.fromTo(targets, { scale: from, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.6, ease: 'back.out(3)', delay, stagger, overwrite: 'auto', clearProps: 'transform,opacity' });
}

export function draw(paths, { delay = 0.2, duration = 1.1 } = {}) {
  for (const path of paths) {
    const length = path.getTotalLength ? path.getTotalLength() : 0;
    if (!length) continue;
    gsap.fromTo(path, { strokeDasharray: length, strokeDashoffset: length }, { strokeDashoffset: 0, duration: d(duration), delay: d(delay), ease: 'power2.inOut', clearProps: 'strokeDasharray,strokeDashoffset' });
  }
}

// Bars in the loop timeline grow from their left edge, row by row.
export function bars(targets) {
  targets.forEach((el) => {
    const row = Number(el.dataset.row) || 0;
    gsap.fromTo(el, { scaleX: 0, opacity: 0 }, { scaleX: 1, opacity: 1, duration: d(0.75), ease: 'expo.out', delay: d(0.15 + row * 0.06), clearProps: 'transform,opacity' });
  });
}

export function drop(el, { delay = 0.6 } = {}) {
  if (!el) return;
  gsap.fromTo(el, { opacity: 0, y: -14 }, { opacity: 1, y: 0, duration: d(0.55), ease: 'back.out(2)', delay: d(delay), clearProps: 'transform,opacity' });
}

// A changed value flashes brand and does a tiny bounce.
export function flash(el) {
  if (!el) return;
  el.classList.remove('is-flash');
  void el.offsetWidth;
  el.classList.add('is-flash');
  if (!still()) gsap.fromTo(el, { y: -4, scale: 1.08 }, { y: 0, scale: 1, duration: 0.55, ease: 'back.out(2.4)', overwrite: 'auto', clearProps: 'transform' });
}

const counters = new WeakMap();
// Count from the previous value to the new one; tabular numerals keep the width.
export function count(el, to, format, { duration = 1.2, delay = 0 } = {}) {
  if (!el) return;
  let state = counters.get(el);
  if (!state) counters.set(el, (state = { v: 0 }));
  gsap.killTweensOf(state);
  if (still() || state.v === to || (settled() && !state.seen)) {
    state.seen = true;
    state.v = to;
    el.textContent = format(to);
    return;
  }
  state.seen = true;
  gsap.to(state, { v: to, duration, delay, ease: 'power3.out', onUpdate: () => { el.textContent = format(state.v); }, onComplete: () => { el.textContent = format(to); } });
}

// The active pill is one shape clipped to the active item. Moving it, the
// leading edge goes first and the trailing edge follows, so it stretches.
const pills = new WeakMap();
export function pill(pillEl, target, { radius = 99, animate = true } = {}) {
  if (!pillEl) return;
  if (!target || !target.offsetWidth) {
    gsap.set(pillEl, { opacity: 0 });
    return;
  }
  const box = pillEl.parentElement;
  const next = { l: target.offsetLeft, r: box.offsetWidth - (target.offsetLeft + target.offsetWidth), t: target.offsetTop, b: box.offsetHeight - (target.offsetTop + target.offsetHeight) };
  const clip = (e) => `inset(${e.t}px ${e.r}px ${e.b}px ${e.l}px round ${radius}px)`;
  const state = pills.get(pillEl);
  if (!state || !animate || reduced.matches) {
    if (state) gsap.killTweensOf(state);
    pills.set(pillEl, { ...next });
    gsap.set(pillEl, { clipPath: clip(next), opacity: 1 });
    return;
  }
  gsap.killTweensOf(state);
  const right = next.l > state.l;
  const [lead, trail] = right ? ['r', 'l'] : ['l', 'r'];
  // Three edges ease differently, but the clip is written once per frame: by
  // the trailing tween, which is created last (GSAP updates tweens in order)
  // and runs longest.
  pillEl.style.opacity = '1';
  gsap.to(state, { [lead]: next[lead], duration: 0.2, ease: 'power3.out' });
  gsap.to(state, { t: next.t, b: next.b, duration: 0.25, ease: 'power3.inOut' });
  gsap.to(state, { [trail]: next[trail], duration: 0.3, ease: 'power3.inOut', onUpdate: () => { pillEl.style.clipPath = clip(state); }, onComplete: () => { pillEl.style.clipPath = clip(next); } });
}

// Fine pointers only: the primary button leans toward the cursor.
export function magnetic(el) {
  if (!el || !finePointer.matches) return () => {};
  const x = gsap.quickTo(el, 'x', { duration: 0.5, ease: 'power3.out' });
  const y = gsap.quickTo(el, 'y', { duration: 0.5, ease: 'power3.out' });
  const move = (event) => {
    if (reduced.matches) return;
    const box = el.getBoundingClientRect();
    x((event.clientX - box.left - box.width / 2) * 0.2);
    y((event.clientY - box.top - box.height / 2) * 0.28);
  };
  const leave = () => { x(0); y(0); };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerleave', leave);
  return () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerleave', leave);
  };
}

export function overlayIn(scrim, panel, { from = 'right', origin = null } = {}) {
  if (scrim) gsap.fromTo(scrim, { opacity: 0 }, { opacity: 1, duration: d(0.3) });
  if (!panel) return;
  const phone = matchMedia('(max-width: 760px)').matches;
  if (from === 'right' && !phone) {
    gsap.fromTo(panel, { xPercent: 104 }, { xPercent: 0, duration: d(0.6), ease: 'expo.out', clearProps: 'transform' });
    rows(all(panel, '[data-stagger] > *'), { delay: 0.12, y: 14, stagger: 0.03 });
  } else if (from === 'center' && !phone) {
    // Modals are not anchored to a trigger: they grow from their own centre, without overshoot.
    gsap.fromTo(panel, { scale: 0.95, opacity: 0, transformOrigin: '50% 50%' }, { scale: 1, opacity: 1, duration: d(0.28), ease: 'expo.out', clearProps: 'transform,opacity' });
  } else if (from === 'anchor') {
    gsap.fromTo(panel, { scale: 0.92, opacity: 0, y: -6, transformOrigin: origin || '50% 0%' }, { scale: 1, opacity: 1, y: 0, duration: d(0.4), ease: 'back.out(2)', clearProps: 'transform,opacity' });
  } else {
    gsap.fromTo(panel, { yPercent: 100 }, { yPercent: 0, duration: d(0.55), ease: 'expo.out', clearProps: 'transform' });
  }
}

export function overlayOut(scrim, panel, { from = 'right' } = {}) {
  const phone = matchMedia('(max-width: 760px)').matches;
  const fade = scrim ? gsap.to(scrim, { opacity: 0, duration: d(0.22) }) : null;
  if (!panel) return Promise.resolve(fade);
  let tween;
  // Exits ease out too: an ease-in exit sits still for its first frames, right when the user is watching.
  if (from === 'right' && !phone) tween = gsap.to(panel, { xPercent: 104, duration: d(0.28), ease: 'power3.out' });
  else if (from === 'center' && !phone) tween = gsap.to(panel, { scale: 0.96, opacity: 0, duration: d(0.18), ease: 'power2.out' });
  else if (from === 'anchor') tween = gsap.to(panel, { scale: 0.96, opacity: 0, duration: d(0.15), ease: 'power2.out' });
  else tween = gsap.to(panel, { yPercent: 100, duration: d(0.28), ease: 'power3.out' });
  return tween.then();
}

export function toastIn(el) {
  if (el) gsap.fromTo(el, { y: 30, opacity: 0, scale: 0.94 }, { y: 0, opacity: 1, scale: 1, duration: d(0.5), ease: 'back.out(1.8)', clearProps: 'transform,opacity' });
}

export function toastOut(el) {
  return el ? gsap.to(el, { y: 16, opacity: 0, duration: d(0.2), ease: 'power2.out' }).then() : Promise.resolve();
}

export function tipIn(el) {
  if (el) gsap.fromTo(el, { opacity: 0, y: -4 }, { opacity: 1, y: 0, duration: d(0.25), ease: 'power3.out' });
}

// Route change: the old view fades and slips toward where we came from, the
// new one slides in from the side we are travelling to. One element, two
// cheap WAAPI animations: no per-card work and no layout reads on the way out.
export function leave(view, direction) {
  if (!view || still() || !view.animate) return Promise.resolve();
  // One end keyframe: it fades from wherever the view is now, so leaving in
  // the middle of an entrance does not flash back to full opacity first.
  const out = view.animate([{ opacity: 0, transform: `translateX(${-direction * 10}px)` }], { duration: 110, easing: EASE.soft, fill: 'forwards' });
  return out.finished.then(() => out, () => out);
}

export function enter(view, direction, leaving) {
  if (leaving) leaving.cancel();
  if (view && view.getAnimations) for (const running of view.getAnimations()) running.cancel();
  if (!view || still() || !view.animate) return;
  view.animate([{ opacity: 0, transform: `translateX(${direction * 14}px)` }, { opacity: 1, transform: 'none' }], { duration: 320, easing: EASE.out });
}

// The standard page choreography (DESIGN.md §6.2).
export function page(root) {
  if (!root) return;
  if (settled()) return;
  firstEntrance = false;
  const ctx = gsap.context(() => {
    tiles(inView(all(root, '.kpi')));
    cards(inView(all(root, '.card')));
    grow(inView(all(root, '.meter i, .strip i')));
    rows(inView(all(root, '.prow, .frow, .nrow, .lrow')));
    pop(inView(all(root, '.sdots i.is-now, .sdots i.is-wait')));
    draw(inView(all(root, '.spark path:not(.spark__area)')));
    bars(inView(all(root, '.loop__bar')));
    drop(root.querySelector('.loop__now'));
  }, root);
  return () => ctx.revert();
}

// Theme switch: the new theme is revealed by a circle growing from the toggle.
export function switchTheme(apply, origin) {
  const start = document.startViewTransition;
  if (!start || reduced.matches) {
    apply();
    return;
  }
  const box = origin ? origin.getBoundingClientRect() : null;
  const x = box ? box.left + box.width / 2 : innerWidth - 40;
  const y = box ? box.top + box.height / 2 : 40;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  start.call(document, apply).ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 450, easing: 'cubic-bezier(.65,0,.35,1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(() => {});
}
