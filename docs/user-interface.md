# User interface

The dashboard is the product UI. It is served by the same process as the API. After `npm run dev`, open http://localhost:3000.

The desktop shell has three zones:

- The left sidebar names the product **MPIDP — Mobile Performance Intelligence & Diagnostics Platform** and lists the pages below.
- The top bar shows the current page, the active session id, a session switcher, and **Export Report**.
- The main area is the selected page.

On a narrow window the sidebar is replaced by a menu button. The drawer repeats the product name and the same pages.

When no session is loaded, every page except **Live Monitor** says to start a profile there. Live Monitor still shows **Refresh devices**, **Load apps**, and **Start device profile**, so the first capture can be started with an empty session list.

The session switcher lists saved captures. Fabricated example sessions are not shown.

## Overview

Session name, device, package, version, and collector source. Four cards:

- App CPU, average and peak, plus cold, warm, and hot start when a `Displayed` line was captured
- Memory and the leak check. Peak app memory is Android PSS or iPhone physical footprint. Resident and anonymous figures appear when those samples included them. View count comes from `dumpsys meminfo` when that line exists
- FPS, jank total, frame P95, API P95, and crash count. API P95 is N/A when no calls were logged
- Battery percent, device power when current and voltage were read, temperature, and thermal state

The score is a weighted composite of CPU, memory, render, network, and stability. Network is left out of the weight when the session has no API calls. An empty metric series scores N/A.

**Dashboards** is a separate page with six boards: CPU, Memory, Render, Power, Network, and Operating system. Each board draws only the charts that have samples. The operating-system board lists the OS version, API level, kernel, build, security patch, hardware, CPU, RAM, storage, uptime, radio, signal, charging, thermal state, and display refresh. A field the device did not report stays N/A. Overview links to these boards.

**What the UI team should fix** lists each janky sample, slow screen, slow or failed call, crash, and slow tour step. Each item names the screen, the measured problem, the views and thread stack when those dumps were saved, and the change those measurements point to. A view id or method is left out when that dump was not saved, and the item says so. The same jank repeated on one screen is one item, and it names how many samples showed it.

The incident panel is built from samples that crossed a threshold. It names the measured CPU, memory, jank, or API call. It does not invent a method stack. Alerts can be acknowledged or exported as CSV.

The SDK table lists only SDK timings stored on the session. USB profiling does not create those rows.

## Live Monitor

This is where a capture starts. The charts stay in this page. **Start device profile** wakes the phone and opens the selected app. Unlock the screen if a passcode is set. A sample is kept when CPU, memory, or battery was read. FPS stays empty until gfxinfo reports frames.

**Manual** leaves the phone and the screens to you. **Auto** starts as soon as capture starts. The Live Monitor graph stays on screen until samples arrive, then the tour opens the other pages. A small live chart stays at the top while those pages are open, and the tour returns to Live Monitor. It clicks safe controls and, on Android, taps through the profiled app. Pay, transfer, password, export, and similar controls are not tapped. The tour result is listed on Live Monitor.

**CPU and threads around app launch** shows app CPU, device CPU, app threads, device threads, app memory, and resident memory from a short read before the app is opened and again while it is launching. If the app was not running yet, app CPU and app threads stay empty and the device figures are still shown. When a stackshot or debuggerd dump succeeded, **Latest thread stacks** lists the innermost frame of each captured thread.

**Connect a device**

- **Refresh devices** calls `GET /api/devices`
- Pick a connected device
- On Android, **Load apps** fills a dropdown from one `pm list packages` call. Pick an app there, or type a package name. A missing version line does not empty the list
- Check **This device is authorized for profiling**
- **Start device profile** opens that app on the phone, then begins sampling

**While a session is running**

