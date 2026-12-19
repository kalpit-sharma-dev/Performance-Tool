# Storage and privacy

Data stays on the machine that runs MPIDP. There is no account server.

## Files

```text
data/MobilePerformanceTool/
  config/settings.json
  index.sqlite
  sessions/<session id>/
    session.json
    device_info.json
    app_info.json
    cpu_metrics.json
    memory_metrics.json
    ui_metrics.json
    attachments/
      screenshot_*.png
      trace_*.pftrace
```

`session.json` is the document the dashboard edits. The other JSON files are section copies written on each save. `index.sqlite` is a local index of session id, package, status, sample count, and the logged API calls (method, sanitized endpoint, duration, status, offset). If the index write fails, the JSON save still succeeds.

The dashboard does not load sessions whose `collectionSource` is `recorded-example` or `capture-replay`.

## Reports

**Reports & Export** builds files in the browser and downloads them:

| Export | Contents |
|---|---|
| JSON | The session document. Encrypted with PBKDF2 and AES-GCM when encrypt-local-exports is on, or when Encrypted JSON is clicked |
| CSV | Metrics, APIs, logs, crashes, storage, and journeys. Empty timing fields are blank, not zero |
| HTML | A standalone report. It can include a second session for comparison |
| ZIP | The HTML report plus the CSV files |
| Print / PDF | The browser print dialog on a print view. MPIDP does not write a PDF file itself |

## What is stored from the network

For each logged or ingested HTTP call, MPIDP can store method, origin, path, status, duration, request size, and response size when those values were present. It does not store:

- Query strings
- URL userinfo
- Authorization headers
- Request or response bodies
- Tokens, passwords, PINs, OTPs, or card numbers that appear in log text, when masking is on

Masking is on by default (`maskSensitiveData` in settings).

## Screenshots

Screenshots are PNG files of the device display. They are taken only when you click **Capture Screenshot** during an Android session, and only if **Disable screenshots** is off.

## Retention

Devices & Settings sets a retention window in days (default 30). Applying it deletes session folders older than that window. A running collector for a deleted session is stopped first.

## Local only

Sessions, settings, the SQLite index, screenshots, and trace files are under `data/MobilePerformanceTool/` in the project directory. They are not part of the application source and should not be committed.
