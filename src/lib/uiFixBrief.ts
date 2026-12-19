import { formatOffsetTime } from './analytics';
import { describeJankSample } from './collectors/androidEvents';
import type { LogEntry, MetricPoint, SessionData, ThreadStackSample, VisibleView } from './types';

export interface UiFixItem {
  id: string;
  screen: string;
  offsetMs: number;
  timeLabel: string;
  severity: 'critical' | 'warning';
  what: string;
  where: string;
  evidence: string[];
  how: string[];
  missing: string[];
}

const APP_FRAME = /^(android\.|androidx\.|java\.|javax\.|kotlin\.|kotlinx\.|dalvik|libart|libc\.|0x|[0-9a-f]{6,}$)/i;

function logsNear(logs: LogEntry[], offsetMs: number, windowMs: number): LogEntry[] {
  return logs
    .filter((log) => {
      if (Math.abs(log.offsetMs - offsetMs) > windowMs) return false;
      if (log.module === 'Collector' || log.module === 'Replay') return false;
      if (log.level === 'WARN' || log.level === 'ERROR' || log.level === 'FATAL') return true;
      return /Skipped\s+\d+\s+frames|Davey!|Choreographer|OpenGLRenderer|HWUI|StrictMode/i.test(log.message);
    })
    .slice(0, 8);
}

function viewLabel(view: VisibleView): string {
  const name = view.resourceId || view.text || view.className;
  const flags = [view.scrollable ? 'scrollable' : '', view.clickable ? 'clickable' : ''].filter(Boolean);
  return flags.length ? `${name} (${view.className}, ${flags.join(', ')})` : `${name} (${view.className})`;
}

function viewsFor(point: MetricPoint, session: SessionData): VisibleView[] {
  if (point.visibleViews?.length) return point.visibleViews;
  const nearby = session.metrics.find(
    (other) => other.activeScreen === point.activeScreen && (other.visibleViews?.length ?? 0) > 0 && Math.abs(other.offsetMs - point.offsetMs) <= 4000
  );
  return nearby?.visibleViews ?? [];
}

function stacksFor(point: MetricPoint, session: SessionData): ThreadStackSample[] {
  if (point.threadStacks?.length) return point.threadStacks;
  const nearby = session.metrics.find(
    (other) => (other.threadStacks?.length ?? 0) > 0 && Math.abs(other.offsetMs - point.offsetMs) <= 4000
  );
  return nearby?.threadStacks ?? [];
}

function stackLine(stacks: ThreadStackSample[]): string | null {
  const main = stacks.find((stack) => /main|ui thread/i.test(stack.name)) ?? stacks[0];
  if (!main || main.frames.length === 0) return null;
  const appFrames = main.frames.filter((frame) => frame && !APP_FRAME.test(frame)).slice(0, 4);
  const frames = (appFrames.length ? appFrames : main.frames.slice(0, 3)).join(' ← ');
  return `${main.name}: ${frames}`;
}

function whereText(point: MetricPoint, session: SessionData): { where: string; missing: string[] } {
  const missing: string[] = [];
  const parts = [`Screen ${point.activeScreen || 'Unknown'}`];
  const views = viewsFor(point, session);
  if (views.length) {
    const named = views.filter((view) => view.resourceId || view.scrollable || /RecyclerView|ListView|ScrollView|ImageView|WebView/.test(view.className));
    const shown = (named.length ? named : views).slice(0, 8).map(viewLabel);
    parts.push(`Views ${shown.join('; ')}`);
  } else {
    missing.push('No view dump was saved for this sample, so the view id is unknown.');
  }
  const stacks = stacksFor(point, session);
  const stack = stackLine(stacks);
  if (stack) parts.push(`Stack ${stack}`);
  else missing.push('No thread stack was saved next to this sample, so the method is unknown.');
  const threads = point.hotThreads ?? [];
  if (threads.length) parts.push(`Threads ${threads.slice(0, 4).map((thread) => `${thread.name} ${thread.cpuPercent.toFixed(1)}%`).join(', ')}`);
  return { where: parts.join('. '), missing };
}