- **Start Live Capture** / **Resume Live** and pause. Resume checks that the same phone is still connected. If it is not, the session stays paused and the reason is shown. A collector error during a running capture stays visible above the chart. Refreshing the browser while the server is still collecting keeps the live chart updating. Restarting the server pauses a capture that was running, and **Resume Live** continues it when the phone is still connected.
- **Stop and Save**
- Sampling: **Low (2s)**, **Standard (1s)**, **Deep (250ms)**. Deep mode cannot sample faster than `dumpsys` answers
- **Capture Screenshot** on an Android adb session, unless screenshots are disabled in settings. The PNG is shown on **UI, Logs & Crashes**. Other sessions get a refusal and no bookmark is stored
- **System Trace** on an Android session records a Perfetto file for 3, 10, or 20 seconds. The config asks for scheduling, binder, the profiled app, and FrameTimeline. If the phone rejects that config, the capture falls back to the light Perfetto categories. The `.pftrace` is listed on **Perfetto Trace**. An iPhone session saves a stackshot instead
- Bookmark form: a label and an optional note, stored on the timeline
- The chart plots the series you enable in the right-hand metric list. Battery level is on by default with CPU, memory, FPS, and network. Frequency, GPU, frame P95, current, signal, and disk rate are in the same list and start off. That selection is saved in this browser, including after a refresh or a tab change. A group checkbox turns the whole group on, and turns it off only when every series in the group is already on. A gap is left where a sample did not include that field. Negative battery current stays on the chart.
- Move the pointer across the Live Monitor chart or a dashboard chart. A tooltip follows the pointer and shows that sample's values. Dots sit on the Live Monitor lines at the same sample, and the readout under the chart updates with it.
- **Janky frames** lists every sample that missed the refresh deadline. Red marks on the timeline are those samples. Click a row to put the cursor there. Each slow frame shows its duration, how far it ran past the deadline, and the input, animation, layout, draw, GPU, vsync delay, input latency, sync, draw-command, dequeue, queue, and GPU-done times. The longest stage is named as the cause, with the gfxinfo counters for missed Vsync, input latency, slow UI thread, bitmap uploads, and draw commands. The same row lists the frame percentiles, refresh rate, device CPU, frequency, per-core CPU, Java and native heap, GPU, screen load, battery, thermals, network, and disk when that sample measured them, plus the hottest threads, the App Summary memory split, gfxinfo histogram buckets at 16 ms or slower, and thermal or GPU readings taken then. Choreographer "Skipped frames", Davey, HWUI, StrictMode, and nearby warning or error logs from the app process are saved on the sample. When the sample was janky, Android also saves the views on screen from `uiautomator dump`, and the thread stacks if that sample took a debuggerd dump. The row then says where to look and the first fix those measurements support. Older captures that only stored a jank count still list the sample time, screen, and count.

iPhone sessions sample battery, and process CPU, physical footprint, resident and anonymous memory, display FPS, network, and thread stacks when pymobiledevice3 can read them. iOS has no PSS or Java heap. The native and heap series use anonymous memory, and the labels say so.

## CPU & Memory

App CPU and device CPU are graphed, with CPU frequency when sysfs reported it. App CPU is one core at a time (100% fills one core) and comes from `/proc/<pid>/stat`. Device CPU is the whole phone on a 0–100 scale and comes from `/proc/stat`. Per-core bars appear when `/proc/stat` or an iPhone sysmon sample produced a load for each core. Each bar shows used percent and free percent. The count above the bars is how many measured cores are busy (at least 5%) and how many are idle. Live Monitor charts those two counts and lists every core under the sample readout. Thread samples, app memory, heap, and the iPhone resident, anonymous, and compressed figures follow. Heap lines stay empty when the collector did not read them. The thread stack panel shows the latest debuggerd or stackshot frames. The leak panel uses the same rules as Overview: growth has to stay elevated, and a per-minute slope is withheld when the window is shorter than 20 seconds.

## Battery & Network

Battery level, temperature, and signed current share one chart, each on its own scale. A second chart shows upload, download, and signal. Drain, charging state, thermal state, and app mAh from `dumpsys batterystats` stay in the cards when that dump was read. Android leaves the energy score empty. iPhone shows the sysmon power score when that field is present. Device power mW is current times voltage.

