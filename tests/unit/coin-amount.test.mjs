import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// 🪙 The amount box on "Send coins" (src/lib/coinAmount.ts): what can be typed and what can be sent.
// Rules: a whole number, at least 1, at most your balance. There is no other limit.
const amount = loadLibrary('coinAmount');

it('nothing typed can not be sent, and there is nothing to complain about yet', () => {
  expect(amount.checkAmount('', 100)).toEqual({ coins: null, problem: 'empty' });
  expect(amount.checkAmount('   ', 100)).toEqual({ coins: null, problem: 'empty' });
  expect(amount.amountProblemText('empty', 100)).toBe(null);
});

it('0 can not be sent', () => {
  expect(amount.checkAmount('0', 100)).toEqual({ coins: 0, problem: 'too_small' });
  expect(amount.checkAmount('000', 100).problem).toBe('too_small');
  expect(amount.amountProblemText('too_small', 100)).toBe('Send at least 1 coin.');
});

it('letters, minus, dots, commas and very long numbers are not amounts', () => {
  for (const typed of ['abc', '12a', '-5', '1.5', '1,000', '1e3', '１２', '1234567890']) {
    expect(amount.checkAmount(typed, 1_000_000), typed).toEqual({ coins: null, problem: 'not_a_number' });
  }
  expect(amount.amountProblemText('not_a_number', 100)).toBe('Use whole numbers only.');
});

it('1 up to everything you have can be sent; one more than that can not', () => {
  expect(amount.checkAmount('1', 100)).toEqual({ coins: 1, problem: null });
  expect(amount.checkAmount(' 100 ', 100)).toEqual({ coins: 100, problem: null });
  expect(amount.checkAmount('101', 100)).toEqual({ coins: 101, problem: 'too_many' });
  expect(amount.checkAmount('1', 0).problem).toBe('too_many');
  expect(amount.checkAmount('1', -40).problem).toBe('too_many');
  // No daily limit or other top: a big amount is fine when you have it.
  expect(amount.checkAmount('999999999', 999_999_999).problem).toBe(null);
});

it('while the balance is still loading only the server checks whether you have enough', () => {
  expect(amount.checkAmount('500', null)).toEqual({ coins: 500, problem: null });
});

it('the words for "more than you have"', () => {
  expect(amount.amountProblemText('too_many', 1250)).toBe("That's more than you have (1,250 coins).");
  expect(amount.amountProblemText('too_many', 1)).toBe("That's more than you have (1 coin).");
  expect(amount.amountProblemText('too_many', 0)).toBe("You don't have any coins yet.");
  expect(amount.amountProblemText('too_many', null)).toBe("That's more than you have.");
  expect(amount.amountProblemText(null, 100)).toBe(null);
});

it('"All" is everything you have, and nothing when you have none or it is still loading', () => {
  expect(amount.allAmount(1250)).toBe('1250');
  expect(amount.allAmount(1)).toBe('1');
  expect(amount.allAmount(0)).toBe('');
  expect(amount.allAmount(-40)).toBe('');
  expect(amount.allAmount(null)).toBe('');
  expect(amount.checkAmount(amount.allAmount(1250), 1250)).toEqual({ coins: 1250, problem: null });
});

it('the number pad: digits only, no leading zero, 9 digits at most, and back rubs one out', () => {
  expect(amount.pressAmountKey('', '0')).toBe('');
  expect(amount.pressAmountKey('', '5')).toBe('5');
  expect(amount.pressAmountKey('5', '0')).toBe('50');
  expect(amount.pressAmountKey('0', '7')).toBe('7');
  expect(amount.pressAmountKey('50', 'back')).toBe('5');
  expect(amount.pressAmountKey('', 'back')).toBe('');
  expect(amount.pressAmountKey('5', 'a')).toBe('5');
  expect(amount.pressAmountKey('5', '.')).toBe('5');
  expect(amount.pressAmountKey('123456789', '1')).toBe('123456789');
});
