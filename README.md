# MPIDP — Mobile Performance Intelligence

Desktop profiler for Android and iOS. It stores sessions locally and shows CPU, memory, FPS, frame timing, battery, and network data in the dashboard.

Android readings come from `adb`. A phone that is not plugged in is not given made-up live numbers. The included capture replay runs the same parser against recorded `dumpsys` / `/proc` text so you can see FPS, render time, CPU, and memory without a handset.

Recorded example sessions already in the app are historical demos. Starting live capture on one of them does not invent new samples.

## Run it

Requirements: Node.js 22.

```bash
npm install --legacy-peer-deps
npm run dev
```

Open http://localhost:3000.

Useful checks:

```bash
npm test
npm run lint
curl http://localhost:3000/api/health
curl http://localhost:3000/api/profile/self-test
```

`npm start` serves a production build. Build first with `npm run build`. The dev command (`npm run dev`) is the one to use while working.

The API and the UI share port `3000`. Override it with `PORT`.

## Profile an Android phone

1. Install [Android platform-tools](https://developer.android.com/tools/releases/platform-tools) so `adb` is on your `PATH`. If it lives somewhere else, set `ADB_PATH`.
2. On the phone, enable Developer options and USB debugging. Plug it in and accept the authorization prompt.
3. Check the connection:

```bash
adb devices -l
```

The state must be `device`, not `unauthorized`.

4. In the app, open **Live Monitor**.
5. Click **Refresh devices**, choose the phone, **Load apps**, and pick a package.
6. Confirm the authorization checkbox and click **Start device profile**.

Each sample reads:

| What you see | Where it comes from |
|---|---|
| App CPU % | `dumpsys cpuinfo` for that package. This is Android's single-core percentage, so it can go above 100 on a multi-core phone. |
| Device CPU % | The `TOTAL` row from the same command. |
| Per-core % | Delta between two `/proc/stat` reads. The first sample has no delta, so the cores stay empty until the next one. |
| App memory | `dumpsys meminfo` PSS, Java/Dalvik heap, and native heap. |
| FPS and jank | `dumpsys gfxinfo` frame count and janky-frame count for the window since the last reset. |
| Layout, draw, input, animation | Averages from `gfxinfo` `PROFILEDATA` rows, in milliseconds. |
| Battery % and temperature | `dumpsys battery`. Temperature is the reported value divided by 10. |
| Thermal state | `dumpsys thermalservice` when it returns a status code. Otherwise it is estimated from battery temperature and the log says so. |
| Network | Wi-Fi link speed from `dumpsys wifi`, or the cellular type from `dumpsys telephony.registry`. Upload and download KB/s need two UID byte-counter samples. |
| Threads | `/proc/<pid>/task` count. |
| Logs | `logcat` warning and error lines that mention the package. Tokens, passwords, and card numbers are masked before they are written. |

Screenshots and Perfetto traces on an Android session call `screencap` and `perfetto` on the device. The trace file is saved under the session `attachments/` folder. Open that `.pftrace` in the Perfetto UI. The in-app Perfetto page for older demo sessions is an illustration, not a device capture.

Sampling modes ask for 2s, 1s, or 250ms. A full `dumpsys` round trip is often slower than 250ms, so deep mode will not sample faster than the phone answers.

App-level battery coulomb drain is not exposed reliably. The energy score is labeled as an estimate from CPU, radio bytes, and temperature.

## Profile an iPhone

iOS will not give this tool continuous per-process CPU, memory, or FPS unless you capture with Instruments or send a MetricKit payload. The app does not fill those charts with placeholders.

When `idevice_id` and `ideviceinfo` from libimobiledevice are installed, **Refresh devices** lists the phone and a session can record battery level. CPU, memory, FPS, and frame timing stay uncollected and the session log says why.

On a Mac with Xcode, Instruments (`xcrace` / `xctrace`) is still the path for frame and energy traces. This build does not wrap that GUI.

## Replay a capture with no phone

On **Live Monitor**, click **Replay sample capture**.

That plays eight recorded Android snapshots through the live parser. The first sample is 60 FPS, 18% app CPU, 0 janks, on `LoginActivity`. Later frames drop to 22 FPS and 20 janks with higher CPU and a larger PSS. Per-core bars, heap, battery, and Wi-Fi link speed on that session are parsed values.

You can also start it from the API:

```bash
curl -X POST http://localhost:3000/api/profile/start \
  -H 'Content-Type: application/json' \
  -d '{"platform":"android","serial":"SERIAL","packageName":"com.example.app","authorizedConsent":true}'

curl -X POST http://localhost:3000/api/profile/replay \
  -H 'Content-Type: application/json' \
  -d '{"name":"Android capture replay"}'
```

Pause, resume, and stop:

```bash
curl -X POST http://localhost:3000/api/profile/pause -H 'Content-Type: application/json' -d '{"sessionId":"SESSION_ID"}'
curl -X POST http://localhost:3000/api/profile/resume -H 'Content-Type: application/json' -d '{"sessionId":"SESSION_ID"}'
curl -X POST http://localhost:3000/api/profile/stop -H 'Content-Type: application/json' -d '{"sessionId":"SESSION_ID"}'
```

`authorizedConsent` must be true. The server will not start a device profile without it.

## Sessions and reports

Sessions are written under `data/MobilePerformanceTool/sessions/<session id>/` as `session.json` plus `cpu_metrics.json`, `memory_metrics.json`, `ui_metrics.json`, and the other section files.

The dashboard pages (Overview, CPU & Memory, Battery & Network, UI / logs, Reports) read the active session. **Reports & Export** writes CSV, JSON, HTML, and ZIP from that session.

The scenario buttons under the chart only edit recorded examples. They do not run while a device profile or a capture replay is the active session.

## Tests

```bash
npm test
```

The collector tests check that FPS, jank, layout/draw/input/animation time, CPU, per-core deltas, PSS, and heap numbers match the recorded dumps, and that a missing `gfxinfo` report is rejected instead of being replaced with a fake frame rate.
