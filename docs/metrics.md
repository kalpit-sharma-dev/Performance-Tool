# Metrics

A value is stored only when the device command or the app’s own post contained it. Missing numbers stay null and the UI shows N/A or UNAVAIL. The energy score is the one estimated field, and the UI labels it as an estimate.

| Signal | Android over USB | Sample replay | iPhone |
|---|---|---|---|
| FPS and janky frames | `dumpsys gfxinfo` | Same parser | Uncollected |
| Layout, draw, input, animation time | `gfxinfo` `PROFILEDATA`, milliseconds | Same parser | Uncollected |
| Frame-time percentiles | 50th, 90th, 95th, and 99th percentile, plus missed vsync, slow UI thread, slow bitmap uploads, and slow draw commands when those lines exist | Same parser | Uncollected |
| App CPU % | `dumpsys cpuinfo` for the package. Android reports a single-core percentage, so the value can exceed 100 | Same parser | Uncollected |
| Device CPU % | `TOTAL` row from `dumpsys cpuinfo` | Same parser | Uncollected |
| Per-core CPU % | Delta of two `/proc/stat` reads. Empty on the first sample | Same parser | Uncollected |
| Thread count and per-thread CPU | `/proc/<pid>/task` and `cpuinfo` thread rows | Same parser | Uncollected |
| App memory | `dumpsys meminfo` PSS | Same parser | Uncollected |
| Java heap and native heap | meminfo heap lines. PSS is not copied into the heap fields | Same parser | Uncollected |
| View and Activity counts | meminfo `Views` and `Activities` | Same parser | Uncollected |
| Battery %, temperature, charging | `dumpsys battery`. Temperature is the reported value divided by 10 | Same parser | Battery percent when libimobiledevice can read it |
| Thermal state | `dumpsys thermalservice` when it returns a status. Otherwise estimated from battery temperature, and the log says so | Same parser | Uncollected |
| App battery mAh | `dumpsys batterystats <package>` about every fifth sample | Not in the sample capture | Uncollected |
| Network type and link speed | `dumpsys wifi`, or cellular type from `dumpsys telephony.registry` | Same parser | Uncollected |
| Upload and download | UID byte counters (`xt_qtaguid`, then `uid_stat`). A rate exists after two samples | Same parser | Uncollected |
| API call latency | Completed OkHttp, Volley, Cronet, and HttpURLConnection log lines, or `POST /api/ingest` | Not in the sample capture | Uncollected |
| Foreground screen | Resumed activity | Recorded activity names | Uncollected |
| Activity display time | `ActivityTaskManager: Displayed`. The first time is cold start. A later time is warm start. Hot start stays empty until a log says so | Not in the sample capture | Uncollected |
| Logs | `logcat` warning, error, and crash buffer for the package. Tokens, passwords, and card numbers are masked | Lines from the capture | `idevicesyslog` lines for the bundle id |
| ANR and fatal crashes | `ANR in <package>`, `Input dispatching timed out`, and `FATAL EXCEPTION` with the following stack | Not in the sample capture | Uncollected |
| Screen on, network change, low memory | Matching logcat lines, stored as system events | Not in the sample capture | Uncollected |
| App file I/O | `/proc/<pid>/io` read and write byte deltas | Not in the sample capture | Uncollected |
| Screenshot | `screencap` on demand | Not part of the replay | Uncollected |
| System trace file | `perfetto` on demand, saved as `.pftrace` | Not part of the replay | Uncollected |
| Energy score | Estimate from CPU, radio bytes, and temperature. Not coulomb drain | Same estimate | Uncollected |

## Not collected through adb or libimobiledevice

These stay empty. The UI does not fill them with sample numbers.

- Method hotspots and a flame graph. `dumpsys cpuinfo` has thread CPU, not symbol stacks. Capture a `.pftrace` and open it in the Perfetto UI.
- SQL statement text, GPS, camera, and biometric timings. The app can post them. The host cannot see them.
- User journeys and distributed spans, unless they are already on the session.
- Hot start, unless a log line distinguishes it from a warm display.
- iPhone process CPU, memory, FPS, and frames.
- A per-component battery split (CPU versus radio versus display).
- DNS, TLS, and TTFB, unless the HTTP log line included them.
- Request and response bodies, Authorization headers, and query strings.

## Alerts

Default thresholds are in Devices & Settings: app CPU warning 60% and critical 85%, memory warning 500 MB and critical 800 MB, FPS warning below 50 and critical below 30. An alert is raised when a sample crosses a threshold. The same category is not repeated within 5 seconds.

The incident summary is written from the samples that crossed the line. If no method stack was captured, the text says the cause is not identified.

## Score

The score uses the samples that exist. With no samples the grade is N/A. With no API calls the network weight is excluded rather than scored as zero.
