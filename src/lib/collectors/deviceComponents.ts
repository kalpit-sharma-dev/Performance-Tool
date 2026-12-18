import type { DeviceComponentReading, NetworkType } from '../types';

export interface RadioReading {
  networkType: NetworkType | null;
  radioTechnology: string | null;
  networkSpeedMbps: number | null;
  warnings: string[];
}

const CELL_BY_CODE: Record<number, { generation: NetworkType; name: string }> = {
  1: { generation: '2G', name: 'GPRS' },
  2: { generation: '2G', name: 'EDGE' },
  3: { generation: '3G', name: 'UMTS' },
  4: { generation: '2G', name: 'CDMA' },
  5: { generation: '3G', name: 'EVDO_0' },
  6: { generation: '3G', name: 'EVDO_A' },
  7: { generation: '2G', name: '1xRTT' },
  8: { generation: '3G', name: 'HSDPA' },
  9: { generation: '3G', name: 'HSUPA' },
  10: { generation: '3G', name: 'HSPA' },
  11: { generation: '2G', name: 'IDEN' },
  12: { generation: '3G', name: 'EVDO_B' },
  13: { generation: '4G', name: 'LTE' },
  14: { generation: '3G', name: 'EHRPD' },
  15: { generation: '3G', name: 'HSPAP' },
  16: { generation: '2G', name: 'GSM' },
  17: { generation: '3G', name: 'TD_SCDMA' },
  18: { generation: 'Wi-Fi', name: 'IWLAN' },
  19: { generation: '4G', name: 'LTE_CA' },
  20: { generation: '5G', name: 'NR' },
};

const CELL_BY_NAME: Record<string, { generation: NetworkType; name: string }> = {
  GPRS: { generation: '2G', name: 'GPRS' },
  EDGE: { generation: '2G', name: 'EDGE' },
  GSM: { generation: '2G', name: 'GSM' },
  CDMA: { generation: '2G', name: 'CDMA' },
  '1XRTT': { generation: '2G', name: '1xRTT' },
  UMTS: { generation: '3G', name: 'UMTS' },
  WCDMA: { generation: '3G', name: 'WCDMA' },
  HSDPA: { generation: '3G', name: 'HSDPA' },
  HSUPA: { generation: '3G', name: 'HSUPA' },
  HSPA: { generation: '3G', name: 'HSPA' },
  HSPAP: { generation: '3G', name: 'HSPAP' },
  TD_SCDMA: { generation: '3G', name: 'TD_SCDMA' },
  EVDO_0: { generation: '3G', name: 'EVDO_0' },
  EVDO_A: { generation: '3G', name: 'EVDO_A' },
  EVDO_B: { generation: '3G', name: 'EVDO_B' },
  EHRPD: { generation: '3G', name: 'EHRPD' },
  LTE: { generation: '4G', name: 'LTE' },
  LTE_CA: { generation: '4G', name: 'LTE_CA' },
  IWLAN: { generation: 'Wi-Fi', name: 'IWLAN' },
  NR: { generation: '5G', name: 'NR' },
  NR_NSA: { generation: '5G', name: 'NR_NSA' },
  NR_SA: { generation: '5G', name: 'NR_SA' },
  '5G': { generation: '5G', name: '5G' },
  '6G': { generation: '6G', name: '6G' },
};

function namedCell(token: string): { generation: NetworkType; name: string } | null {
  const key = token.trim().toUpperCase().replace(/^CTRADIOACCESSTECHNOLOGY/, '').replace(/[^A-Z0-9_]/g, '');
  return CELL_BY_NAME[key] ?? null;
}

