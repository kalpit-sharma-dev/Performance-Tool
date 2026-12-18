# Profiling

## Android over USB

1. Install platform-tools and confirm the binary:

   ```bash
   adb devices -l
   ```

   On Windows the command is `adb.exe`. The state must be `device`. `unauthorized` means the phone has not accepted the USB debugging prompt.

2. On the phone, enable Developer options and USB debugging. Accept the RSA prompt.

3. Start MPIDP (`npm run dev`) and open **Live Monitor**.

4. Click **Refresh devices**. Choose the phone. Click **Load apps** and pick the package, or type the package name.

5. Choose **Manual** or **Auto**. Check the authorization box. Click **Start device profile**.

**Manual** leaves the phone to you. **Auto** starts with the capture: the dashboard opens every page, times the render, opens each section tab, and clicks safe controls. On Android it also taps through the profiled app and skips pay, transfer, and password controls. Before the app is opened, and again while it is launching, the collector records app CPU, device CPU, app threads, device threads, PSS, and RSS. About every fifth sample it also asks `debuggerd` for thread stacks, when the phone allows that dump.

The collector samples on the selected interval (2s, 1s, or 250ms). Each sample shells out to `adb` for `dumpsys` and `/proc`. Deep mode waits on that round trip, so it will not always hit 250ms.

What each sample tries to read is listed in [metrics.md](metrics.md). Fields the dump does not contain stay null. They are shown as N/A or UNAVAIL.

**Screenshot** runs `adb exec-out screencap -p` and writes a PNG under `data/MobilePerformanceTool/sessions/<id>/attachments/`. The file is recorded on the session and shown on **UI, Logs & Crashes**. Settings can disable this. A session that is not an Android adb profile is refused, and no screenshot bookmark is stored.

**Perfetto** runs a short `perfetto` capture on the device and pulls a `.pftrace` into the same `attachments/` folder. The file is listed on **Perfetto Trace**. Open it in the Perfetto UI. MPIDP does not parse the binary trace into a flame graph and does not invent a timeline when the device is not connected.

**Views on a slow frame.** When a sample is janky or the screen took at least 1500 ms to show, the collector runs `uiautomator dump` and stores the resource ids and classes on that sample. The UI fix list uses those ids to say where on the screen to look. A dump is skipped when the same screen was dumped in the last 4 seconds.

**API latency** is read from logcat tags `OkHttp`, `okhttp.OkHttpClient`, `Volley`, `Cronet`, and `HttpURLConnection`, and from the same patterns if they appear in the warning buffer. A completed line must include a duration. The stored URL is origin plus path. Query strings are removed because they can carry tokens. Request and response bodies are never stored.

Many apps do not log HTTP. Those sessions keep UID upload and download bytes and an empty API table. An app that can see its own client can post one call:

```bash
curl -X POST http://localhost:3000/api/ingest \
  -H 'Content-Type: application/json' \
  -d '{"sessionId":"SESSION_ID","api":{"endpoint":"https://api.example/v1/accounts?token=secret","method":"GET","durationMs":342,"status":200}}'
```

The stored endpoint is `https://api.example/v1/accounts`.

Pause, resume, and stop are on **Live Monitor**. Stopping writes the session and ends the collector. Only one device collector runs at a time. Starting or resuming one pauses the other.

## iPhone

Install both toolchains. On Windows the libimobiledevice programs are `idevice_id.exe`, `ideviceinfo.exe`, `idevicesyslog.exe`, and `ideviceinstaller.exe`.

- libimobiledevice lists the phone, reads battery percent, temperature, and charging state, and samples `idevicesyslog` for the bundle id
- [pymobiledevice3](https://github.com/doronz88/pymobiledevice3) (`pip install pymobiledevice3`) reads the Instruments services Xcode uses: process CPU, physical footprint, thread count, disk bytes, power score, Core Animation FPS, per-process network bytes, the app list, a screenshot, and a stackshot

The phone needs Developer Mode. On iOS 17 and later, pymobiledevice3 also needs a mounted developer disk image and its tunnel. If a command fails, the session log keeps the tool's error and that metric stays empty.

What each sample stores when the command returned it:

- App CPU from `sysmon process single` `cpuUsage`
- App memory from `physFootprint`, plus resident, anonymous, compressed, private, shared, purgeable, wired, and virtual sizes when sysmon includes them
- Thread stacks from a stackshot about every fifth sample
- CPU, threads, footprint, and resident memory before the app is opened and again after launch
- Device CPU from `sysmon system`. When the snapshot includes `SystemCPUUsage.CPU_TotalLoad` and `EnabledCPUs`, device CPU is that total divided by the enabled core count. `PerCPUUsage` fills one used and free percent per core
- Display FPS from `developer dvt fps`. This is Core Animation for the screen. When device information also includes the refresh rate, jank is the frames below that refresh during the sample. Layout and draw times stay empty unless a graphics sample includes a frame time
- Upload and download KB/s after two network samples for the matched process
- Disk read and write totals from the process snapshot
- `powerScore` in the energy field when sysmon included it
- HTTP lines in syslog that include a URL and a duration. Query strings are removed
- Crash lines for that bundle id

**Load apps** uses `pymobiledevice3 apps list` or `ideviceinstaller`. The process match uses the bundle id and the app name from that list.

**Capture Screenshot** saves a PNG. **System Trace** saves a stackshot and, when the dump contains threads, fills the stack panel, hotspot table, and flame snapshot from it.

On macOS, if libimobiledevice is not installed, `xcrun devicectl list devices` can still show the phone. That list does not include battery or samples.

Start from **Live Monitor**: refresh, select the phone, choose or type the bundle id, authorize, **Start device profile**.

## Replay sample capture

**Replay sample capture** on **Live Monitor** does not talk to a phone. It feeds eight recorded Android dumps through `parseAndroidSample`, the same function a live `adb` sample uses. Use it to confirm the UI and the parser.

The first frame is 60 FPS, 18% app CPU, about 371 MB PSS, 0 janks, on `LoginActivity`, with frame P95 28 ms and 86 views when the meminfo fixture includes them. Later frames drop to about 22 FPS with jank, higher CPU, and a larger PSS. The replay does not include `Displayed` lines, so cold, warm, and hot start stay empty. It also does not include HTTP log lines, so the API table stays empty.

The session source is `capture-replay`.

## Sampling and overhead

| Mode | Requested interval |
|---|---|
| Low | 2 seconds |
| Standard | 1 second |
| Deep | 250 milliseconds |

The last sample’s duration is kept on the session. A slow `dumpsys` makes the real interval longer than the request. `dumpsys batterystats` runs about every fifth Android sample and uses a 2.5 second timeout so it does not stall every FPS reading.

## Authorization

**Start device profile** is refused until the authorization checkbox is checked. The HTTP start route requires `"authorizedConsent": true`.
