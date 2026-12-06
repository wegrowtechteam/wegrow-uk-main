export type CardBrand = "visa" | "mastercard" | "amex" | "unknown";

export function detectCardBrand(rawNumber: string): CardBrand {
  const digits = rawNumber.replace(/\D/g, "");
  if (!digits) return "unknown";
  if (/^4/.test(digits)) return "visa";
  if (/^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)/.test(digits)) {
    return "mastercard";
  }
  if (/^3[47]/.test(digits)) return "amex";
  return "unknown";
}

export function passesLuhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function validateNameField(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "This field is required.";
  if (!/^[A-Za-z\s]+$/.test(trimmed)) {
    return "Invalid name. Only alphabets and spaces are allowed.";
  }
  return null;
}

export function validateRequiredText(value: string): string | null {
  return value.trim() ? null : "This field is required.";
}

export function validatePostcode(value: string, country: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "This field is required.";

  if (country === "IN" || country === "US") {
    if (!/^\d{4,10}$/.test(trimmed)) {
      return "Please enter a valid numeric postcode.";
    }
    return null;
  }

  if (!/^[A-Za-z0-9\s-]{3,12}$/.test(trimmed)) {
    return "Please enter a valid postcode.";
  }
  return null;
}

export function validatePhoneOptional(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\+?[\d\s()-]{7,18}$/.test(trimmed) || trimmed.replace(/\D/g, "").length < 7) {
    return "Please enter a valid phone number.";
  }
  return null;
}

export function validateEmail(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "This field is required.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return "Please enter a valid email address.";
  }
  return null;
}

export function validateCardNumber(rawNumber: string): string | null {
  const digits = rawNumber.replace(/\D/g, "");
  if (!digits) return "Enter a card number.";

  const brand = detectCardBrand(digits);
  if (brand === "amex") {
    return "American Express cards are not accepted.";
  }
  if (brand === "unknown") {
    return "This card type is not supported.";
  }
  if (digits.length < 16) {
    return "Your card number is incomplete.";
  }
  if (!passesLuhn(digits)) {
    return "Your card number is invalid.";
  }
  return null;
}

export function validateCardExpiry(rawExpiry: string): string | null {
  const trimmed = rawExpiry.trim();
  if (!trimmed) return "Your card's expiration date is incomplete.";

  const match = /^(\d{2})\/(\d{2})$/.exec(trimmed);
  if (!match) return "Your card's expiration date is incomplete.";

  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  if (month < 1 || month > 12) {
    return "Your card's expiration month is invalid.";
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  if (year < currentYear || (year === currentYear && month < currentMonth)) {
    return "Your card has expired.";
  }

  return null;
}

export function validateCardCvc(rawCvc: string): string | null {
  const digits = rawCvc.replace(/\D/g, "");
  if (!digits) return "Enter the security code.";
  if (digits.length < 3) return "Your security code is incomplete.";
  return null;
}
