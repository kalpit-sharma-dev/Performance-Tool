import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function firstExisting(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** adb on PATH, or platform-tools under the Android SDK on macOS, Windows, and Linux. */
export function resolveAdb(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const fromEnv = env.ADB_PATH?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const binary = platform === 'win32' ? 'adb.exe' : 'adb';
  const roots = [
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Android', 'sdk') : '',
    platform === 'win32' ? path.join(env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : '',
    platform === 'linux' ? path.join(os.homedir(), 'Android', 'Sdk') : '',
  ].filter((root): root is string => Boolean(root));
  const found = firstExisting(roots.map((root) => path.join(root, 'platform-tools', binary)));
  return found ?? 'adb';
}

/** libimobiledevice binary, including the .exe name Windows builds use. */
export function resolveHostTool(name: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `${name}.exe` : name;
}
