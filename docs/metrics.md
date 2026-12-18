# Metrics

A value is stored only when the device command or the app’s own post contained it. Missing numbers stay null and the UI shows N/A or UNAVAIL. The energy score is the one estimated field, and the UI labels it as an estimate.

| Signal | Android over USB | Sample replay | iPhone |
|---|---|---|---|
| FPS and janky frames | `dumpsys gfxinfo <package> framestats`. FPS is total frames divided by the `Stats since` window (`2s500ms` and `5432ms ago` both count). The summary is reset after each sample | Same parser | Core Animation FPS from pymobiledevice3. Jank counts stay empty |
| Layout, draw, input, animation time | `gfxinfo framestats` `PROFILEDATA`, milliseconds | Same parser | Uncollected |
| Frame-time percentiles | 50th, 90th, 95th, and 99th percentile, plus missed vsync, slow UI thread, slow bitmap uploads, and slow draw commands when those lines exist | Same parser | Uncollected |
| App CPU % | Delta of `utime` + `stime` in `/proc/<pid>/stat` for every process whose command line is the package or `package:…`, divided by the wall time since the previous sample. 100% is one full core, so the value can exceed 100. The first sample falls back to `dumpsys cpuinfo`, including a process row that starts with `+` because Android marks a newly seen process that way. Thread rows are not added on top of the process row | Same parser. The sample capture has no `/proc/<pid>/stat`, so it keeps the cpuinfo process row | `sysmon` `cpuUsage` for the matched process. It can exceed 100 |
| Device CPU % | Delta of the aggregate `cpu` line in `/proc/stat`, 0–100. Idle is the only time left out, so iowait counts as used, the same way the `TOTAL` row does. The first sample, before a delta exists, uses that `TOTAL` row | Same parser, from the two `/proc/stat` snapshots in the capture | `sysmon system` `CPUUsage` when that field is present |
| Per-core CPU % | Delta of two `/proc/stat` reads. Empty on the first sample. A core is shown as used percent and free percent (100 minus used). Cores at 5% or more count as busy | Same parser | sysmon `PerCPUUsage` `CPU_TotalLoad` for each core. A load of -1 is dropped. Device CPU is `SystemCPUUsage.CPU_TotalLoad` divided by `EnabledCPUs` when that object is present |
| Thread count and per-thread CPU | `/proc/<pid>/task` (the `wc` padding is ignored) and `cpuinfo` thread rows | Same parser | Thread count from sysmon. Thread names and states come from a stackshot |
| Thread stacks | `debuggerd -b` about every fifth sample, when the phone allows it | Not in the sample capture | pymobiledevice3 stackshot about every fifth sample. Symbol names appear when the host has device symbols; otherwise frames stay as addresses |
| App memory | `dumpsys meminfo` PSS | Same parser | `physFootprint` in MB |
| Resident, anonymous, compressed, private, shared, purgeable, wired, virtual | `TOTAL RSS` and private dirty from the meminfo TOTAL line. Anonymous and compressed stay empty | `TOTAL RSS` from the sample capture | sysmon `memResidentSize`, `memAnon`, `memCompressed`, `memRPrvt`, `memRShrd`, `memPurgeable`, `wiredSize`, `memVirtualSize` |
| Java heap and native heap | meminfo heap lines. PSS is not copied into the heap fields | Same parser | Anonymous memory is stored in the native and heap series, because iOS does not report a Java heap |
| View and Activity counts | meminfo `Views` and `Activities` | Same parser | Uncollected |
| Battery %, temperature, charging | `dumpsys battery`. Temperature is the reported value divided by 10. Current and voltage fall back to `/sys/class/power_supply/battery/current_now` and `voltage_now` when the dump omits them. Current at 10000 or above is microamps. Voltage at 100000 or above is microvolts | Same parser | libimobiledevice battery domain. Temperature is centi-celsius when the value is in that range |
| Thermal state | `dumpsys thermalservice` when it returns a status. Otherwise estimated from battery temperature, and the log says so | Same parser | Uncollected |
| App battery mAh | `dumpsys batterystats <package>` about every fifth sample | Not in the sample capture | Uncollected |
| Network type and link speed | `dumpsys wifi` (including a `WifiInfo` RSSI line), or the cellular generation from `dumpsys telephony.registry` (2G, 3G, 4G, 5G, and 6G only when the radio name is 6G). An unknown code is left empty | Same parser | Baseband tokens in syslog, such as LTE, NR, EDGE, or WCDMA |
| Upload and download | UID byte counters (`xt_qtaguid`, then `uid_stat`, then `dumpsys netstats` lines that name the uid and `rxBytes`/`txBytes`). The rate uses the time since the previous sample | Same parser | `network-statistics` byte counters for the process. A rate exists after two samples |
| API call latency | Completed OkHttp, Volley, Cronet, and HttpURLConnection log lines, or `POST /api/ingest` | Not in the sample capture | Syslog lines that include a URL and a duration, or `POST /api/ingest` |
| Foreground screen | Resumed activity. A full class name such as `com.app/com.app.MainActivity` keeps `MainActivity` | Recorded activity names | Uncollected |
| Views on a janky or slow screen | `uiautomator dump` when a sample missed the frame deadline or the screen took at least 1500 ms to show. At most one dump every 4 seconds on the same screen, and 16 dumps in a session. Resource id, class, clipped text, and bounds are stored | A recorded view tree for each janky replay frame | Uncollected |
| Activity display time | `ActivityTaskManager: Displayed`. The first time is cold start. A later time is warm start. Hot start stays empty until a log says so | Not in the sample capture | Uncollected |
| Logs | `logcat` warning, error, and crash buffer for the package. Tokens, passwords, and card numbers are masked | Lines from the capture | `idevicesyslog` lines for the bundle id |
| ANR and fatal crashes | `ANR in <package>`, `Input dispatching timed out`, and `FATAL EXCEPTION` with the following stack | Not in the sample capture | Syslog lines for the bundle that say the app terminated or name a fatal signal |
| Screen on, network change, low memory | Matching logcat lines, stored as system events | Not in the sample capture | Uncollected |
| App file I/O | `/proc/<pid>/io` read and write byte deltas, divided by the time since the previous sample. Empty when the phone denies that file | Not in the sample capture | sysmon `diskBytesRead` and `diskBytesWritten` deltas |
| Screenshot | `screencap` on demand | Not part of the replay | pymobiledevice3 screenshot on demand |
| System trace file | `perfetto` on demand, saved as `.pftrace` | Not part of the replay | pymobiledevice3 stackshot JSON on demand |
| Energy score | Estimate from CPU, radio bytes, and temperature. Not coulomb drain. Device power mW is current times voltage and is labeled separately | Same estimate | sysmon `powerScore` when the snapshot includes it |
| Thermal zones | `dumpsys thermalservice` temperature entries, by component name | Same parser | Uncollected. iOS does not expose per-zone temperatures through these tools |
| Sensors | `dumpsys sensorservice` active sensors, type, rated power, and the batch period the app requested | Not in the sample capture | Uncollected. Motion streams are not sampled as a live rate |
| GPU frame time | `50th gpu percentile` in gfxinfo, or a graphics frame time when that line exists | Same parser | pymobiledevice3 graphics sample when it includes a frame time or utilization |
| iPhone jank | Android `Janky frames`, or frames in PROFILEDATA that missed the refresh deadline | Same parser | Frames below the display refresh during the one-second Core Animation FPS sample, only when the refresh rate was also read |
| Battery current and voltage | `dumpsys battery` `current now` (microamps, stored as mA) and `voltage` | Same parser | libimobiledevice `InstantAmperage` and `Voltage` |
| Signal strength | Wi-Fi `RSSI` while Wi-Fi is connected, otherwise cellular `rsrp` or `rssi` | Same parser | Uncollected. Syslog radio tokens name the generation, not dBm |
| CPU frequency | Mean of `/sys/devices/system/cpu/cpuN/cpufreq/scaling_cur_freq` | Same parser | Uncollected |
| GPU utilization | `GPU utilization` in gfxinfo when that line exists. Otherwise the Pixel `utilization` node, Mali `utilisation`, Adreno `gpubusy` or `gpu_busy_percentage`, or a devfreq `load`. A denied sysfs read stays empty. GPU frame time is the separate `50th gpu percentile` | Same parser | pymobiledevice3 graphics sample when it includes utilization |
| Disk rate | `/proc/<pid>/io` when it is readable, otherwise foreground plus background bytes from `/proc/uid_io/stats` for the app uid. The first sample uses a second read taken at the start of that sample | Same parser | sysmon `diskBytesRead` and `diskBytesWritten` deltas |
| GC pause | New `art` logcat lines that say `GC` and `paused`. The pause is summed. The total GC time is not used | Not in the sample capture | Uncollected |
| Hottest core | Maximum of the per-core `/proc/stat` deltas | Same parser | Maximum of the sysmon per-core loads |
| Launch CPU, threads, and memory | Two `/proc` reads 400 ms apart before the app is opened, and the same pair again after launch. App threads are the task count of every process of the package. Device threads are the `ps -A -T` count, so the before-launch row still has a thread figure when the app is not running. PSS and RSS come from `dumpsys meminfo` at the same moments | Not in the sample capture | sysmon process snapshot before the app is opened and again after launch, including footprint and resident memory |