export function classifyRadio(wifi: string, telephony: string): RadioReading {
  const warnings: string[] = [];
  const wifiConnected =
    /state:\s*CONNECTED\/CONNECTED/i.test(wifi) ||
    /curState\s*=\s*CONNECTED/i.test(wifi) ||
    /Wi-Fi:\s*connected/i.test(wifi) ||
    /Supplicant state:\s*COMPLETED/i.test(wifi) ||
    /WifiInfo\b.*\bRSSI:/i.test(wifi);
  const speedMatch = wifi.match(/Link speed:\s*([\d.]+)\s*Mbps/i) ?? wifi.match(/linkSpeed[=: ]+([\d.]+)/i);
  if (wifiConnected) {
    return {
      networkType: 'Wi-Fi',
      radioTechnology: 'Wi-Fi',
      networkSpeedMbps: speedMatch ? Number(Number(speedMatch[1]).toFixed(1)) : null,
      warnings: speedMatch ? [] : ['Wi-Fi is connected but link speed was not in the radio dump'],
    };
  }

  const dataState = telephony.match(/mDataConnectionState=(\d+)/);
  const connectedByState = dataState ? dataState[1] === '2' : /data[:=]\s*connected/i.test(telephony);
  if (dataState && !connectedByState) {
    return { networkType: 'Offline', radioTechnology: null, networkSpeedMbps: null, warnings: [] };
  }

  const numeric = telephony.match(/(?:mDataNetworkType|getDataNetworkType)\s*=\s*(\d+)(?![A-Za-z])/);
  const named = telephony.match(/(?:mDataNetworkType|getDataNetworkType|radioAccessTechnology|CTRadioAccessTechnology)\s*=?\s*([A-Za-z0-9_]+)/);
  const fromCode = numeric ? CELL_BY_CODE[Number(numeric[1])] : undefined;
  const fromName = named && !/^\d+$/.test(named[1]) ? namedCell(named[1]) : null;
  const match = fromCode ?? fromName;
  if (!match) {
    if (!connectedByState && !numeric && !named) {
      return { networkType: null, radioTechnology: null, networkSpeedMbps: null, warnings: ['Radio type was not in the wifi or telephony dump'] };
    }
    warnings.push(`Cellular data is connected but radio ${numeric?.[1] ?? named?.[1] ?? 'unknown'} is not a known 2G, 3G, 4G, 5G, or 6G type`);
    return {
      networkType: null,
      radioTechnology: named && !/^\d+$/.test(named[1]) ? named[1] : numeric ? `type ${numeric[1]}` : null,
      networkSpeedMbps: null,
      warnings,
    };
  }
  return { networkType: match.generation, radioTechnology: match.name, networkSpeedMbps: null, warnings };
}

export function parseSignalDbm(wifi: string, telephony: string, networkType: NetworkType | null): number | null {
  const pick = (text: string, keys: string[]): number | null => {
    const match = text.match(new RegExp(`(?:^|[^A-Za-z])(?:${keys.join('|')})\\s*[=:]\\s*(-?\\d+)`, 'i'));
    if (!match) return null;
    const value = Number(match[1]);
    return value <= 0 && value >= -160 ? value : null;
  };
  if (networkType === 'Wi-Fi') return pick(wifi, ['RSSI', 'rssi']);
  const cellular = pick(telephony, ['ssRsrp', 'rsrp', 'rssi']);
  return cellular ?? pick(wifi, ['RSSI', 'rssi']);
}

export function parseIosRadioText(text: string): RadioReading {
  if (/CTRadioAccessTechnologyNR|radioAccessTechnology\s*=\s*NR|kCTRegistration.*NR/i.test(text)) {
    return classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=NR');
  }
  if (/CTRadioAccessTechnologyLTE|radioAccessTechnology\s*=\s*LTE/i.test(text)) {
    return classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=LTE');
  }
  if (/CTRadioAccessTechnologyWCDMA|CTRadioAccessTechnologyHSDPA|CTRadioAccessTechnologyHSUPA/i.test(text)) {
    return classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=WCDMA');
  }
  if (/CTRadioAccessTechnologyEdge|CTRadioAccessTechnologyGPRS|CTRadioAccessTechnologyCDMA1x/i.test(text)) {
    return classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=EDGE');
  }
  if (/\b6G\b|CTRadioAccessTechnology6G/i.test(text)) {
    return classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=6G');
  }
  if (/Wi-Fi:\s*connected/i.test(text) && !/CTRadioAccessTechnology/.test(text)) {
    return classifyRadio('curState = CONNECTED', '');
  }
  return { networkType: null, radioTechnology: null, networkSpeedMbps: null, warnings: [] };
}

