import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { postedDbQuery, postedHardware, postedJourney, postedSdk, postedSpan } from './ingestRecords';

describe('posted app records', () => {
  it('rejects a database row that has no duration', () => {
    const result = postedDbQuery({ engine: 'SQLite', operation: 'SELECT', target: 'accounts' }, 0);
    assert.equal(typeof result, 'string');
  });

  it('keeps a measured database row and masks a token in the target', () => {
    const result = postedDbQuery(
      { engine: 'Room', operation: 'SELECT', target: 'accounts token=abc123secret', durationMs: 12, rowsOrBytes: '4 rows' },
      1000
    );
    assert.equal(typeof result, 'object');
    if (typeof result === 'string') return;
    assert.equal(result.engine, 'Room');
    assert.equal(result.durationMs, 12);
    assert.equal(result.target.includes('abc123secret'), false);
    assert.equal(result.offsetMs, 1000);
  });

  it('leaves omitted journey splits null', () => {
    const result = postedJourney(
      { journeyName: 'Pay', stepName: 'Confirm', durationMs: 80, status: 'completed' },
      20
    );
    assert.equal(typeof result, 'object');
    if (typeof result === 'string') return;
    assert.equal(result.frontendMs, null);
    assert.equal(result.backendMs, null);
  });

  it('rejects an SDK row that omits its budget', () => {
    const result = postedSdk({
      sdkName: 'Payments',
      category: 'Telemetry',
      mode: 'Async',
      initDurationMs: 40,
      avgCallMs: 8,
      cpuPercent: 1,
      memoryMb: 4,
      mainThreadBlockMs: 2,
    });
    assert.equal(typeof result, 'string');
  });

  it('stores a hardware frequency only when it was sent', () => {
    const result = postedHardware({ subsystem: 'GPS', operation: 'fix', durationMs: 900 }, 5);
    assert.equal(typeof result, 'object');
    if (typeof result === 'string') return;
    assert.equal(result.frequencyPerMin, null);
    assert.equal(result.authorized, null);
  });

  it('rejects a span with an unknown service', () => {
    const result = postedSpan({ service: 'billing', operation: 'charge', durationMs: 10 });
    assert.equal(typeof result, 'string');
  });
});
