// Pan and zoom a canvas inside a fixed viewport, like a design tool:
// - drag anywhere (after 4 px, so clicks still work) or scroll to pan;
//   an element marked data-pan-ignore handles its own drag,
// - pinch on a trackpad (the browser sends ctrl+wheel) or ctrl/⌘+scroll to
//   zoom at the pointer, two-finger pinch on a touch screen,
// - api.fit(), api.zoomBy(factor), api.reset() for buttons.
// The transform is set through the CSSOM (the CSP allows no style="").

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function panzoom(viewport, options = {}) {
  let { min = 0.1, max = 2.5, onchange = () => {}, onready = () => {} } = options;
  let content = viewport.firstElementChild;
  let view = { x: 0, y: 0, k: 1 };
  const pointers = new Map();
  let pinch = null;
  let drag = null;
  let moved = false;

  const apply = () => {
    if (!content) return;
    content.style.transformOrigin = '0 0';
    content.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    onchange({ ...view });
  };

  const zoomAt = (k, cx, cy) => {
    const next = clamp(k, min, max);
    view = { x: cx - (cx - view.x) * (next / view.k), y: cy - (cy - view.y) * (next / view.k), k: next };
    apply();
  };

  const local = (event) => {
    const box = viewport.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  const onwheel = (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const [cx, cy] = local(event);
      zoomAt(view.k * Math.exp(-event.deltaY * 0.01), cx, cy);
    } else {
      view = { ...view, x: view.x - event.deltaX, y: view.y - event.deltaY };
      apply();
    }
  };

  const ondown = (event) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    // An item that drags itself (an ERD table) keeps its pointer: Svelte
    // delegates its handlers to the app root, so the viewport hears the
    // pointerdown first and stopPropagation there would be too late.
    if (event.target && event.target.closest && event.target.closest('[data-pan-ignore]')) return;
    pointers.set(event.pointerId, local(event));
    moved = false;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { distance: Math.hypot(a[0] - b[0], a[1] - b[1]), k: view.k };
      drag = null;
    } else drag = { start: local(event), x: view.x, y: view.y };
  };

  const onmove = (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, local(event));
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
      moved = true;
      zoomAt(pinch.k * (distance / pinch.distance), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    } else if (drag) {
      const [x, y] = local(event);
      if (!moved && Math.hypot(x - drag.start[0], y - drag.start[1]) < 4) return;
      if (!moved) viewport.setPointerCapture?.(event.pointerId);
      moved = true;
      viewport.classList.add('is-panning');
      view = { ...view, x: drag.x + x - drag.start[0], y: drag.y + y - drag.start[1] };
      apply();
    }
  };

  const onup = (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) {
      drag = null;
      viewport.classList.remove('is-panning');
    }
  };

  // A drag must not end as a click on a table under the pointer.
  const onclick = (event) => {
    if (moved) {
      event.stopPropagation();
      event.preventDefault();
      moved = false;
    }
  };

  const onkey = (event) => {
    if (event.target !== viewport) return;
    const step = 60;
    const keys = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (keys[event.key]) {
      event.preventDefault();
      view = { ...view, x: view.x + keys[event.key][0], y: view.y + keys[event.key][1] };
      apply();
    } else if (event.key === '+' || event.key === '=') api.zoomBy(1.2);
    else if (event.key === '-') api.zoomBy(1 / 1.2);
    else if (event.key === '0') api.fit();
  };

  const api = {
    zoomBy(factor) {
      zoomAt(view.k * factor, viewport.clientWidth / 2, viewport.clientHeight / 2);
    },
    // Fit the content (its unscaled size) into the viewport, centred.
    fit(width = content ? content.offsetWidth : 0, height = content ? content.offsetHeight : 0, { pad = 24, most = 1 } = {}) {
      if (!width || !height) return;
      const k = clamp(Math.min((viewport.clientWidth - pad * 2) / width, (viewport.clientHeight - pad * 2) / height, most), min, max);
      view = { k, x: (viewport.clientWidth - width * k) / 2, y: Math.max(pad, (viewport.clientHeight - height * k) / 2) };
      apply();
    },
    reset() {
      view = { x: 0, y: 0, k: 1 };
      apply();
    },
    get view() {
      return { ...view };
    }
  };

  viewport.addEventListener('wheel', onwheel, { passive: false });
  viewport.addEventListener('pointerdown', ondown);
  viewport.addEventListener('pointermove', onmove);
  viewport.addEventListener('pointerup', onup);
  viewport.addEventListener('pointercancel', onup);
  viewport.addEventListener('click', onclick, true);
  viewport.addEventListener('keydown', onkey);
  apply();
  onready(api);

  return {
    update(next = {}) {
      ({ min = min, max = max, onchange = onchange } = next);
      content = viewport.firstElementChild;
    },
    destroy() {
      viewport.removeEventListener('wheel', onwheel);
      viewport.removeEventListener('pointerdown', ondown);
      viewport.removeEventListener('pointermove', onmove);
      viewport.removeEventListener('pointerup', onup);
      viewport.removeEventListener('pointercancel', onup);
      viewport.removeEventListener('click', onclick, true);
      viewport.removeEventListener('keydown', onkey);
    }
  };
}