function stageHow(stage: string, views: VisibleView[]): string[] {
  const lists = views.filter((view) => view.scrollable || /RecyclerView|ListView|ScrollView/.test(view.className));
  const images = views.filter((view) => /ImageView|ImageButton/.test(view.className));
  if (stage === 'layout') {
    return [
      'Layout and measure took the longest part of the frame. Move work out of onMeasure and onLayout, and stop calling requestLayout during the frame.',
      lists.length
        ? `The dump shows ${lists.map(viewLabel).join(', ')}. Keep those rows recycled and avoid measuring the whole list on each bind.`
        : views.length
          ? `The views saved on this sample are ${views.slice(0, 6).map(viewLabel).join(', ')}. Flatten that layout and avoid measuring it again during the frame.`
          : 'No view dump was saved, so start with the layout this screen inflates and any list it binds during the frame.',
    ];
  }
  if (stage === 'draw') {
    return [
      'Recording draw commands took the longest part of the frame. Check onDraw and custom drawables on this screen, and shrink the display list.',
      images.length ? `Image views on screen: ${images.map(viewLabel).join(', ')}. Decode those bitmaps at the view size.` : 'Large bitmaps and extra layers on this screen are the usual draw cost.',
    ];
  }
  if (stage === 'gpu') {
    return ['The GPU or buffer swap took the longest part of the frame, after the UI thread finished. Reduce overdraw and full-screen images on this screen.'];
  }
  if (stage === 'input') {
    return ['Input handling took the longest part of the frame. Keep touch listeners on this screen short, and do not parse or load data inside them.'];
  }
  if (stage === 'animation') {
    return ['Animation work took the longest part of the frame. Check animators and transitions that run while this screen is showing.'];
  }
  return ['The frame missed its deadline. The profile row did not split the time, so use the counters, logs, and views on this row.'];
}

function counterHow(point: MetricPoint): string[] {
  const how: string[] = [];
  if ((point.slowBitmapUploads ?? 0) > 0) how.push('gfxinfo counted slow bitmap uploads. Decode images off the main thread and upload them at the displayed size.');
  if ((point.slowUiThread ?? 0) > 0) how.push('gfxinfo counted a slow UI thread. Move parsing, disk, and network waits off the main thread for this screen.');
  if ((point.highInputLatency ?? 0) > 0) how.push('gfxinfo counted high input latency. The touch waited before this frame handled it.');
  if ((point.slowDrawCommands ?? 0) > 0) how.push('gfxinfo counted slow draw commands. The display list sent to the GPU ran long.');
  if ((point.missedVsync ?? 0) > 0) how.push('gfxinfo counted a missed vsync. The UI thread was still busy when the next frame was due.');
  if (point.gcPauseMs != null && point.gcPauseMs >= 8) how.push(`GC paused for ${point.gcPauseMs.toFixed(1)} ms. Cut allocations while this screen is drawing.`);
  return how;
}

function pushItem(items: UiFixItem[], item: UiFixItem): void {
  if (items.length >= 48) return;
  items.push(item);
}

