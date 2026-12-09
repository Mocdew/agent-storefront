// Customer contacts are free text: a phone number or an email address, typed
// by the customer on the booking form or passed on by an assistant. Cancelling
// with a confirmation code asks for the contact again as a second check, and
// people rarely type a phone number the same way twice.

/**
 * True when `given` names the same contact as `stored`: emails compare without
 * case, phone numbers by their digits, allowing a country code or a leading
 * trunk 0 on one side only ("+1 555-123-4567" and "(555) 123 4567").
 */
export function sameContact(stored: string, given: string): boolean {
  const a = stored.trim().toLowerCase();
  const b = given.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes("@") || b.includes("@")) return false;

  const digitsA = a.replace(/\D/g, "");
  const digitsB = b.replace(/\D/g, "");
  if (digitsA.length < 7 || digitsB.length < 7) return false;
  if (digitsA === digitsB) return true;

  const [shorter, longer] = digitsA.length < digitsB.length ? [digitsA, digitsB] : [digitsB, digitsA];
  const national = shorter.replace(/^0+/, ""); // "07700 900123" vs "+44 7700 900123"
  return national.length >= 8 && longer.length - national.length <= 3 && longer.endsWith(national);
}
