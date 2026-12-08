import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nicProblem, normalizeNic, normalizePhone, optionalNic, optionalPhone, phoneProblem } from '../src/utils/validation.js';

test('Sri Lankan phone numbers are accepted in common formats and saved as 10 digits', () => {
  for (const v of ['0771234567', '077 123 4567', '077-123-4567', '+94771234567', '+94 77 123 4567', '94771234567', '0094771234567', '0112345678']) {
    assert.equal(phoneProblem(v), null, v);
  }
  assert.equal(normalizePhone('+94 77 123 4567'), '0771234567');
  assert.equal(normalizePhone('94771234567'), '0771234567');
  assert.equal(normalizePhone('0094771234567'), '0771234567');
  assert.equal(normalizePhone('077-123-4567'), '0771234567');
});

test('foreign numbers keep their country code', () => {
  assert.equal(phoneProblem('+971 50 123 4567'), null);
  assert.equal(normalizePhone('+971 50 123 4567'), '+971501234567');
  assert.equal(normalizePhone('00971501234567'), '+971501234567');
  assert.match(phoneProblem('+12345'), /International/);
});

test('bad phone numbers are rejected', () => {
  assert.match(phoneProblem('077123456'), /10 digits/);
  assert.match(phoneProblem('07712345678'), /10 digits/);
  assert.match(phoneProblem('7712345678'), /Start with 0/);
  assert.match(phoneProblem('077abc4567'), /digits only/);
  assert.match(phoneProblem('0012'), /International/);
  assert.equal(phoneProblem(''), null);
  assert.equal(phoneProblem(null), null);
});

test('old and new NIC numbers', () => {
  for (const v of ['901234567V', '901234567v', '905234567X', '199012345678', '1990 5123 4567', '200036601234']) {
    assert.equal(nicProblem(v), null, v);
  }
  assert.equal(normalizeNic('901234567v'), '901234567V');
  assert.equal(normalizeNic('1990 1234 5678'), '199012345678');
});

test('bad NIC numbers are rejected', () => {
  assert.match(nicProblem('901234567'), /old NIC/);
  assert.match(nicProblem('12345'), /old NIC/);
  assert.match(nicProblem('90123456AV'), /old NIC/);
  assert.match(nicProblem('903704567V'), /birth-day/); // day 370
  assert.match(nicProblem('900004567V'), /birth-day/); // day 0
  assert.match(nicProblem('189012345678'), /birth year/);
  assert.match(nicProblem(`${new Date().getFullYear() + 1}12345678`), /birth year/);
});

test('zod schemas normalise valid values and report bad ones', () => {
  assert.equal(optionalPhone.parse('+94 77 123 4567'), '0771234567');
  assert.equal(optionalPhone.parse(''), null);
  assert.equal(optionalPhone.parse(undefined), null);
  assert.equal(optionalPhone.safeParse('123').success, false);
  assert.equal(optionalNic.parse('901234567v'), '901234567V');
  assert.equal(optionalNic.parse(''), null);
  assert.equal(optionalNic.safeParse('901234567').success, false);
});
