# Install and run

## Common requirements

Install Node.js 22. Check it before installing packages:

```bash
node -v
```

The version line must start with `v22`.

From the project directory, install dependencies with the legacy peer flag. A plain `npm install` fails because Vite and esbuild declare a peer conflict.

```bash
npm install --legacy-peer-deps
```

Development serves the React UI through Vite and the API through Express on the same port:

```bash
npm run dev
```

Wait until the terminal prints:

```text
MPIDP server listening on http://localhost:3000
```

Open http://localhost:3000 in a browser. The first page is **Overview**. With no saved capture, the main area says to start a profile or replay a sample from **Live Monitor**.

Stop the server with Ctrl+C in that terminal.

Health check from another terminal:

```bash
curl http://localhost:3000/api/health
```

`"ok": true` means the process is listening. `sessionsCount` is the number of session folders on disk, including ones the dashboard hides.

`npm start` is the same server without the dev-only wording. It still uses `tsx` so TypeScript imports resolve. Do not run `node server.ts`.

Change the port by setting `PORT` before the command. The UI and the API both move to that port.

## macOS

```bash
node -v
npm install --legacy-peer-deps
npm run dev
```

Open http://localhost:3000. Stop with Ctrl+C.

Android platform-tools can be installed with Android Studio or as a standalone zip. The server looks for `adb` in this order:

1. `ADB_PATH`
2. `PATH`
3. `$ANDROID_HOME/platform-tools/adb`
4. `$ANDROID_SDK_ROOT/platform-tools/adb`
5. `~/Library/Android/sdk/platform-tools/adb`

Example when the binary is not on `PATH`:

```bash
export ADB_PATH="$HOME/Library/Android/sdk/platform-tools/adb"
npm run dev
```

iPhone discovery uses Homebrew libimobiledevice (`idevice_id`, `ideviceinfo`, and `idevicesyslog` when present). If those binaries are missing and Xcode is installed, the server falls back to `xcrun devicectl list devices` so the phone can still appear in **Refresh devices**. That fallback does not provide process CPU, memory, or FPS.

Production, after the UI has been built once:

```bash
npm run build
NODE_ENV=production npm start
```

`NODE_ENV=production` serves the files in `dist/` instead of the Vite middleware.

## Windows

Use PowerShell. Install Node.js 22 from the Node.js site, then:

```powershell
node -v
npm install --legacy-peer-deps
npm run dev
```

Open http://localhost:3000. Stop with Ctrl+C.

The server looks for `adb.exe` in this order:

1. `ADB_PATH`
2. `PATH`
3. `%ANDROID_HOME%\platform-tools\adb.exe`
4. `%ANDROID_SDK_ROOT%\platform-tools\adb.exe`
5. `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`

Example:

```powershell
$env:ADB_PATH = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
npm run dev
```

Child processes are started with `windowsHide` so `adb` does not open a console window. Command output is stripped of CR so Windows dumps still parse.

iPhone listing needs the Windows builds `idevice_id.exe` and `ideviceinfo.exe` on `PATH`. There is no `devicectl` fallback on Windows.

Production:

```powershell
npm run build
$env:NODE_ENV = "production"
npm start
```

`npm run clean` deletes `dist/` with Node, so it does not depend on `rm`.

## Linux

```bash
node -v
npm install --legacy-peer-deps
npm run dev
```

Open http://localhost:3000. Stop with Ctrl+C.

`adb` is resolved from `ADB_PATH`, then `PATH`, then `ANDROID_HOME` or `ANDROID_SDK_ROOT`, then `~/Android/Sdk/platform-tools/adb`.

Another port:

```bash
PORT=3001 npm run dev
```

Open http://localhost:3001.

Production:

```bash
npm run build
NODE_ENV=production npm start
```

## Tests

From the project directory on any of the three systems:

```bash
npm test
npm run lint
```

`npm test` runs the parser, analytics, HTTP-log, and SQLite index tests. `npm run lint` is `tsc --noEmit`.