export function parseDisplayRefreshHz(text: string): number | null {
  const match = text.match(/"?(?:refreshRate|displayRefreshRate|screenRefreshRate|maxRefreshRate)"?\s*[:=]\s*(\d+(?:\.\d+)?)/i);
  if (!match) return null;
  const hz = Number(match[1]);
  return hz >= 30 && hz <= 240 ? hz : null;
}

export function framesBelowRefresh(fps: number | null, refreshHz: number | null): number | null {
  if (fps == null || refreshHz == null || refreshHz <= 0) return null;
  return Math.max(0, Math.round(refreshHz - fps));
}

export interface GraphicsCounters {
  gpuPercent: number | null;
  frameTimeMs: number | null;
}

export function parseGraphicsCounters(text: string): GraphicsCounters {
  let gpuPercent: number | null = null;
  let frameTimeMs: number | null = null;
  const absorb = (record: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(record)) {
      const amount = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
      if (!Number.isFinite(amount)) continue;
      const name = key.toLowerCase();
      if (/gpu|renderer|deviceutilization|tiler/.test(name) && /util|percent|usage/.test(name) && amount >= 0 && amount <= 100) {
        gpuPercent = amount;
      }
      if (/frametime|frameinterval|gputime/.test(name) && amount >= 0 && amount < 1000) frameTimeMs = amount;
    }
  };
  for (const line of text.split(/\r?\n/)) {
    const start = line.indexOf('{');
    const end = line.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      const parsed = JSON.parse(line.slice(start, end + 1)) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) absorb(parsed as Record<string, unknown>);
    } catch {
      // Ignore non-JSON graphics logs.
    }
  }
  const gpuLine = text.match(/GPU utilization:\s*([\d.]+)\s*%/i);
  if (gpuLine) gpuPercent = Number(gpuLine[1]);
  const gpuPercentile = text.match(/50th gpu percentile:\s*([\d.]+)\s*ms/i);
  if (gpuPercentile) frameTimeMs = Number(gpuPercentile[1]);
  return { gpuPercent, frameTimeMs };
}

function reading(partial: Omit<DeviceComponentReading, 'id' | 'offsetMs'> & { id?: string }): DeviceComponentReading {
  return {
    id: partial.id ?? `${partial.group}:${partial.name}`,
    offsetMs: 0,
    group: partial.group,
    name: partial.name,
    value: partial.value,
    unit: partial.unit,
    periodUs: partial.periodUs,
    active: partial.active,
    detail: partial.detail,
  };
}

export function parseThermalComponents(text: string): DeviceComponentReading[] {
  const rows: DeviceComponentReading[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(/Temperature\{([^}]+)\}/g)) {
    const body = match[1];
    const value = Number(body.match(/mValue=([\d.]+)/)?.[1]);
    const name = body.match(/mName=([^,}\s]+)/)?.[1] ?? body.match(/mType=([^,}\s]+)/)?.[1] ?? 'thermal';
    if (!Number.isFinite(value) || seen.has(name)) continue;
    seen.add(name);
    rows.push(
      reading({
        group: 'thermal',
        name,
        value,
        unit: '°C',
        periodUs: null,
        active: null,
        detail: 'Temperature reported by thermalservice',
      })
    );
  }
  return rows;
}

