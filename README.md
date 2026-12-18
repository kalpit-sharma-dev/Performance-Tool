# MPIDP — Mobile Performance Intelligence & Diagnostics Platform

Desktop profiler for Android and iOS. It stores sessions locally and shows CPU, memory, FPS, frame timing, battery, and network data in the dashboard.

Android readings come from `adb`. A phone that is not plugged in is not given made-up live numbers. The included capture replay runs the same parser against recorded `dumpsys` / `/proc` text so you can see FPS, render time, CPU, and memory without a handset.

The dashboard opens empty. A session appears after you start a device profile, replay the sample capture, or post telemetry to `/api/ingest`.

## How to start the application

You need Node.js 22 and a browser. Android profiling also needs [platform-tools](https://developer.android.com/tools/releases/platform-tools) (`adb`) on your `PATH`. iOS device listing needs `idevice_id` and `ideviceinfo` from libimobiledevice. Neither tool is required to open the app or replay the sample capture.

From the project directory:

```bash
npm install --legacy-peer-deps
npm run dev
```

`--legacy-peer-deps` is required. A normal `npm install` stops on a peer conflict between Vite and esbuild.

Wait until the terminal prints:

```text
MPIDP server listening on http://localhost:3000
```

Open http://localhost:3000. The API and the UI share that port. Override it with `PORT` (for example `PORT=3001 npm run dev`, then open http://localhost:3001).

The first screen is **Overview**. It loads the sessions already saved under `data/MobilePerformanceTool/sessions/`. Those include recorded examples. They are not a live phone.

Stop the server with Ctrl+C in that terminal.

Confirm the process is up:

```bash
curl http://localhost:3000/api/health
```

A healthy response includes `"ok": true`.

### Start a profile from the UI

1. Click **Live Monitor** in the left nav.
2. With no phone, click **Replay sample capture**. Eight recorded Android snapshots run through the live parser. The first sample is 60 FPS, 18% app CPU, 0 janks, on `LoginActivity`. Later samples drop to 22 FPS with jank, higher CPU, and a larger PSS.
3. With a phone, use **Refresh devices**, pick the device, and **Start device profile**. The Android steps are below.

Charts on Overview, CPU & Memory, Battery & Network, and UI / logs follow the session you just started.

### Production

Build the UI, then start the same server with `NODE_ENV=production` so it serves `dist/` instead of the Vite dev middleware.

macOS and Linux:

```bash
npm run build
NODE_ENV=production npm start
```

Windows PowerShell:

```powershell
npm run build
$env:NODE_ENV = "production"; npm start
```

`npm start` uses `tsx` to run `server.ts`. `node server.ts` cannot resolve the TypeScript imports, so do not start the app that way.

## What a performance tool session covers

A live Android profile, and the sample replay, measure the signals below. Pages that need data the phone did not send stay empty or say why. They are not filled with placeholders.

| Signal | Android over USB | Sample replay | iPhone |
|---|---|---|---|
| FPS and janky frames | `dumpsys gfxinfo` | Same parser | Uncollected |
| Layout, draw, input, animation time | `gfxinfo` `PROFILEDATA`, milliseconds | Same parser | Uncollected |
| App CPU % | `dumpsys cpuinfo` for the package. Android reports this as a single-core percentage, so it can exceed 100. | Same parser | Uncollected |
| Device CPU % | `TOTAL` row from `dumpsys cpuinfo` | Same parser | Uncollected |
| Per-core CPU % | Delta of two `/proc/stat` reads. Empty on the first sample. | Same parser | Uncollected |
| Thread count and per-thread CPU | `/proc/<pid>/task` and `cpuinfo` thread rows | Same parser | Uncollected |
| App memory, Java heap, native heap | `dumpsys meminfo` PSS and heap lines | Same parser | Uncollected |
| Memory by component | meminfo buckets such as Java Heap, Native Heap, Graphics | Same parser | Uncollected |
| Battery % , temperature, charging | `dumpsys battery`. Temperature is the reported value divided by 10. | Same parser | Battery level when libimobiledevice can read it |
| Thermal state | `dumpsys thermalservice` when it returns a status. Otherwise estimated from battery temperature, and the log says so. | Parsed or estimated the same way | Uncollected |
| Network type and link speed | Wi-Fi from `dumpsys wifi`, or cellular type from `dumpsys telephony.registry` | Same parser | Uncollected |
| Upload and download | UID byte counters. Needs two samples before a rate exists. | Same parser | Uncollected |
| API call latency | Completed OkHttp, Volley, Cronet, and HttpURLConnection log lines. Duration, method, status, and body size are kept when the line includes them. Query strings are removed. A call that never logs a duration is not stored. The app can also post one call to `POST /api/ingest` with `api.endpoint` and `api.durationMs`. | Not in the sample capture | Uncollected |
| Foreground screen | Resumed activity | Recorded activity names | Uncollected |
| Logs | `logcat` warning, error, and crash-buffer lines for the package. Tokens, passwords, and card numbers are masked. | Lines from the capture | `idevicesyslog` lines for the bundle id when libimobiledevice is installed |
| ANR and fatal crashes | `logcat` `ANR in <package>`, `Input dispatching timed out`, and `FATAL EXCEPTION` with the following stack lines. They are stored as crash records, not invented when the buffer is quiet. | Not in the sample capture | Uncollected |
| Frame-time percentiles | `gfxinfo` 50th, 90th, 95th, and 99th percentile, plus missed vsync, slow UI thread, slow bitmap uploads, and slow draw commands when those lines are present | Same parser | Uncollected |
| Activity display time | `ActivityTaskManager: Displayed` from logcat. The first time is cold start. A later time is warm start. Hot start stays empty until a log says so. | Not in the sample capture | Uncollected |
| View and Activity counts | `dumpsys meminfo` `Views` and `Activities` | Same parser | Uncollected |
| App file I/O | `/proc/<pid>/io` read and write byte deltas | Not in the sample capture | Uncollected |
| App battery mAh | `dumpsys batterystats <package>` estimated UID mAh, sampled about every fifth interval so the dump does not stall FPS | Not in the sample capture | Battery percent when libimobiledevice can read it |
| Screenshot | `screencap` on demand | Not part of the replay | Uncollected |
| System trace file | `perfetto` on demand, saved under the session `attachments/` folder. Open the `.pftrace` in the Perfetto UI. | Not part of the replay | Uncollected |
| Energy score | Estimate from CPU, radio bytes, and temperature. Not coulomb drain. | Same estimate | Uncollected |

These dashboard areas exist, and recorded example sessions populate them, but a USB profile only fills them when the phone or the app actually reports the data:

- Method hotspots and the in-app flame graph. `dumpsys cpuinfo` has thread CPU, not symbol stacks. Capture a Perfetto file for call stacks. The Perfetto page button builds an illustration and labels it as one.
- SQLite statement lists and sensor timings. File-byte totals come from `/proc/<pid>/io`. SQL, GPS, and biometric durations are posted by the app. The host cannot see them through adb.
- User journeys and distributed spans on **Traces & Journeys**.
- Hot start, when logcat never distinguishes it from a warm display.

An app can post its own samples to `POST /api/ingest` with `appCpuPercent`, `appMemoryMb`, and `fps` on the first point. Missing fields are not invented. That path is for an agent inside the app. It does not replace the adb collector.

Sampling modes ask for 2s, 1s, or 250ms. A full `dumpsys` round trip is often slower than 250ms, so deep mode will not sample faster than the phone answers.

## Profile an Android phone

1. Install platform-tools so `adb` is on your `PATH`, or install Android Studio. The server also looks for `adb` under `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `~/Library/Android/sdk/platform-tools` on macOS, and `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe` on Windows. Set `ADB_PATH` when the binary lives somewhere else.
2. On the phone, enable Developer options and USB debugging. Plug it in and accept the authorization prompt.
3. Check the connection:

```bash
adb devices -l
```

The state must be `device`, not `unauthorized`.

4. Start the app with `npm run dev` and open **Live Monitor**.
5. Click **Refresh devices**, choose the phone, **Load apps**, and pick a package.
6. Confirm the authorization checkbox and click **Start device profile**.

## Profile an iPhone

iOS will not give this tool continuous per-process CPU, memory, or FPS unless you capture with Instruments or send a MetricKit payload. The app does not fill those charts with placeholders.

When `idevice_id` and `ideviceinfo` from libimobiledevice are installed, **Refresh devices** lists the phone and a session stores the battery percent. `idevicesyslog` lines for the selected bundle id are copied into the session log. CPU, memory, FPS, and frame timing stay uncollected and the session log says why. On Windows the same tools are the `idevice_id.exe` / `ideviceinfo.exe` builds and must be on `PATH`.

On a Mac with Xcode, `xcrun devicectl list devices` is used when libimobiledevice is missing, so the phone still appears. Instruments (`xctrace`) remains the path for frame and energy traces. This build does not wrap that GUI and does not invent those samples.

## Replay and HTTP control

On **Live Monitor**, **Replay sample capture** is the no-phone path. The same actions are available over HTTP after the server is running:

```bash
curl -X POST http://localhost:3000/api/profile/replay \
  -H 'Content-Type: application/json' \
  -d '{"name":"Android capture replay"}'

curl -X POST http://localhost:3000/api/profile/start \
  -H 'Content-Type: application/json' \
  -d '{"platform":"android","serial":"SERIAL","packageName":"com.example.app","authorizedConsent":true}'
```

Pause, resume, and stop:

```bash
curl -X POST http://localhost:3000/api/profile/pause -H 'Content-Type: application/json' -d '{"sessionId":"SESSION_ID"}'
curl -X POST http://localhost:3000/api/profile/resume -H 'Content-Type: application/json' -d '{"sessionId":"SESSION_ID"}'
curl -X POST http://localhost:3000/api/profile/stop -H 'Content-Type: application/json' -d '{"sessionId":"SESSION_ID"}'
```

`authorizedConsent` must be true. The server will not start a device profile without it.

`GET /api/profile/self-test` runs the parser against the sample capture and returns the first parsed point. Use it to check FPS, CPU, and memory without opening the UI:

```bash
curl http://localhost:3000/api/profile/self-test
```

## Sessions and reports

Sessions are written under `data/MobilePerformanceTool/sessions/<session id>/` as `session.json` plus `cpu_metrics.json`, `memory_metrics.json`, `ui_metrics.json`, and the other section files.

The dashboard pages (Overview, CPU & Memory, Battery & Network, UI / logs, Reports) read the active session. **Reports & Export** writes CSV, JSON, HTML, and ZIP from that session.

The scenario buttons under the chart only edit recorded examples. They do not run while a device profile or a capture replay is the active session.

## Tests

```bash
npm test
npm run lint
```

The collector tests check that FPS, jank, layout/draw/input/animation time, CPU, per-core deltas, PSS, and heap numbers match the recorded dumps, and that a missing `gfxinfo` report is rejected instead of being replaced with a fake frame rate.