export function buildUiFixBrief(session: SessionData): UiFixItem[] {
  const items: UiFixItem[] = [];
  const windowMs = Math.max(session.samplingIntervalMs || 1000, 1000);

  for (const point of session.metrics) {
    const frames = point.jankFrames ?? [];
    const jankCount = point.renderJanks ?? frames.length;
    if (jankCount <= 0 && frames.length === 0) continue;
    const worst = [...frames].sort((left, right) => right.overByMs - left.overByMs)[0];
    const located = whereText(point, session);
    const logs = logsNear(session.logs, point.offsetMs, windowMs);
    const evidence = [
      `${jankCount} janky frame${jankCount === 1 ? '' : 's'}${point.fps == null ? '' : ` at ${point.fps.toFixed(1)} FPS`}.`,
      worst
        ? `Worst frame ${worst.durationMs.toFixed(1)} ms, ${worst.overByMs.toFixed(1)} ms over the ${worst.deadlineMs.toFixed(1)} ms deadline. Longest stage: ${worst.stage}.`
        : 'The sample counted jank. The saved rows did not include each frame.',
      worst ? worst.cause : null,
      ...describeJankSample(point),
      point.viewCount == null ? null : `${point.viewCount} views were alive in meminfo.`,
      point.layoutMeasureMs == null ? null : `Layout average ${point.layoutMeasureMs.toFixed(1)} ms, draw average ${point.drawTimeMs == null ? 'uncollected' : `${point.drawTimeMs.toFixed(1)} ms`}.`,
      point.appCpuPercent == null ? null : `App CPU ${point.appCpuPercent.toFixed(1)}%.`,
      ...logs.map((log) => `${log.level} ${log.module}: ${log.message}`),
    ].filter((line): line is string => Boolean(line));
    const how = [
      ...(worst ? stageHow(worst.stage, viewsFor(point, session)) : ['Open a new capture so each slow frame stores its stage times.']),
      ...counterHow(point),
    ];
    pushItem(items, {
      id: `jank-${point.offsetMs}`,
      screen: point.activeScreen || 'Unknown',
      offsetMs: point.offsetMs,
      timeLabel: formatOffsetTime(point.offsetMs),
      severity: jankCount >= 8 || (point.fps != null && point.fps < 30) ? 'critical' : 'warning',
      what: worst
        ? `${jankCount} frames missed the deadline. The longest stage was ${worst.stage}.`
        : `${jankCount} frames missed the deadline.`,
      where: located.where,
      evidence,
      how,
      missing: located.missing,
    });
  }

  for (const point of session.metrics) {
    if (point.screenLoadMs == null || point.screenLoadMs < 1500) continue;
    const located = whereText(point, session);
    pushItem(items, {
      id: `load-${point.offsetMs}`,
      screen: point.activeScreen || 'Unknown',
      offsetMs: point.offsetMs,
      timeLabel: formatOffsetTime(point.offsetMs),
      severity: point.screenLoadMs >= 3000 ? 'critical' : 'warning',
      what: `This screen took ${point.screenLoadMs} ms to show.`,
      where: located.where,
      evidence: [
        `ActivityManager Displayed time ${point.screenLoadMs} ms.`,
        point.viewCount == null ? 'View count was not in meminfo.' : `${point.viewCount} views after the screen was up.`,
        point.appCpuPercent == null ? 'App CPU was not collected.' : `App CPU ${point.appCpuPercent.toFixed(1)}% on that sample.`,
      ],
      how: [
        'The display time covers inflation, first layout, and the work done before the first frame. Defer network and disk until after this screen is shown.',
        (point.viewCount ?? 0) > 80 ? 'The view count is high for a first frame. Inflate only the views that are on screen.' : 'Check onCreate and the first layout of this activity or fragment.',
      ],
      missing: located.missing,
    });
  }

  for (const api of session.apis) {
    if (api.durationMs < 1000 && (api.status == null || api.status < 400)) continue;
    pushItem(items, {
      id: `api-${api.id}`,
      screen: api.screen || 'Unknown',
      offsetMs: api.offsetMs,
      timeLabel: formatOffsetTime(api.offsetMs),
      severity: api.durationMs >= 3000 || (api.status != null && api.status >= 500) ? 'critical' : 'warning',
      what: `${api.method} ${api.endpoint} took ${api.durationMs} ms${api.status == null ? '' : ` and returned HTTP ${api.status}`}.`,
      where: `Screen ${api.screen || 'Unknown'}. Call ${api.method} ${api.endpoint}.`,
      evidence: [
        `Logged duration ${api.durationMs} ms.`,
        api.failureReason ? `Failure: ${api.failureReason}` : 'The log line did not include a failure reason.',
        api.networkType ? `Network ${api.networkType}.` : 'Network type was not stored on the call.',
      ],
      how: [
        'Do not block this screen on the call. Show the previous content or a placeholder, and apply the result when it arrives.',
        api.durationMs >= 1000 ? 'The call itself is slow. Check the endpoint and whether this screen starts it more than once.' : 'The call failed. This screen should handle that status without retrying on the main thread.',
      ],
      missing: [],
    });
  }

  for (const crash of session.crashes) {
    const stackLines = crash.stackTrace.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 6);
    pushItem(items, {
      id: `crash-${crash.id}`,
      screen: crash.lastScreen && crash.lastScreen !== 'Unknown' ? crash.lastScreen : 'N/A',
      offsetMs: crash.offsetMs,
      timeLabel: formatOffsetTime(crash.offsetMs),
      severity: 'critical',
      what: `${crash.type}: ${crash.title}`,
      where: `Screen ${crash.lastScreen && crash.lastScreen !== 'Unknown' ? crash.lastScreen : 'N/A'}. Thread ${crash.threadName && crash.threadName !== 'unknown' ? crash.threadName : 'N/A'}.`,
      evidence: stackLines.length ? stackLines : ['The crash record did not include a stack.'],
      how: [crash.lastScreen && crash.lastScreen !== 'Unknown' ? 'Fix the crashing frame on this screen before tuning jank. The stack above is the one the device printed.' : 'Fix the crashing frame before tuning jank. The stack above is the one the device printed.'],
      missing: stackLines.length ? [] : ['No stack was stored with this crash.'],
    });
  }

  for (const step of session.autoTour ?? []) {
    if (step.ok && step.durationMs < 1500) continue;
    pushItem(items, {
      id: `tour-${step.screen}-${step.action}-${step.durationMs}`,
      screen: step.screen || 'Unknown',
      offsetMs: 0,
      timeLabel: 'tour',
      severity: step.ok ? 'warning' : 'critical',
      what: step.ok ? `Auto tour action "${step.action}" took ${step.durationMs} ms.` : `Auto tour could not finish "${step.action}".`,
      where: `Screen ${step.screen || 'Unknown'}. Action ${step.action}.`,
      evidence: [step.detail || 'The tour stored no extra detail.'],
      how: [step.ok ? 'This control or screen change was slow during the automatic tour. Profile that same tap by hand and read the jank row for the screen.' : 'The tour could not use this control. Open the screen by hand and capture it again.'],
      missing: [],
    });
  }

  const collapsed: UiFixItem[] = [];
  const jankGroups = new Map<string, UiFixItem[]>();
  for (const item of items) {
    if (!item.id.startsWith('jank-')) {
      collapsed.push(item);
      continue;
    }
    const key = `${item.screen}|${item.what}`;
    const rows = jankGroups.get(key) ?? [];
    rows.push(item);
    jankGroups.set(key, rows);
  }
  for (const rows of jankGroups.values()) {
    const worst = rows.find((row) => row.severity === 'critical') ?? rows[0];
    if (rows.length === 1) {
      collapsed.push(worst);
      continue;
    }
    collapsed.push({
      ...worst,
      id: `jank-${worst.screen}-${worst.offsetMs}`,
      evidence: [`Same jank on ${rows.length} samples, from ${rows[0].timeLabel} to ${rows[rows.length - 1].timeLabel}. Worst sample is ${worst.timeLabel}.`, ...worst.evidence],
    });
  }

  const severityRank = { critical: 0, warning: 1 };
  return collapsed.sort((left, right) => severityRank[left.severity] - severityRank[right.severity] || left.offsetMs - right.offsetMs);
}

/** Fix text for one sample, including a jank row that the screen list later groups with repeats. */
export function uiFixForSample(session: SessionData, offsetMs: number): UiFixItem | null {
  const point = session.metrics.find((row) => row.offsetMs === offsetMs);
  if (!point) return null;
  return buildUiFixBrief({ ...session, metrics: [point], apis: [], crashes: [], autoTour: [] }).find((item) => item.id.startsWith('jank-')) ?? null;
}

export function groupUiFixesByScreen(items: UiFixItem[]): Array<{ screen: string; items: UiFixItem[] }> {
  const groups = new Map<string, UiFixItem[]>();
  for (const item of items) {
    const rows = groups.get(item.screen) ?? [];
    rows.push(item);
    groups.set(item.screen, rows);
  }
  return [...groups.entries()].map(([screen, rows]) => ({ screen, items: rows }));
}
