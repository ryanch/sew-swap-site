import { parsePhoneNumberFromString, isSupportedCountry, type CountryCode } from 'libphonenumber-js/max';

export type Phone = {
  /** E.164, like +14155550123. What we store. */
  e164: string;
  /** The country picked on the form, to prefill it next time. */
  country: string;
};

const CHECK = 'Please check your phone number. Include the area code.';

/**
 * Checks a phone number from the sign-up form: `{ country, number }`, where country is the ISO code
 * picked beside the number. A number typed with a leading + (or 00) uses its own country code instead.
 */
export function validatePhone(raw: unknown): { phone: Phone } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'Please enter your phone number.' };
  const { country, number } = raw as Record<string, unknown>;
  if (typeof number !== 'string' || !number.trim()) return { error: 'Please enter your phone number.' };
  if (number.length > 40) return { error: CHECK };
  const code = typeof country === 'string' ? country.trim().toUpperCase() : '';
  const fallback = isSupportedCountry(code) ? (code as CountryCode) : undefined;
  const typed = number.trim().replace(/^00(?=[1-9])/, '+');
  if (!fallback && !typed.startsWith('+')) return { error: 'Please choose the country for your phone number.' };
  const parsed = parsePhoneNumberFromString(typed, fallback);
  if (!parsed || !parsed.isValid()) return { error: CHECK };
  return { phone: { e164: parsed.number, country: parsed.country ?? fallback ?? '' } };
}

/** `+1 415 555 0123`, for people to read. Anything unparseable is shown as stored. */
export function formatPhone(e164: string | null | undefined): string | null {
  if (!e164) return null;
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

/** The number as you'd dial it in its own country, to prefill the form beside its country picker. */
export function nationalPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatNational() ?? e164;
}
