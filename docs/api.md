# HTTP API

The dashboard and these routes share one origin, `http://localhost:3000` unless `PORT` is set. Request and response bodies are JSON.

## Health and sessions

`GET /api/health`

Returns `ok`, `storageRoot`, and `sessionsCount`.

`GET /api/sessions`

Returns `sessions`, `devices`, `deviceNotes`, `tools` (`adb` and `ios` booleans), and `settings`. Sessions whose source is `recorded-example` are omitted so fabricated fixtures are not the working set.

`GET /api/sessions/:id`

Returns one `session.json`. `404` when the folder is missing.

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

Runs the parser on the first recorded capture frame and returns `ok`, `frames`, `sample`, and `warnings`. No phone is required.

`POST /api/profile/replay`

Body: `{ "name": "Android capture replay" }`. Starts a capture-replay session and returns the session, including the first parsed sample.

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

`POST /api/profile/pause`, `/api/profile/resume`, and `/api/profile/stop` take `{ "sessionId": "SESSION_ID" }`.

`POST /api/profile/screenshot` takes `{ "sessionId": "SESSION_ID" }` for an Android adb session. Returns `403` when screenshots are disabled. The PNG is written under the session `attachments/` folder.

`POST /api/profile/trace` takes `{ "sessionId": "SESSION_ID" }` for an Android adb session and writes a `.pftrace` under `attachments/`.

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

A log line is optional (`log.message`). When masking is on, tokens, passwords, OTPs, and card-like numbers in the message are redacted before they are written.

## Settings and retention

`GET /api/settings` and `PUT /api/settings` read and replace `data/MobilePerformanceTool/config/settings.json`.

`POST /api/retention/purge` with `{ "retentionDays": 30 }` stops collectors for expired sessions and deletes those folders. The response lists the removed ids.
