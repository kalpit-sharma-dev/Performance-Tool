import type { DeviceCapabilityMatrix, DeviceInfo } from '../types';

export function parseKeyValueDump(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

export function parseIosDeviceList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[0-9A-Fa-f-]{8,}$/.test(line));
}

const IOS_CAPABILITIES: DeviceCapabilityMatrix = {
  deviceCpu: 'restricted',
  appCpu: 'unavailable',
  perCoreCpu: 'unavailable',
  dalvikHeap: 'unavailable',
  nativeHeap: 'unavailable',
  batteryDrainApp: 'unavailable',
  thermalState: 'restricted',
  frameJank: 'unavailable',
  anrDiagnostics: 'restricted',
  networkSpeed: 'unavailable',
};

export function deviceFromIosInfo(info: Record<string, string>, battery: Record<string, string>): DeviceInfo {
  const udid = info.UniqueDeviceID || info.UniqueChipID || 'ios-device';
  const batteryLevel = Number(battery.BatteryCurrentCapacity);
  return {
    deviceId: udid,
    manufacturer: 'Apple',
    model: info.DeviceName || info.ProductType || 'iPhone',
    osName: 'iOS',
    osVersion: info.ProductVersion || 'unknown',
    buildNumber: info.BuildVersion || '',
    securityPatch: '',
    hardwareModel: info.ProductType || info.HardwareModel || undefined,
    kernelVersion: info.KernelVersion || info.KernelRelease || undefined,
    cpuArchitecture: info.CPUArchitecture || 'arm64e',
    cpuCores: Number(info.ChipCPUCores) || 0,
    maxFreqGhz: 0,
    totalRamMb: 0,
    availableRamMb: 0,
    totalStorageGb: 0,
    usedStorageGb: 0,
    connectionMode: 'Apple Instruments / MetricKit',
    connected: true,
    batteryHealthPct: undefined,
    uptimeSeconds: undefined,
    capabilities: IOS_CAPABILITIES,
    ...(Number.isFinite(batteryLevel) ? {} : {}),
  };
}

export function iosBatteryPercent(battery: Record<string, string>): number | null {
  const level = Number(battery.BatteryCurrentCapacity);
  return Number.isFinite(level) ? level : null;
}

export const IOS_COLLECTION_LIMIT =
  'iPhone CPU, physical footprint, resident and anonymous memory, FPS, and thread stacks are read with pymobiledevice3 when Developer Mode is on. Battery comes from libimobiledevice. iOS does not report Android PSS or a Java heap. Missing metrics are left uncollected.';