Upload and download totals come from UID byte counters after two samples. The component power split (CPU versus radio versus display) is not shown, because these counters do not provide it.

**API Latency** lists calls parsed from OkHttp, Volley, Cronet, or HttpURLConnection log lines, plus calls posted to `/api/ingest`. Columns are method, sanitized URL, screen, duration, and status. DNS, TLS, and TTFB appear only when the source line included them. The empty state explains that apps which do not log HTTP leave the table empty while byte totals can still be present.

System events (screen on or off, default-network changes, memory pressure) are listed when logcat printed them.

## Database & Hardware

Read and write byte deltas from `/proc/<pid>/io` on Android. Database size, cache hit ratio, storage growth, and a low-storage event stay empty unless that value was stored. SQL statement rows stay empty unless the app posted them to `/api/ingest`. The page says so. A posted row must include the engine, operation, target, and duration.

## Traces & Journeys

User-journey steps and distributed spans posted to `/api/ingest`. A USB collector does not invent journeys. Frontend and backend milliseconds stay N/A when the post omitted them.

## Perfetto Trace

Captured `.pftrace` files are listed with a download link. Open a file in the Perfetto UI. MPIDP does not draw the timeline. When `trace_processor` is installed, the page lists FrameTimeline jank types, thread wait time, and binder totals read from that file. **Capture heap profile** and **Capture CPU profile** save separate Perfetto files for the profiled Android app. Those captures fail with the phone's error when heapprofd or linux.perf is unavailable, or when the app is not profileable.

## UI, Logs & Crashes

The screen fix list, frame timing, screen load (N/A until a `Displayed` line), log lines for the package, ANR or fatal-exception records, and device screenshots captured during the session. Crash CPU and memory are filled only when a sample existed at that moment. An empty crash list says that no exceptions or ANRs were recorded. If logcat or idevicesyslog could not be read, it says the crash logs were not collected. A stored stack is labeled as a raw stack unless a mapping file was applied. The profiler does not apply a dSYM or ProGuard mapping. A crash with no stored screen or thread shows N/A in the fix list.

## Sessions & Compare

Lists saved sessions, selects the active one, and compares two sessions on CPU, memory, FPS, and start times that both sides actually have. A cold-start row is omitted when either session has no cold start. An API latency row is omitted when either session logged no calls. **Rename** changes the session name and leaves the samples in place. The same rename is on the Overview title. Check any number of rows, or the header box, and **Delete selected** removes those sessions together. The row trash icon still deletes one.

## Reports & Export

The HTML report and the print preview include the operating-system fact sheet, a chart section for every dashboard, the sample checkpoint table, device components, threads, alerts, and crashes, in addition to the score, incident, SDK, API, and log sections. API P95 is N/A when no calls were logged. A chart is omitted when that signal was not collected, and the report names it.

Exports the active session:

- ZIP diagnostic bundle
- Standalone HTML report
- Print / PDF, which opens the browser print dialog on a print view
- JSON, or AES-GCM JSON when **Encrypt local exports** is on
- A separate encrypted JSON download
- CSV files for metrics, APIs, logs, crashes, storage, and journeys. On Reports & Export, a green check marks a CSV that has rows after the header. A file that is only a header says "No rows" and cannot be downloaded. The ZIP leaves those header-only files out.

Compare against another saved session before exporting the HTML report.

## Devices & Settings

Capability notes for the connected devices, alert thresholds, score weights, push batch size, flush interval, and retention days. **Apply retention** deletes session folders older than the window and stops a collector before deleting its folder.

**Mask sensitive data** redacts tokens, passwords, OTPs, and card-like numbers in stored log text. **Disable screenshots** blocks `screencap`. **Encrypt local exports** makes the JSON button write an encrypted file.

The ingest form on this page posts one sample to the active session so you can confirm the ingest path. It does not replace a device profile.
