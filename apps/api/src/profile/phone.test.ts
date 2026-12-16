import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatPhone, nationalPhone, validatePhone } from './phone';

const ok = (country: string, number: string) => {
  const r = validatePhone({ country, number });
  assert.ok('phone' in r, `${country} ${number}: ${'error' in r ? r.error : ''}`);
  return r.phone;
};

test('US numbers with or without punctuation', () => {
  assert.deepEqual(ok('US', '(201) 555-0123'), { e164: '+12015550123', country: 'US' });
  assert.deepEqual(ok('us', '2015550123'), { e164: '+12015550123', country: 'US' });
  assert.deepEqual(ok('US', '+1 201.555.0123'), { e164: '+12015550123', country: 'US' });
});

test('Canadian and other international numbers', () => {
  assert.deepEqual(ok('CA', '613 555 0199'), { e164: '+16135550199', country: 'CA' });
  assert.deepEqual(ok('GB', '07400 123456'), { e164: '+447400123456', country: 'GB' });
  assert.deepEqual(ok('AU', '0412 345 678'), { e164: '+61412345678', country: 'AU' });
});

test('a leading + or 00 overrides the picked country', () => {
  assert.deepEqual(ok('US', '+44 7400 123456'), { e164: '+447400123456', country: 'GB' });
  assert.deepEqual(ok('US', '0044 7400 123456'), { e164: '+447400123456', country: 'GB' });
  assert.deepEqual(ok('', '+44 7400 123456'), { e164: '+447400123456', country: 'GB' });
});

test('refuses missing, junk and too-short numbers', () => {
  const err = (raw: unknown) => {
    const r = validatePhone(raw);
    assert.ok('error' in r, JSON.stringify(raw));
    return r.error;
  };
  assert.match(err(undefined), /enter your phone/);
  assert.match(err({ country: 'US', number: '  ' }), /enter your phone/);
  assert.match(err({ country: 'US', number: 'call me' }), /check your phone/);
  assert.match(err({ country: 'US', number: '555-0123' }), /check your phone/);
  assert.match(err({ country: 'US', number: '1'.repeat(41) }), /check your phone/);
  assert.match(err({ country: 'XX', number: '2015550123' }), /choose the country/);
  // A UK number typed against the US picker, without +44, isn't a US number.
  assert.match(err({ country: 'US', number: '07400 123456' }), /check your phone/);
});

test('formats for display and for prefill', () => {
  assert.equal(formatPhone('+12015550123'), '+1 201 555 0123');
  assert.equal(formatPhone('+447400123456'), '+44 7400 123456');
  assert.equal(formatPhone(null), null);
  assert.equal(nationalPhone('+12015550123'), '(201) 555-0123');
});
