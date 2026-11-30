/** Deterministic, offline sleeve art for demo mode — no network, no real artwork. */
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function demoArt(seed: string, round = false): string {
  const h = hash(seed);
  const hue = h % 360;
  const hue2 = (hue + 25 + (h % 50)) % 360;
  const variant = (h >> 8) % 3;
  const bg = `hsl(${hue} 28% 22%)`;
  const fg = `hsl(${hue2} 45% 55%)`;
  const accent = `hsl(${(hue + 180) % 360} 30% 78%)`;
  const shapes = [
    `<circle cx="150" cy="150" r="92" fill="${fg}"/><circle cx="150" cy="150" r="18" fill="${bg}"/>`,
    `<rect x="40" y="40" width="220" height="140" fill="${fg}"/><rect x="40" y="200" width="140" height="60" fill="${accent}"/>`,
    `<path d="M0 230 L150 70 L300 230 Z" fill="${fg}"/><circle cx="220" cy="80" r="26" fill="${accent}"/>`,
  ][variant];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">` +
    (round ? `<clipPath id="c"><circle cx="150" cy="150" r="150"/></clipPath><g clip-path="url(#c)">` : '<g>') +
    `<rect width="300" height="300" fill="${bg}"/>${shapes}</g></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
