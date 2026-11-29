// Turns an Excalidraw scene into plain SVG shapes for Studio's viewer.
// Pure: no DOM, so tests run it in Node. Lines are drawn clean (not the
// hand-drawn "rough" style); colours, fills, dashes, arrows, rotation and
// text come from the file. Colours are SVG presentation attributes, which
// Studio's CSP allows (no style="").

const FONTS = {
  1: 'Virgil, "Segoe Print", "Comic Sans MS", cursive',
  5: 'Excalifont, Virgil, "Segoe Print", "Comic Sans MS", cursive',
  2: 'Helvetica, Arial, sans-serif',
  6: 'Nunito, Helvetica, Arial, sans-serif',
  7: '"Lilita One", Helvetica, sans-serif',
  3: '"Cascadia Code", Menlo, monospace',
  8: '"Comic Shanns", Menlo, monospace'
};

const color = (value, fallback) => (typeof value === 'string' && /^(#[0-9a-f]{3,8}|transparent|[a-z]{3,20}|rgba?\([\d\s.,%]+\))$/i.test(value) ? value : fallback);
const num = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);

function dash(element) {
  const width = num(element.strokeWidth, 1);
  if (element.strokeStyle === 'dashed') return `${8 + width * 2} ${6 + width}`;
  if (element.strokeStyle === 'dotted') return `${1.5} ${6 + width}`;
  return null;
}

function base(element) {
  const x = num(element.x);
  const y = num(element.y);
  const width = num(element.width);
  const height = num(element.height);
  const angle = num(element.angle);
  return {
    id: String(element.id || ''),
    stroke: color(element.strokeColor, '#1e1e1e'),
    fill: element.backgroundColor && element.backgroundColor !== 'transparent' ? color(element.backgroundColor, 'none') : 'none',
    fillOpacity: element.fillStyle && element.fillStyle !== 'solid' ? 0.45 : 1,
    strokeWidth: Math.max(0.5, num(element.strokeWidth, 1)),
    dash: dash(element),
    opacity: Math.min(1, Math.max(0, num(element.opacity, 100) / 100)),
    transform: angle ? `rotate(${(angle * 180) / Math.PI} ${x + width / 2} ${y + height / 2})` : null,
    box: { x, y, width, height }
  };
}

function arrowhead(points, at, kind, size) {
  if (!kind || points.length < 2) return null;
  const [tip, prev] = at === 'end' ? [points[points.length - 1], points[points.length - 2]] : [points[0], points[1]];
  const angle = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
  const spread = kind === 'bar' ? Math.PI / 2 : Math.PI / 7;
  const wing = (side) => [tip[0] - size * Math.cos(angle - side * spread), tip[1] - size * Math.sin(angle - side * spread)];
  const [a, b] = [wing(1), wing(-1)];
  const closed = /triangle|dot|circle|diamond/.test(String(kind));
  return { d: `M${a[0]} ${a[1]} L${tip[0]} ${tip[1]} L${b[0]} ${b[1]}${closed ? ' Z' : ''}`, closed };
}

// sceneToSvg(scene) -> { viewBox, width, height, background, shapes: [...] }
export function sceneToSvg(scene) {
  const shapes = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const element of (scene && scene.elements) || []) {
    const common = base(element);
    const { x, y, width, height } = common.box;
    const type = element.type;
    if (type === 'rectangle' || type === 'diamond' || type === 'ellipse' || type === 'image' || type === 'frame' || type === 'embeddable') {
      grow(x, y);
      grow(x + width, y + height);
    }
    if (type === 'rectangle' || type === 'frame' || type === 'embeddable') {
      const radius = element.roundness ? Math.min(32, Math.min(Math.abs(width), Math.abs(height)) * 0.25) : 0;
      shapes.push({ ...common, kind: 'rect', x, y, width: Math.abs(width), height: Math.abs(height), rx: radius });
    } else if (type === 'ellipse') {
      shapes.push({ ...common, kind: 'ellipse', cx: x + width / 2, cy: y + height / 2, rx: Math.abs(width / 2), ry: Math.abs(height / 2) });
    } else if (type === 'diamond') {
      shapes.push({ ...common, kind: 'path', d: `M${x + width / 2} ${y} L${x + width} ${y + height / 2} L${x + width / 2} ${y + height} L${x} ${y + height / 2} Z` });
    } else if (type === 'line' || type === 'arrow' || type === 'freedraw') {
      const points = (Array.isArray(element.points) ? element.points : []).filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])).slice(0, 4000).map(([px, py]) => [x + px, y + py]);
      if (points.length < 2) continue;
      for (const [px, py] of points) grow(px, py);
      const d = points.map(([px, py], index) => `${index ? 'L' : 'M'}${px} ${py}`).join(' ');
      const closed = type === 'line' && common.fill !== 'none' && points.length > 2;
      shapes.push({ ...common, kind: 'path', d: closed ? `${d} Z` : d, fill: closed ? common.fill : 'none', round: type === 'freedraw' });
      if (type === 'arrow') {
        const size = 10 + common.strokeWidth * 3;
        for (const [at, kind] of [['end', element.endArrowhead], ['start', element.startArrowhead]]) {
          const head = arrowhead(points, at, kind, size);
          if (head) shapes.push({ ...common, kind: 'path', d: head.d, fill: head.closed ? common.stroke : 'none', dash: null, transform: common.transform });
        }
      }
    } else if (type === 'text') {
      const fontSize = num(element.fontSize, 20);
      const lineHeight = num(element.lineHeight, 1.25) * fontSize;
      const lines = String(element.text || '').split('\n').slice(0, 400);
      const align = element.textAlign === 'center' ? 'middle' : element.textAlign === 'right' ? 'end' : 'start';
      const anchorX = align === 'middle' ? x + width / 2 : align === 'end' ? x + width : x;
      grow(x, y);
      grow(x + width, y + Math.max(height, lines.length * lineHeight));
      shapes.push({ ...common, kind: 'text', x: anchorX, y, lines: lines.map((text, index) => ({ text, y: y + index * lineHeight + lineHeight * 0.8 })), fontSize, font: FONTS[element.fontFamily] || FONTS[2], anchor: align });
    } else if (type === 'image' && element.fileId && scene.files && scene.files[element.fileId]) {
      shapes.push({ ...common, kind: 'image', x, y, width: Math.abs(width), height: Math.abs(height), href: scene.files[element.fileId] });
    }
  }
  if (!shapes.length) return { viewBox: '0 0 100 100', width: 100, height: 100, background: '#ffffff', shapes: [] };
  const pad = 40;
  const width = maxX - minX + pad * 2;
  const height = maxY - minY + pad * 2;
  return { viewBox: `${minX - pad} ${minY - pad} ${width} ${height}`, width, height, background: color(scene.background, '#ffffff'), shapes };
}
