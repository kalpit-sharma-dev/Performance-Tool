import assert from 'node:assert/strict';
import test from 'node:test';
import { bytesToBase64, csvHasRows, encryptSessionJson } from './exporters';

test('base64 encoding keeps a payload larger than one function call', () => {
  const bytes = new Uint8Array(200_000);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 251;
  const encoded = bytesToBase64(bytes);
  assert.equal(encoded.length > 200_000, true);
  assert.equal(Buffer.from(encoded, 'base64').length, bytes.length);
});

test('a CSV counts as having data only when a row after the header has a value', () => {
  assert.equal(csvHasRows('screen,offset_ms\n'), false);
  assert.equal(csvHasRows('screen,offset_ms'), false);
  assert.equal(csvHasRows('screen,offset_ms\n,\n'), false);
  assert.equal(csvHasRows('screen,offset_ms\nLoginActivity,1200\n'), true);
  assert.equal(csvHasRows('message\n"line, with comma"\n'), true);
});

test('encrypting a large session does not overflow the call stack', async () => {
  const plain = JSON.stringify({ samples: Array.from({ length: 400 }, (_, index) => ({ index, cpu: index % 100, note: 'x'.repeat(200) })) });
  const encrypted = await encryptSessionJson(plain, 'test-pass');
  const parsed = JSON.parse(encrypted) as { ciphertextB64: string };
  assert.equal(parsed.ciphertextB64.length > 1000, true);
});
