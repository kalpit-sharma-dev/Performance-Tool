import { BatteryCharging, Globe, Thermometer } from 'lucide-react';
import { computePercentiles, formatOffsetTime } from '../lib/analytics';
import type { SessionData } from '../lib/types';
import { TimeSeriesChart } from './TimeSeriesChart';

function latestComponents(rows: NonNullable<SessionData['componentReadings']>) {
  const byName = new Map<string, (typeof rows)[number]>();
  for (const row of rows) byName.set(`${row.group}:${row.name}`, row);
  return [...byName.values()];
}

interface BatteryNetworkViewProps {
  session: SessionData;
}

export function BatteryNetworkView({ session }: BatteryNetworkViewProps) {
  const metrics = session.metrics;
  const first = metrics[0];
  const latest = metrics[metrics.length - 1];
  const powerValues = metrics.map((m) => m.devicePowerMw).filter((value): value is number => value != null);
  const tempValues = metrics.map((m) => m.batteryTempC).filter((value): value is number => value != null);
  const avgPower = powerValues.length ? powerValues.reduce((sum, value) => sum + value, 0) / powerValues.length : null;
  const peakPower = powerValues.length ? Math.max(...powerValues.map((value) => Math.abs(value))) : null;
  const maxTemp = tempValues.length ? Math.max(...tempValues) : null;
  const drainPct =
    first?.batteryPercent != null && latest?.batteryPercent != null
      ? Math.max(0, first.batteryPercent - latest.batteryPercent)
      : null;

  const uploadSamples = metrics.map((m) => m.networkUploadKb).filter((value): value is number => typeof value === 'number');
  const downloadSamples = metrics.map((m) => m.networkDownloadKb).filter((value): value is number => typeof value === 'number');
  const totalUploadKb = uploadSamples.reduce((sum, value) => sum + value, 0);
  const totalDownloadKb = downloadSamples.reduce((sum, value) => sum + value, 0);
  const apiPercentiles = computePercentiles(session.apis.map((a) => a.durationMs));
  const maxApiMs = Math.max(500, ...session.apis.map((a) => a.durationMs));

  const formatUptime = (sec?: number) => {
    if (!sec) return 'N/A';
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    return `${hrs}h ${mins}m`;
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Battery Power &amp; Network API Diagnostics</h1>
        <p className="mt-1 text-xs text-slate-500">
          OS-honest energy attribution, battery health &amp; capacity, thermal throttling, system events, and sanitized API latency waterfall
        </p>
      </div>

      {/* Battery & Thermal Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Battery Level, Health &amp; Capacity</span>
            <BatteryCharging className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {latest?.batteryPercent == null && session.device.batteryLevelPct == null
              ? 'N/A'
              : `${(latest?.batteryPercent ?? session.device.batteryLevelPct ?? 0).toFixed(1)}%`}
            <span className="ml-2 text-xs font-normal text-slate-500">
              Health {session.device.batteryHealthPct ?? '—'}%
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Drain {drainPct == null ? 'N/A' : `-${drainPct.toFixed(2)}%`} · {session.device.batteryCapacityMah ?? '—'} mAh · {latest?.chargingState ?? 'UNAVAIL'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Device power</span>
            <BatteryCharging className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {avgPower == null ? 'N/A' : `${avgPower.toFixed(0)} mW`} <span className="text-xs font-normal text-slate-500">avg</span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Peak {peakPower == null ? 'N/A' : `${peakPower.toFixed(0)} mW`} · App mAh {latest?.appBatteryMah == null ? 'N/A' : latest.appBatteryMah.toFixed(2)} · {session.device.capabilities?.batteryDrainApp ?? 'unavailable'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Thermal Sensor &amp; Uptime</span>
            <Thermometer className="h-4 w-4 text-orange-600" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {maxTemp == null ? 'N/A' : `${maxTemp.toFixed(1)} °C`} <span className="text-xs font-normal text-slate-500">peak</span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Thermal: {latest?.thermalState ?? 'UNAVAIL'} · Uptime {formatUptime(session.device.uptimeSeconds)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Network Traffic &amp; P95</span>
            <Globe className="h-4 w-4 text-red-600" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {session.apis.length === 0 ? 'N/A' : `${apiPercentiles.p95} ms`} <span className="text-xs font-normal text-slate-500">P95</span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            DL {downloadSamples.length ? `${(totalDownloadKb / 1024).toFixed(2)} MB` : 'UNAVAIL'} · UL {uploadSamples.length ? `${(totalUploadKb / 1024).toFixed(2)} MB` : 'UNAVAIL'} · {latest?.networkType ?? 'Unknown'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TimeSeriesChart
          title="Battery, temperature, and current"
          unit="mixed"
          independentScale
          note="Each line uses its own scale. Level is percent, temperature is °C, and current is signed mA."
          series={[
            { label: 'Battery %', color: '#16A34A', values: metrics.map((point) => point.batteryPercent) },
            { label: 'Temperature °C', color: '#EA580C', values: metrics.map((point) => point.batteryTempC) },
            { label: 'Current mA', color: '#15803D', values: metrics.map((point) => point.batteryCurrentMa) },
          ]}
        />
        <TimeSeriesChart
          title="Radio throughput and signal"
          unit="mixed"
          independentScale
          note="Each line uses its own scale. Throughput is KB/s. Signal is dBm and stays empty until the radio dump includes RSSI or RSRP."
          series={[
            { label: 'Download KB/s', color: '#DC2626', values: metrics.map((point) => point.networkDownloadKb) },
            { label: 'Upload KB/s', color: '#F97316', values: metrics.map((point) => point.networkUploadKb) },
            { label: 'Signal dBm', color: '#BE123C', values: metrics.map((point) => point.signalDbm) },
          ]}
        />
      </div>

      {/* Power Attribution & Latency Percentiles */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Measured Power</h2>
            <p className="text-xs text-slate-500">
              Battery service and batterystats. A per-component CPU, radio, and display split is not exposed by these counters.
            </p>
          </div>
          <dl className="space-y-2 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">Battery level</dt>
              <dd className="font-mono font-semibold text-slate-900">{latest?.batteryPercent == null ? 'N/A' : `${latest.batteryPercent.toFixed(1)}%`}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">Temperature</dt>
              <dd className="font-mono font-semibold text-slate-900">{latest?.batteryTempC == null ? 'N/A' : `${latest.batteryTempC.toFixed(1)}°C`}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">App drain</dt>
              <dd className="font-mono font-semibold text-slate-900">{latest?.appBatteryMah == null ? 'N/A' : `${latest.appBatteryMah.toFixed(2)} mAh`}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">Device power</dt>
              <dd className="font-mono font-semibold text-slate-900">{latest?.devicePowerMw == null ? 'N/A' : `${latest.devicePowerMw.toFixed(0)} mW`}</dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">API Latency</h2>
              <p className="text-xs text-slate-500">
                Each row is an HTTP call the app logged (OkHttp, Volley, Cronet, or HttpURLConnection). Query strings are removed. DNS, TLS, and TTFB stay blank unless that line included them. Apps that do not log HTTP calls leave this table empty. Byte totals above still come from the UID counters.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-700">
              <span>P50: <strong>{session.apis.length === 0 ? 'N/A' : `${apiPercentiles.p50}ms`}</strong></span>
              <span>P90: <strong>{session.apis.length === 0 ? 'N/A' : `${apiPercentiles.p90}ms`}</strong></span>
              <span>P95: <strong className="text-amber-700">{session.apis.length === 0 ? 'N/A' : `${apiPercentiles.p95}ms`}</strong></span>
              <span>P99: <strong className="text-red-700">{session.apis.length === 0 ? 'N/A' : `${apiPercentiles.p99}ms`}</strong></span>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Endpoint (Sanitized)</th>
                  <th className="py-2 pr-3 font-semibold">Screen</th>
                  <th className="py-2 pr-3 font-semibold">Waterfall (DNS / TLS / TTFB / Total)</th>
                  <th className="py-2 pr-3 font-semibold text-right">Status</th>
                  <th className="py-2 font-semibold text-right">Offset</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {session.apis.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-slate-500">
                      No HTTP calls were logged in this session. Latency appears when the profiled app prints OkHttp, Volley, Cronet, or HttpURLConnection lines, or when the app posts a call to the ingest API.
                    </td>
                  </tr>
                )}
                {session.apis.map((api) => {
                  const widthPct = Math.max(4, Math.min(100, (api.durationMs / maxApiMs) * 100));
                  const timing = [
                    api.dnsMs == null ? null : `DNS ${api.dnsMs}ms`,
                    api.tlsMs == null ? null : `TLS ${api.tlsMs}ms`,
                    api.ttfbMs == null ? null : `TTFB ${api.ttfbMs}ms`,
                    api.networkType,
                  ].filter(Boolean).join(' · ');
                  return (
                    <tr key={api.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-medium text-slate-900">
                          <span className="text-slate-500 mr-1.5">{api.method}</span>
                          {api.endpoint}
                        </div>
                        {api.failureReason && <div className="text-[11px] text-red-600 mt-0.5">{api.failureReason}{api.retryCount > 0 ? ` (retries: ${api.retryCount})` : ''}</div>}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">{api.screen || '—'}</td>
                      <td className="py-2.5 pr-3 min-w-[200px]">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${(api.status != null && api.status >= 500) || api.durationMs > 3000 ? 'bg-red-600' : api.durationMs > 1500 ? 'bg-amber-500' : 'bg-blue-600'}`}
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 w-16 text-right">
                            {api.durationMs}ms
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                          {timing}
                        </div>
                      </td>
                      <td className={`py-2.5 pr-3 text-right font-mono font-semibold ${api.status != null && api.status >= 400 ? 'text-red-600' : api.status == null ? 'text-slate-400' : 'text-emerald-600'}`}>
                        {api.status ?? '—'}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatOffsetTime(api.offsetMs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Device components</h2>
          <p className="text-xs text-slate-500">
            Thermal zones, active sensors and their sample period, GPU frame time, and the radio generation reported by the phone. A hot zone or a very short sensor period next to jank is the component to inspect.
          </p>
        </div>
        <div className="mt-3 overflow-x-auto">
          {(session.componentReadings ?? []).length === 0 ? (
            <p className="py-4 text-xs text-slate-500">No component readings yet. They appear after a device sample includes thermalservice, sensorservice, graphics, or the radio.</p>
          ) : (
            <table className="min-w-full text-left text-xs">
              <thead className="text-slate-400">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Component</th>
                  <th className="py-2 pr-3 font-semibold">Group</th>
                  <th className="py-2 pr-3 font-semibold text-right">Value</th>
                  <th className="py-2 pr-3 font-semibold text-right">Period</th>
                  <th className="py-2 pr-3 font-semibold">Active</th>
                  <th className="py-2 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {latestComponents(session.componentReadings ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3 font-medium text-slate-800">{row.name}</td>
                    <td className="py-2 pr-3 text-slate-500">{row.group}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-700">{row.value == null ? 'N/A' : `${row.value}${row.unit ? ` ${row.unit}` : ''}`}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-700">{row.periodUs == null ? 'N/A' : `${row.periodUs} µs`}</td>
                    <td className="py-2 pr-3 text-slate-600">{row.active == null ? 'N/A' : row.active ? 'yes' : 'no'}</td>
                    <td className="py-2 text-slate-500">{row.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* System Events & Radio Transitions Timeline */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Device &amp; OS System Events Timeline</h2>
          <p className="text-xs text-slate-500">Screen lock/unlock, network handovers, low-memory notifications, and thermal transitions</p>
        </div>
        <div className="mt-3 divide-y divide-slate-100 text-xs">
          {(session.systemEvents ?? []).length === 0 ? (
            <p className="py-4 text-slate-500">No system state transitions logged during this window.</p>
          ) : (
            (session.systemEvents ?? []).map((ev) => (
              <div key={ev.id} className="py-2 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="font-mono font-semibold text-slate-900">{ev.type}</span>
                  <span className="text-slate-600">{ev.detail}</span>
                </div>
                <span className="font-mono tabular-nums text-slate-400 shrink-0">{formatOffsetTime(ev.offsetMs)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
