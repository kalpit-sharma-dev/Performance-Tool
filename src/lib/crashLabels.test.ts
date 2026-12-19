import assert from 'node:assert/strict';
import test from 'node:test';
import { crashEmptyMessage, crashSymbolicationLabel } from './crashLabels';
import type { LogEntry } from './types';

function log(module: string, message: string): LogEntry {
  return {
    id: `${module}-${message}`,
    timestamp: '2026-12-19T00:00:00.000Z',
    offsetMs: 0,
    level: 'WARN',
    module,
    message,
    threadId: 'collector',
    traceId: 'SESSION_TEST',
    sessionId: 'SESSION_TEST',
    masked: false,
  };
}

test('an empty crash list does not claim the session was crash-free', () => {
  assert.equal(
    crashEmptyMessage({ crashes: [], logs: [log('logcat', 'warning from the app')] }),
    'No exceptions or ANRs were recorded in this session.'
  );
  assert.equal(
    crashEmptyMessage({
      crashes: [],
      logs: [log('Collector', 'logcat could not be read')],
    }),
    'Crash logs were not collected.'
  );
  assert.equal(
    crashEmptyMessage({
      crashes: [],
      logs: [log('Collector', 'idevicesyslog could not be read')],
    }),
    'Crash logs were not collected.'
  );
});

test('an unsymbolicated crash says the raw stack was kept', () => {
  assert.equal(crashSymbolicationLabel({ symbolicated: false }), 'Raw stack. Mapping was not applied.');
  assert.equal(crashSymbolicationLabel({ symbolicated: true, symbolFile: 'mapping.txt' }), 'Symbolicated (mapping.txt)');
});
