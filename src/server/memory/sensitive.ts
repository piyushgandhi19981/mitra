import { containsSecret } from "../security/redact";

/**
 * Finds information that must never be remembered silently. Secrets are refused outright;
 * private details can be saved, but only by the user and with a warning.
 */

export type Sensitivity = "none" | "private" | "secret";

const PRIVATE = [
  /\b(aadhaar|aadhar|pan (card|number)|passport|voter id|driving licen[cs]e|ssn|social security)\b/i,
  /\b[A-Z]{5}\d{4}[A-Z]\b/, // Indian PAN
  /\b(bank account|account number|ifsc|upi id|salary|income|loan|debt|credit score)\b/i,
  /\b(diagnos(ed|is)|disease|illness|medication|medicine|depress(ed|ion)|anxiety|cancer|diabet(es|ic)|hiv|pregnan(t|cy)|therapy|disability|allerg(y|ic))\b/i,
  /\b(religion|caste|sexual|gay|lesbian|bisexual|transgender|political party|voted for)\b/i,
  // JavaScript's \b only knows Latin letters, so Hindi words need their own word start.
  /(?<![\p{L}\p{M}])(बीमारी|बीमार|दवा|गर्भवती|मधुमेह|वेतन|तनख़?्वाह|कर्ज़?|बैंक खाता|आधार|जाति|धर्म)/u,
];

const SECRET_NAME = "(?<![\\p{L}\\p{M}])(password|passcode|pin|otp|cvv|secret key|private key|पासवर्ड|पिन|ओटीपी)";
const SECRET = [
  new RegExp(`${SECRET_NAME}\\s*(is|=|:|hai|है)\\s*\\S+`, "iu"),
  // Hindi and Hinglish put the verb last: "mera password tiger99 hai".
  new RegExp(`${SECRET_NAME}\\s+\\S+\\s+(hai|है)(?![\\p{L}\\p{M}])`, "iu"),
];

export function sensitivityOf(text: string): Sensitivity {
  if (containsSecret(text) || SECRET.some((pattern) => pattern.test(text)) || hasCardNumber(text) || hasAadhaar(text)) return "secret";
  return PRIVATE.some((pattern) => pattern.test(text)) ? "private" : "none";
}

function hasCardNumber(text: string): boolean {
  return [...text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)].some(([match]) => luhn(match.replace(/\D/g, "")));
}

function luhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

const hasAadhaar = (text: string) => /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b(?![ -]?\d)/.test(text) && /aadhaa?r|आधार|uid/i.test(text);
