import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { indexSession } from '../sessionIndex.ts';
import type { SessionData } from '../types.ts';
import { parseHttpExchanges, parseOsStateLines, sanitizeEndpoint } from './httpCalls.ts';

test('okhttp request and response pair into one latency record', () => {
  const log = [
    '12-18 08:01:02.100  100  200 D OkHttp: --> GET https://api.bank.example/v1/accounts?token=secret',
    '12-18 08:01:02.440  100  200 D OkHttp: <-- 200 https://api.bank.example/v1/accounts?token=secret (342ms, 120-byte body)',
  ].join('\n');
  const calls = parseHttpExchanges(log);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].endpoint, 'https://api.bank.example/v1/accounts');
  assert.equal(calls[0].status, 200);
  assert.equal(calls[0].durationMs, 342);
  assert.equal(calls[0].resBytes, 120);
  assert.equal(calls[0].endpoint.includes('token'), false);
});

test('okhttp response without a repeated url uses the open request', () => {
  const log = [
    '--> POST https://api.bank.example/login (18-byte body)',
    '<-- 401 Unauthorized (88ms)',
  ].join('\n');
  const calls = parseHttpExchanges(log);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].endpoint, 'https://api.bank.example/login');
  assert.equal(calls[0].status, 401);
  assert.equal(calls[0].durationMs, 88);
  assert.equal(calls[0].reqBytes, 18);
  assert.equal(calls[0].failureReason, 'HTTP 401');
});

test('volley and cronet lines keep duration and drop the query', () => {
  const log = [
    'D Volley: HTTP response for request=<[ POST ] https://api.bank.example/pay?otp=1234 0x1> [lifetime=1500], [size=40], [rc=201]',
    'I CronetUrlRequest: onSucceeded method=GET url=https://cdn.example/config status=200 durationMs=64',
    'D HttpURLConnection: GET https://api.bank.example/health took 21ms status=204',
  ].join('\n');
  const calls = parseHttpExchanges(log);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].endpoint, 'https://api.bank.example/pay');
  assert.equal(calls[0].durationMs, 1500);
  assert.equal(calls[0].status, 201);
  assert.equal(calls[0].resBytes, 40);
  assert.equal(calls[1].durationMs, 64);
  assert.equal(calls[2].status, 204);
});

test('a request that never completed is not stored as a call', () => {
  assert.equal(parseHttpExchanges('--> GET https://api.bank.example/slow').length, 0);
});

test('sanitizeEndpoint strips userinfo and the query', () => {
  assert.equal(
    sanitizeEndpoint('https://user:secret@api.example/path?access_token=abc'),
    'https://api.example/path'
  );
});

test('sqlite index stores the call that was logged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mpidp-index-'));
  const dbPath = path.join(dir, 'index.sqlite');
  const session = {
    sessionId: 'SESSION_TEST',
    application: { packageName: 'com.example.app' },
    startTime: '2026-12-18T00:00:00.000Z',
    status: 'completed',
    collectionSource: 'adb',
    metrics: [],
    apis: [
      {
        id: 'API_1',
        method: 'GET',
        endpoint: 'https://api.example/health',
        durationMs: 21,
        status: 204,
        offsetMs: 1000,
      },
    ],
  } as unknown as SessionData;
  indexSession(dbPath, session);
  const db = new DatabaseSync(dbPath);
  const row = db.prepare('SELECT method, endpoint, duration_ms, status FROM api_calls WHERE session_id = ?').get('SESSION_TEST') as {
    method: string;
    endpoint: string;
    duration_ms: number;
    status: number;
  };
  db.close();
  assert.equal(row.method, 'GET');
  assert.equal(row.endpoint, 'https://api.example/health');
  assert.equal(row.duration_ms, 21);
  assert.equal(row.status, 204);
});

test('os lines become screen and network events', () => {
  const events = parseOsStateLines(
    [
      'PowerManagerService: Going to sleep due to power button',
      'ConnectivityService: Switching to new default network for WIFI',
    ].join('\n')
  );
  assert.deepEqual(
    events.map((event) => event.type),
    ['SCREEN_LOCK', 'NETWORK_CHANGE']
  );
  assert.equal(events[1].detail, 'Default network changed to Wi-Fi');
});