## Not collected through adb or libimobiledevice

These stay empty. The UI does not fill them with sample numbers.

- A timed method profile. Stack rows are the latest debuggerd or stackshot snapshot. The share is how many captured threads include that frame, not CPU time. A `.pftrace` still has to be opened in the Perfetto UI for a full timeline.
- SQL statement text, GPS, camera, and biometric timings. The app can post them. The host cannot see them.
- User journeys and distributed spans, unless they are already on the session.
- Hot start, unless a log line distinguishes it from a warm display.
- iPhone layout time, draw time, per-thread CPU, and Java heap. Display FPS is collected. Frame deadlines are not. Anonymous memory is the heap figure sysmon reports.
- A per-component battery split (CPU versus radio versus display).
- DNS, TLS, and TTFB, unless the HTTP log line included them.
- Request and response bodies, Authorization headers, and query strings.

## Alerts

Default thresholds are in Devices & Settings: app CPU warning 60% and critical 85%, memory warning 500 MB and critical 800 MB, FPS warning below 50 and critical below 30. An alert is raised when a sample crosses a threshold. The same category is not repeated within 5 seconds.

The incident summary is written from the samples that crossed the line. If no method stack was captured, the text says the cause is not identified.

## Score

The score uses the samples that exist. With no samples the grade is N/A. With no API calls the network weight is excluded rather than scored as zero.
