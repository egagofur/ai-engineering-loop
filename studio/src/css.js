// Set inline styles and custom properties through the CSSOM. Studio's CSP
// (style-src 'self') blocks style="" attributes, but not element.style.
export function css(node, styles) {
  let current = {};
  const apply = (next = {}) => {
    for (const key of Object.keys(current)) if (!(key in next)) node.style.removeProperty(key);
    for (const [key, value] of Object.entries(next)) {
      if (value == null) node.style.removeProperty(key);
      else node.style.setProperty(key, String(value));
    }
    current = { ...next };
  };
  apply(styles);
  return { update: apply };
}
