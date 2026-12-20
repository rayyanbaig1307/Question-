// ---------------------------------------------------------------------------
// The amount box on "Send coins": what was typed, and whether it can be sent.
// Plain code with no server calls, so it is easy to test. The server checks every amount again.
// ---------------------------------------------------------------------------

// The longest number that can be typed (9 digits – far more coins than anyone has).
export const AMOUNT_MAX_DIGITS = 9;

export type AmountProblem = 'empty' | 'not_a_number' | 'too_small' | 'too_many';

export type AmountCheck = {
  // The whole number of coins, or null when the text isn't one.
  coins: number | null;
  // Why it can't be sent, or null when it can.
  problem: AmountProblem | null;
};

// Checks what was typed. Rules: a whole number, at least 1, at most your balance (there is no other limit).
// `balance` is null while it's still loading – then only the server checks whether you have enough.
export function checkAmount(text: string, balance: number | null): AmountCheck {
  const typed = text.trim();
  if (typed === '') return { coins: null, problem: 'empty' };
  // Only the digits 0–9: no letters, no minus, no dots or commas.
  if (!/^[0-9]+$/.test(typed) || typed.length > AMOUNT_MAX_DIGITS) return { coins: null, problem: 'not_a_number' };
  const coins = Number(typed);
  if (coins < 1) return { coins, problem: 'too_small' };
  if (balance !== null && coins > balance) return { coins, problem: 'too_many' };
  return { coins, problem: null };
}

// The amount after one more key on the number pad. `key` is a digit, or 'back' to rub out the last one.
// Never starts with a 0 and never gets longer than AMOUNT_MAX_DIGITS.
export function pressAmountKey(text: string, key: string): string {
  if (key === 'back') return text.slice(0, -1);
  if (!/^[0-9]$/.test(key)) return text;
  if (text === '' || text === '0') return key === '0' ? '' : key;
  return text.length >= AMOUNT_MAX_DIGITS ? text : text + key;
}

// "All": everything you have, as text for the amount box ('' when you have nothing, or it's still loading).
export function allAmount(balance: number | null): string {
  return balance !== null && balance >= 1 ? String(Math.trunc(balance)) : '';
}

// Plain words for a problem with the amount (null = nothing to say yet).
export function amountProblemText(problem: AmountProblem | null, balance: number | null): string | null {
  if (problem === 'not_a_number') return 'Use whole numbers only.';
  if (problem === 'too_small') return 'Send at least 1 coin.';
  if (problem === 'too_many') {
    if (balance !== null && balance < 1) return "You don't have any coins yet.";
    return `That's more than you have${balance === null ? '' : ` (${balance === 1 ? '1 coin' : `${String(Math.trunc(balance)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} coins`})`}.`;
  }
  return null;
}
