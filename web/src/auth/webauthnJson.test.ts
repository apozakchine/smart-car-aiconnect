import assert from 'node:assert/strict';
import { test } from 'node:test';
import { b64uToBytes, bytesToB64u, creationOptions, requestOptions } from './webauthnJson.ts';

test('base64url round trips bytes, including ones that need - and _', () => {
  const bytes = Uint8Array.from([0xfb, 0xff, 0xfe, 0x00, 0x10, 0x3e, 0x3f]);
  const text = bytesToB64u(bytes);
  assert.ok(!/[+/=]/.test(text));
  assert.deepEqual([...b64uToBytes(text)], [...bytes]);
});

test('empty input is empty bytes', () => {
  assert.equal(b64uToBytes('').length, 0);
  assert.equal(bytesToB64u(new Uint8Array()), '');
});

test('request options decode the challenge and the allowed credential ids', () => {
  const options = requestOptions({
    challenge: bytesToB64u(Uint8Array.from([1, 2, 3])),
    allowCredentials: [{ id: bytesToB64u(Uint8Array.from([9, 8])), type: 'public-key', transports: ['internal'] }],
  });
  assert.deepEqual([...(options.challenge as Uint8Array)], [1, 2, 3]);
  assert.deepEqual([...(options.allowCredentials?.[0]?.id as Uint8Array)], [9, 8]);
  assert.deepEqual(options.allowCredentials?.[0]?.transports, ['internal']);
});

test('creation options decode the user id', () => {
  const options = creationOptions({
    challenge: bytesToB64u(Uint8Array.from([5])),
    rp: { name: 'x', id: 'localhost' },
    user: { id: bytesToB64u(new TextEncoder().encode('abc')), name: 'n', displayName: 'd' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  });
  assert.equal(new TextDecoder().decode(options.user.id as Uint8Array), 'abc');
});