export function parseSensorService(text: string): DeviceComponentReading[] {
  if (!text.trim()) return [];
  const [catalogText, activeText = ''] = text.split(/Active sensors:\s*/i);
  const catalog = new Map<string, DeviceComponentReading>();
  let currentName = '';
  for (const rawLine of catalogText.split(/\r?\n/)) {
    const line = rawLine.trim();
    const named = line.match(/name:\s*(.+)$/i);
    const compact = line.match(/^0x[0-9a-f]+\)\s+([^|]+)\|/i);
    if (named || compact) {
      currentName = (named?.[1] ?? compact?.[1] ?? '').trim();
      if (!currentName || catalog.has(currentName)) continue;
      const type = line.match(/type:\s*([^\s|(]+)/i)?.[1] ?? '';
      catalog.set(
        currentName,
        reading({
          group: 'sensor',
          name: currentName,
          value: null,
          unit: '',
          periodUs: null,
          active: false,
          detail: type || 'Listed by sensorservice',
        })
      );
      continue;
    }
    const current = currentName ? catalog.get(currentName) : undefined;
    if (!current) continue;
    const type = line.match(/type:\s*(\S+)/i)?.[1];
    if (type) current.detail = type;
    const minDelay = line.match(/minDelay:\s*([\d.]+)\s*us/i);
    if (minDelay) current.periodUs = Number(minDelay[1]);
    const minRate = line.match(/minRate=([\d.]+)Hz/i);
    if (minRate && Number(minRate[1]) > 0) current.periodUs = Math.round(1_000_000 / Number(minRate[1]));
    const power = line.match(/power:\s*([\d.]+)\s*mA/i);
    if (power) current.detail = `${current.detail}; rated ${power[1]} mA`;
  }

  let activeName = '';
  for (const rawLine of activeText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const titled = line.match(/^([^(|]+?)(?:\s*\(|\s+\|)/);
    if (titled && !/sampling_period|batching period|max batch|max_report/i.test(line)) {
      activeName = titled[1].trim();
    }
    const period = line.match(/(?:sampling_period|batching period)\s*=\s*([\d.]+)\s*us/i);
    const target = [...catalog.keys()].find((name) => activeName && name.toLowerCase().includes(activeName.toLowerCase())) ?? activeName;
    if (!target) continue;
    const row = catalog.get(target) ?? reading({ group: 'sensor', name: target, value: null, unit: '', periodUs: null, active: true, detail: 'Active in sensorservice' });
    row.active = true;
    if (period) {
      row.periodUs = Number(period[1]);
      row.value = Number(period[1]) > 0 ? Number((1_000_000 / Number(period[1])).toFixed(2)) : null;
      row.unit = row.value == null ? '' : 'Hz';
    }
    catalog.set(target, row);
  }
  return [...catalog.values()].filter((row) => row.active || row.periodUs != null).slice(0, 40);
}

export function componentReadingsForSample(input: {
  thermal: string;
  sensors: string;
  gfxinfo: string;
  graphicsText?: string;
  radio: RadioReading;
}): DeviceComponentReading[] {
  const graphics = parseGraphicsCounters(`${input.gfxinfo}\n${input.graphicsText ?? ''}`);
  const rows = [...parseThermalComponents(input.thermal), ...parseSensorService(input.sensors)];
  if (graphics.gpuPercent != null) {
    rows.push(reading({ group: 'gpu', name: 'GPU', value: graphics.gpuPercent, unit: '%', periodUs: null, active: true, detail: 'GPU utilization reported by the device' }));
  }
  if (graphics.frameTimeMs != null) {
    rows.push(reading({ group: 'render', name: 'GPU frame', value: graphics.frameTimeMs, unit: 'ms', periodUs: null, active: true, detail: '50th GPU percentile or graphics frame time' }));
  }
  if (input.radio.radioTechnology) {
    rows.push(
      reading({
        group: 'radio',
        name: input.radio.radioTechnology,
        value: input.radio.networkSpeedMbps,
        unit: input.radio.networkSpeedMbps == null ? '' : 'Mbps',
        periodUs: null,
        active: input.radio.networkType !== 'Offline',
        detail: input.radio.networkType ?? 'Radio type reported without a generation',
      })
    );
  }
  return rows;
}

export function stampComponents(rows: DeviceComponentReading[], offsetMs: number): DeviceComponentReading[] {
  return rows.map((row, index) => ({ ...row, id: `${row.group}:${row.name}:${offsetMs}:${index}`, offsetMs }));
}
