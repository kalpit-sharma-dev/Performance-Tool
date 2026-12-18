export interface UiTap {
  label: string;
  x: number;
  y: number;
  packageName: string;
}

const BLOCKED =
  /\b(pay|payment|transfer|submit|confirm|delete|remove|logout|log out|sign out|send money|otp|pin|password|cvv|approve|authori[sz]e|beneficiary|upi|withdraw)\b/i;

/** Money-moving and credential controls are left alone. Navigation taps are allowed. */
export function isBlockedTap(label: string): boolean {
  return BLOCKED.test(label);
}

function attr(node: string, name: string): string {
  const match = node.match(new RegExp(`${name}="([^"]*)"`));
  return match?.[1] ?? '';
}

function center(bounds: string): { x: number; y: number } | null {
  const match = bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) return null;
  const left = Number(match[1]);
  const top = Number(match[2]);
  const right = Number(match[3]);
  const bottom = Number(match[4]);
  if (right - left < 8 || bottom - top < 8) return null;
  return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) };
}

/**
 * Clickable nodes from `uiautomator dump`. Only the profiled package is returned.
 * A node with no text uses its resource id, then its class.
 */
export function parseUiAutomator(xml: string, packageName: string): UiTap[] {
  const taps: UiTap[] = [];
  const seen = new Set<string>();
  for (const match of xml.matchAll(/<node\b[^>]*>/g)) {
    const node = match[0];
    if (attr(node, 'clickable') !== 'true') continue;
    if (attr(node, 'enabled') === 'false') continue;
    const pkg = attr(node, 'package');
    if (pkg && pkg !== packageName) continue;
    const point = center(attr(node, 'bounds'));
    if (!point) continue;
    const label = (attr(node, 'text') || attr(node, 'content-desc') || attr(node, 'resource-id') || attr(node, 'class')).trim();
    if (!label || isBlockedTap(label)) continue;
    const key = `${label}:${point.x}:${point.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    taps.push({ label: label.slice(0, 80), x: point.x, y: point.y, packageName: pkg || packageName });
  }
  return taps;
}

export function nextUiTap(taps: UiTap[], already: Set<string>): UiTap | null {
  return taps.find((tap) => !already.has(`${tap.label}:${tap.x}:${tap.y}`)) ?? null;
}

/** Controls the in-app tour must not press, because they stop, erase, or replace the capture. */
export function isSafeTourControl(label: string): boolean {
  const text = label.replace(/\s+/g, ' ').trim();
  if (!text) return false;
  return !/delete|clear|stop|save session|pause|sign out|log out|retention|purge|replay|start device|start live|resume live|load session|open live|push sample|save thresholds|^manual$|^auto$|^confirm$|^active$/i.test(text);
}
