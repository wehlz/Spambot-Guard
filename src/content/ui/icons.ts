/**
 * The few icons we draw, as inline SVG built node by node (no innerHTML):
 * same look on every OS, unlike emoji. 16-unit grid, stroked in currentColor.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

const PATHS = {
  shield: ['M8 1.5 2.5 3.5v4c0 3.3 2.3 5.9 5.5 7 3.2-1.1 5.5-3.7 5.5-7v-4z'],
  check: ['M3.5 8.5l3 3 6-7'],
  info: ['M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'M8 7.5v4', 'M8 5h.01'],
  next: ['M8 3v10', 'M4 9l4 4 4-4'],
  close: ['M4 4l8 8', 'M12 4l-8 8'],
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 12): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false',
  })) svg.setAttribute(k, String(v));
  for (const d of PATHS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
