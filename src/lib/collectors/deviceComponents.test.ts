import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRadio,
  componentReadingsForSample,
  framesBelowRefresh,
  parseDisplayRefreshHz,
  parseGraphicsCounters,
  parseIosRadioText,
  parseSignalDbm,
  parseSensorService,
  parseThermalComponents,
} from './deviceComponents';

test('cellular generations stay on the radio the device named', () => {
  assert.equal(classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=2').networkType, '2G');
  assert.equal(classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=2').radioTechnology, 'EDGE');
  assert.equal(classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=20').networkType, '5G');
  assert.equal(classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=LTE').networkType, '4G');
  assert.equal(classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=6G').networkType, '6G');
  const unknown = classifyRadio('', 'mDataConnectionState=2\nmDataNetworkType=99');
  assert.equal(unknown.networkType, null);
  assert.equal(unknown.radioTechnology, 'type 99');
  assert.equal(classifyRadio('curState = CONNECTED\nLink speed: 144Mbps', 'mDataNetworkType=13').networkType, 'Wi-Fi');
  const wifiInfo = classifyRadio(
    'mWifiInfo SSID: "Lab", Supplicant state: COMPLETED, RSSI: -48, Link speed: 144Mbps',
    'mDataConnectionState=0'
  );
  assert.equal(wifiInfo.networkType, 'Wi-Fi');
  assert.equal(wifiInfo.networkSpeedMbps, 144);
  assert.equal(parseSignalDbm('mWifiInfo SSID: "Lab", RSSI: -48, Link speed: 144Mbps', 'mDataConnectionState=0', 'Wi-Fi'), -48);
  assert.equal(classifyRadio('', 'mDataConnectionState=0').networkType, 'Offline');
  assert.equal(parseSignalDbm('RSSI: -48', 'rssi=-90', 'Wi-Fi'), -48);
  assert.equal(parseSignalDbm('', 'mSignalStrength rsrp=-102 rssi=-81', '4G'), -102);
  assert.equal(parseSignalDbm('rssi=4', 'mDataNetworkType=13', '4G'), null);
});

test('iPhone syslog radio tokens map to the same generations', () => {
  assert.equal(parseIosRadioText('CTRadioAccessTechnologyNR').networkType, '5G');
  assert.equal(parseIosRadioText('CTRadioAccessTechnologyEdge').networkType, '2G');
  assert.equal(parseDisplayRefreshHz('{"refreshRate": 120}'), 120);
  assert.equal(framesBelowRefresh(90, 120), 30);
  assert.equal(framesBelowRefresh(null, 120), null);
});

test('thermal, sensor, and gpu lines become component readings', () => {
  const thermal = parseThermalComponents('Temperature{mValue=48.2, mType=CPU, mName=cpu-0, mStatus=0}');
  assert.equal(thermal[0].name, 'cpu-0');
  assert.equal(thermal[0].value, 48.2);
  const sensors = parseSensorService(`
Sensor List:
0000000001) name: LSM6DSO Accelerometer
	type: android.sensor.accelerometer
	minDelay: 2400 us
	power: 0.17 mA
Active sensors:
LSM6DSO Accelerometer (handle=0x00000001, connections=1)
	sampling_period=20000us, max_report_latency=0us
`);
  assert.equal(sensors.length, 1);
  assert.equal(sensors[0].active, true);
  assert.equal(sensors[0].periodUs, 20000);
  assert.equal(sensors[0].value, 50);
  assert.match(sensors[0].detail, /rated 0.17 mA/);
  const graphics = parseGraphicsCounters('{"deviceUtilizationPercent": 33, "frameTime": 14.5}');
  assert.equal(graphics.gpuPercent, 33);
  assert.equal(graphics.frameTimeMs, 14.5);
  const rows = componentReadingsForSample({
    thermal: 'Temperature{mValue=41, mType=SKIN, mName=skin, mStatus=0}',
    sensors: '',
    gfxinfo: '50th gpu percentile: 9ms',
    radio: classifyRadio('curState = CONNECTED\nLink speed: 80Mbps', ''),
  });
  assert.ok(rows.some((row) => row.group === 'thermal' && row.name === 'skin'));
  assert.ok(rows.some((row) => row.group === 'render' && row.value === 9));
  assert.ok(rows.some((row) => row.group === 'radio' && row.name === 'Wi-Fi' && row.value === 80));
});
