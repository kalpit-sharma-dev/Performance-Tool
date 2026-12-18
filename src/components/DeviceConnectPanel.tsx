import { useEffect, useState } from 'react';
import { Play, RefreshCw, Smartphone } from 'lucide-react';
import type { DeviceInfo, SamplingMode, SessionData } from '../lib/types';

interface DeviceConnectPanelProps {
  samplingMode: SamplingMode;
  captureMode: 'manual' | 'auto';
  onCaptureMode: (mode: 'manual' | 'auto') => void;
  onSessionReady: (session: SessionData) => void;
}

interface DeviceScan {
  devices: DeviceInfo[];
  tools: { adb: boolean; ios: boolean };
  notes: string[];
}

export function DeviceConnectPanel({ samplingMode, captureMode, onCaptureMode, onSessionReady }: DeviceConnectPanelProps) {
  const [scan, setScan] = useState<DeviceScan | null>(null);
  const [serial, setSerial] = useState('');
  const [apps, setApps] = useState<Array<{ packageName: string; versionName: string }>>([]);
  const [packageName, setPackageName] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async () => {
    setBusy('Scanning devices');
    try {
      const res = await fetch('/api/devices');
      const body = (await res.json()) as DeviceScan;
      setScan(body);
      const first = body.devices[0];
      setSerial((current) => current || first?.deviceId || '');
      setMessage(body.devices.length ? `${body.devices.length} device(s) connected.` : body.notes[0] || 'No device connected.');
    } catch {
      setMessage('Could not reach /api/devices.');
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const selected = scan?.devices.find((device) => device.deviceId === serial);

  const loadApps = async (nextSerial: string) => {
    if (!nextSerial) {
      setApps([]);
      return;
    }
    const platform = selected?.osName === 'iOS' ? 'ios' : 'android';
    setBusy('Reading installed apps');
    try {
      const res = await fetch(`/api/devices/${encodeURIComponent(nextSerial)}/apps?platform=${platform}`);
      const body = (await res.json()) as { apps?: Array<{ packageName: string; versionName: string }>; error?: string };
      if (!res.ok) {
        setMessage(body.error || 'Could not list packages');
        setApps([]);
        return;
      }
      const listed = body.apps ?? [];
      setApps(listed);
      setPackageName((current) => current || listed[0]?.packageName || '');
      setMessage(listed.length ? `${listed.length} apps. Choose one from the list.` : 'The device returned no packages.');
    } catch {
      setMessage('Could not list packages.');
    } finally {
      setBusy(null);
    }
  };

  const startDevice = async () => {
    if (!selected) {
      setMessage('Connect a device first.');
      return;
    }
    if (!consent) {
      setMessage('Confirm that this device and app are authorized for profiling.');
      return;
    }
    if (selected.osName === 'Android' && !packageName.trim()) {
      setMessage('Choose the application package to profile.');
      return;
    }
    setBusy('Starting profile');
    try {
      const res = await fetch('/api/profile/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: selected.osName === 'iOS' ? 'ios' : 'android',
          serial: selected.deviceId,
          packageName: packageName.trim(),
          name: `${selected.model} live profile`,
          authorizedConsent: true,
          samplingMode,
          captureMode,
        }),
      });
      const body = (await res.json()) as SessionData & { error?: string };
      if (!res.ok) {
        setMessage(body.error || 'Profile did not start');
        return;
      }
      setMessage(
        selected.osName === 'iOS'
          ? 'iOS session started. Battery comes from libimobiledevice. CPU, memory, FPS, and network come from pymobiledevice3 when Developer Mode is on.'
          : `Profiling ${packageName} on ${selected.model}. The app is opened on the phone. Unlock the screen if it is locked.`
      );
      onSessionReady(body);
    } catch {
      setMessage('Profiler API is unreachable.');
    } finally {
      setBusy(null);
    }
  };

  const replay = async () => {
    setBusy('Replaying capture');
    try {
      const res = await fetch('/api/profile/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Android capture replay', samplingMode, captureMode }),
      });
      const body = (await res.json()) as SessionData & { error?: string };
      if (!res.ok) {
        setMessage(body.error || 'Replay failed');
        return;
      }
      const first = body.metrics[0];
      setMessage(
        first
          ? `Replay sample: ${first.fps} FPS, ${first.appCpuPercent}% app CPU, ${first.appMemoryMb} MB PSS, ${first.renderJanks} janks on ${first.activeScreen}.`
          : 'Replay started.'
      );
      onSessionReady(body);
    } catch {
      setMessage('Profiler API is unreachable.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Smartphone className="h-4 w-4 text-blue-600" />
            Device profiler
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Android samples come from adb. iPhone samples come from libimobiledevice and pymobiledevice3. A metric stays empty when the tool does not return it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh devices
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4 text-xs">
        <label className="block">
          <span className="mb-1 block text-slate-600">Connected device</span>
          <select
            value={serial}
            onChange={(event) => {
              setSerial(event.target.value);
              setApps([]);
              setPackageName('');
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
          >
            <option value="">None</option>
            {(scan?.devices ?? []).map((device) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.manufacturer} {device.model} · {device.osName} {device.osVersion}
              </option>
            ))}
          </select>
        </label>
        <label className="block md:col-span-2">
          <span className="mb-1 block text-slate-600">Application package</span>
          <select
            value={apps.some((app) => app.packageName === packageName) ? packageName : ''}
            onChange={(event) => setPackageName(event.target.value)}
            className="mb-2 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
          >
            <option value="">{apps.length === 0 ? 'Load apps to fill this list' : 'Choose an app'}</option>
            {apps.map((app) => (
              <option key={app.packageName} value={app.packageName}>
                {app.versionName ? `${app.packageName} · ${app.versionName}` : app.packageName}
              </option>
            ))}
          </select>
          <input
            value={packageName}
            onChange={(event) => setPackageName(event.target.value)}
            placeholder="or type a package name"
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
          />
        </label>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => void loadApps(serial)}
            disabled={!serial}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Load apps
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-slate-700">Start as</span>
        <button
          type="button"
          onClick={() => onCaptureMode('manual')}
          className={`rounded-lg px-3 py-1.5 font-semibold ${captureMode === 'manual' ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-700'}`}
        >
          Manual
        </button>
        <button
          type="button"
          onClick={() => onCaptureMode('auto')}
          className={`rounded-lg px-3 py-1.5 font-semibold ${captureMode === 'auto' ? 'bg-blue-600 text-white' : 'border border-slate-300 text-slate-700'}`}
        >
          Auto
        </button>
        <span className="text-slate-500">
          {captureMode === 'auto'
            ? 'After capture starts, every screen is opened and timed, and safe controls are clicked. On Android the profiled app is tapped too, except payment and password controls.'
            : 'You drive the phone and the screens while samples are collected.'}
        </span>
      </div>

      <label className="flex items-start gap-2 text-xs text-slate-700">
        <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-0.5" />
        <span>This device is authorized for profiling and I will not collect secrets, tokens, or payment data.</span>
      </label>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="start-device-profile"
          onClick={() => void startDevice()}
          disabled={Boolean(busy)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
        >
          <Play className="h-3.5 w-3.5" />
          {busy ?? 'Start device profile'}
        </button>
        <button
          type="button"
          data-testid="replay-capture"
          onClick={() => void replay()}
          disabled={Boolean(busy)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
        >
          Replay sample capture
        </button>
      </div>

      {message && <p className="text-xs text-slate-600">{message}</p>}
      {scan && scan.devices.length === 0 && (
        <ul className="list-disc pl-4 text-xs text-slate-500 space-y-1">
          {scan.notes.slice(0, 3).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
