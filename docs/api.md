# HTTP API

The dashboard and these routes share one origin, `http://localhost:3000` unless `PORT` is set. Request and response bodies are JSON.

## Health and sessions

`GET /api/health`

Returns `ok`, `storageRoot`, and `sessionsCount`.

`GET /api/sessions`

Returns `sessions`, `devices`, `deviceNotes`, `tools` (`adb` and `ios` booleans), and `settings`. The list includes only sessions whose source is `adb`, `ios`, or `sdk-ingest`.

`GET /api/sessions/:id`

Returns one `session.json`. `404` when the folder is missing, or when the session was not read from a phone and was not posted by the app.

`POST /api/sessions/:id/rename`

Body: `{ "name": "Checkout run" }`. Changes only the session name. The name is trimmed and must be 1 to 80 characters. Samples, marks, and collector state stay as they were. `400` when the name is empty or too long. `404` when the session is missing.

`POST /api/sessions`

Creates or replaces a session. The body must include `sessionId`, `device`, and `application`. `metrics`, `alerts`, `logs`, and `marks` default to empty arrays. A bad body returns 400. A write failure returns 500 and does not kill the process.

`DELETE /api/sessions/:id`

Stops the collector if that session is running, then deletes the session folder.

## Devices

`GET /api/devices`

Scans `adb devices -l` and the iOS tools. Returns `devices`, `notes`, and `tools`.

`GET /api/devices/:serial/apps`

Lists third-party packages on an Android serial via `adb shell pm`. `400` when the device cannot be read.

## Profile control

`GET /api/profile/self-test`

Runs the parser on the first recorded capture frame and returns `ok`, `frames`, and `warnings`. It does not return the parsed numbers. No phone is required. This route does not create a session.

`POST /api/profile/start`

Android:

```json
{
  "platform": "android",
  "serial": "SERIAL",
  "packageName": "com.example.app",
  "authorizedConsent": true,
  "name": "Live profile",
  "samplingMode": "standard"
}
```

iOS uses `"platform": "ios"` and the bundle id as `packageName`. `authorizedConsent` must be true. `samplingMode` is `low`, `standard`, or `deep`.

`captureMode` may be `manual` or `auto` on start. Auto walks the dashboard and, on Android, taps the profiled app.

`POST /api/profile/mode` takes `{ "sessionId": "SESSION_ID", "captureMode": "auto" }` and switches a running collector.

`POST /api/sessions/:id/auto-tour` stores the screen timings and clicks from the dashboard tour.

`POST /api/profile/pause`, `/api/profile/resume`, and `/api/profile/stop` take `{ "sessionId": "SESSION_ID" }`. Resume checks that the same phone is still connected. If it is not, the response is `400` and the session stays paused.

`POST /api/profile/screenshot` takes `{ "sessionId": "SESSION_ID" }` for an Android or iPhone session. Returns `403` when screenshots are disabled. The PNG is written under the session `attachments/` folder and recorded on the session. The response includes `file`, `bytes`, and `attachment`.

`POST /api/profile/trace` takes `{ "sessionId": "SESSION_ID", "durationSec": 10 }` for an Android adb session. `durationSec` may be 3, 10, or 20, and defaults to 10. The route writes a `.pftrace` under `attachments/` and records it on the session. When trace processor can read the file, `summary` holds FrameTimeline, thread-wait, and binder totals. An iPhone session saves a stackshot.

`POST /api/profile/heap` and `POST /api/profile/cpu-profile` take the same body and save a heapprofd or linux.perf trace for the profiled Android package.

`GET /api/sessions/:id/attachments/:file` sends one saved PNG or `.pftrace`. The file name must be a single path segment.

`POST /api/sessions` keeps attachments, API calls, crashes, system events, database rows, journeys, spans, hardware timings, and SDK rows already on disk when the incoming body does not include them. A save from the dashboard cannot delete a file the collector just wrote. A payload without `sessionId`, `application`, `device`, or `startTime` is rejected and is not written.

## Ingest

`POST /api/ingest` requires `sessionId`. It runs under the collector lock and re-reads the session from disk.

A metric point:

```json
{
  "sessionId": "SESSION_ID",
  "metric": { "appCpuPercent": 18, "appMemoryMb": 371, "fps": 60 }
}
```

The first point must include `appCpuPercent`, `appMemoryMb`, and `fps`. Later points may omit a field. Omitted heap, GC, battery, energy, thermal, and network values stay null. They are not copied from PSS and they are not set to zero.

An API call:

```json
{
  "sessionId": "SESSION_ID",
  "api": {
    "endpoint": "https://api.example/v1/accounts?token=secret",
    "method": "GET",
    "durationMs": 342,
    "status": 200,
    "resBytes": 120
  }
}
```

`endpoint` and `durationMs` are required. The stored URL has no query and no userinfo. `dnsMs`, `tlsMs`, and `ttfbMs` are stored only when the body includes them.

The same route accepts `dbQuery`, `journey`, `sdk`, `hardware`, and `span`. Each one is rejected unless the fields that make it a real measurement are present. Missing durations, budgets, and frequencies are not filled in.

A database row needs `engine` (`SQLite`, `Room`, `Realm`, `EncryptedSharedPrefs`, or `FileIO`), `operation` (`SELECT`, `INSERT`, `UPDATE`, `TRANSACTION`, `READ`, or `WRITE`), `target`, and `durationMs`.

A journey step needs `journeyName`, `stepName`, `durationMs`, and `status` (`completed`, `degraded`, or `failed`). `frontendMs` and `backendMs` stay null when omitted.

An SDK row needs `sdkName`, `category`, `mode`, the measured `initDurationMs`, `avgCallMs`, `cpuPercent`, `memoryMb`, and `mainThreadBlockMs`, and the matching budgets `initBudgetMs`, `cpuBudgetPercent`, `memoryBudgetMb`, and `mainThreadBlockBudgetMs`. A budget is not copied from the measurement.

A hardware row needs `subsystem` (`Biometric`, `GPS`, `Camera`, `Microphone`, `Bluetooth`, `NFC`, or `Accelerometer`), `operation`, and `durationMs`. `frequencyPerMin`, `authorized`, and `backgroundActive` stay null when omitted.

A span needs `service` (`mobile-ui`, `mobile-sdk`, `api-gateway`, or `core-ledger`), `operation`, and `durationMs`.

A log line is optional (`log.message`). When masking is on, tokens, passwords, OTPs, and card-like numbers in the message are redacted before they are written. Free text on the records above is masked the same way.

## Settings and retention

`GET /api/settings` and `PUT /api/settings` read and replace `data/MobilePerformanceTool/config/settings.json`.

`POST /api/retention/purge` with `{ "retentionDays": 30 }` stops collectors for expired sessions and deletes those folders. The response lists the removed ids.
