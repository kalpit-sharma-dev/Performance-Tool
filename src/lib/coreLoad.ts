/** A core at or above this measured utilization counts as busy. The rest of the measured cores are idle. */
export const BUSY_CORE_PERCENT = 5;

export function measuredCoreLoads(loads: Array<number | null | undefined> | null | undefined): number[] {
  return (loads ?? []).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
}

export function coreBusyIdle(loads: Array<number | null | undefined> | null | undefined): { busy: number; idle: number; total: number } | null {
  const present = measuredCoreLoads(loads);
  if (present.length === 0) return null;
  const busy = present.filter((load) => load >= BUSY_CORE_PERCENT).length;
  return { busy, idle: present.length - busy, total: present.length };
}

export function coreFreePercent(used: number): number {
  return Number(Math.max(0, Math.min(100, 100 - used)).toFixed(1));
}
