# MPIDP — Mobile Performance Intelligence & Diagnostics Platform

Desktop profiler for Android and iOS. The UI and the API are the same process. Open the dashboard in a browser after the server starts.

Android readings come from `adb`. A phone that is not plugged in is not given made-up live numbers. **Replay sample capture** runs the same parser against recorded `dumpsys` and `/proc` text so the charts can be checked without a handset.

Full documentation is in [docs/](docs/README.md).

## What you need

- Node.js 22
- A browser
- Android profiling: [platform-tools](https://developer.android.com/tools/releases/platform-tools) (`adb`)
- iPhone profiling: libimobiledevice (`idevice_id`, `ideviceinfo`, `idevicesyslog`, `ideviceinstaller`) and `pymobiledevice3` (`pip install pymobiledevice3`) with Developer Mode on. On a Mac, Xcode’s `xcrun devicectl` can list a phone when libimobiledevice is missing. Listing alone does not collect CPU or FPS.

Neither `adb` nor libimobiledevice is required to open the UI or replay the sample capture.

## macOS

```bash
node -v
npm install --legacy-peer-deps
npm run dev
```

`node -v` must report v22. `--legacy-peer-deps` is required. A normal `npm install` stops on a peer conflict between Vite and esbuild.

Wait for:

```text
MPIDP server listening on http://localhost:3000
```

Open http://localhost:3000. Stop the server with Ctrl+C.

`adb` is taken from `PATH`, then `ADB_PATH`, then `ANDROID_HOME` or `ANDROID_SDK_ROOT`, then `~/Library/Android/sdk/platform-tools/adb`.

Production:

```bash
npm run build
NODE_ENV=production npm start
```

## Windows

Use PowerShell. Install Node.js 22, then in the project folder:

```powershell
node -v
npm install --legacy-peer-deps
npm run dev
```

Open http://localhost:3000. Stop the server with Ctrl+C.

`adb` is taken from `PATH`, then `ADB_PATH`, then `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`. If platform-tools is somewhere else, set the full path before starting:

```powershell
$env:ADB_PATH = "C:\Android\platform-tools\adb.exe"
npm run dev
```

iPhone listing uses `idevice_id.exe` and `ideviceinfo.exe` on `PATH`. CPU, memory, FPS, screenshots, and stackshots also need `pymobiledevice3` on `PATH` or `py -m pymobiledevice3`.

Production:

```powershell
npm run build
$env:NODE_ENV = "production"
npm start
```

`npm start` runs `server.ts` with `tsx`. `node server.ts` cannot resolve the TypeScript imports.

## Linux

```bash
node -v
npm install --legacy-peer-deps
npm run dev
```

Open http://localhost:3000. Stop the server with Ctrl+C.

`adb` is taken from `PATH`, then `ADB_PATH`, then `ANDROID_HOME` or `ANDROID_SDK_ROOT`, then `~/Android/Sdk/platform-tools/adb`.

Another port:

```bash
PORT=3001 npm run dev
```

Then open http://localhost:3001.

Production:

```bash
npm run build
NODE_ENV=production npm start
```

## Confirm the UI is up

```bash
curl http://localhost:3000/api/health
```

A healthy response includes `"ok": true`. The same origin serves the dashboard.

The left navigation is the product UI:

| Page | What it shows |
|---|---|
| Overview | Score, CPU, memory, FPS, battery, alerts |
| Live Monitor | Connect a device, start, pause, stop, replay |
| CPU & Memory | CPU, heap, threads, leak check |
| Battery & Network | Battery, thermals, byte totals, API latency |
| Database & Hardware | File I/O and any SQL the app posted |
| Traces & Journeys | Journeys and spans the app posted |
| Perfetto Trace | A stored timeline, or instructions to capture a `.pftrace` |
| UI, Logs & Crashes | Frames, logs, ANR, crashes |
| Sessions & Compare | Saved sessions side by side |
| Reports & Export | CSV, JSON, HTML, ZIP, print |
| Devices & Settings | Thresholds, retention, privacy |

Details for every control are in [docs/user-interface.md](docs/user-interface.md).

## Start a profile from the UI

1. Open **Live Monitor**.
2. With no phone, click **Replay sample capture**. The first parsed sample is 60 FPS, 18% app CPU, 0 janks, on `LoginActivity`.
3. With a phone, click **Refresh devices**, pick the device, **Load apps** on Android, check the authorization box, and click **Start device profile**.

Android USB steps: [docs/profiling.md](docs/profiling.md).

## Tests

```bash
npm test
npm run lint
```

## Documentation

- [Documentation index](docs/README.md)
- [Install and run by operating system](docs/install-and-run.md)
- [User interface](docs/user-interface.md)
- [Profiling Android and iOS](docs/profiling.md)
- [Metrics](docs/metrics.md)
- [HTTP API](docs/api.md)
- [Storage, reports, and privacy](docs/storage-and-privacy.md)
