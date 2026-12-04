export type CouponRule = {
  code: string;
  type: "percent" | "fixed";
  value: number; // percent (e.g. 10 = 10%) or minor units (e.g. 500 = £5.00)
  label: string;
};

const COUPONS: Record<string, CouponRule> = {
  WEGROW10: { code: "WEGROW10", type: "percent", value: 10, label: "10% off" },
  WEGROW20: { code: "WEGROW20", type: "percent", value: 20, label: "20% off" },
  SAVE5: { code: "SAVE5", type: "fixed", value: 500, label: "£5.00 off" },
};

export function validateCoupon(rawCode: string): CouponRule | null {
  const normalized = rawCode.trim().toUpperCase();
  if (!normalized) return null;
  return Object.hasOwn(COUPONS, normalized) ? COUPONS[normalized] : null;
}

export function calculateDiscountMinor(subtotalMinor: number, coupon: CouponRule | null): number {
  if (!coupon || subtotalMinor <= 0) return 0;
  if (coupon.type === "percent") {
    return Math.min(subtotalMinor, Math.round((subtotalMinor * coupon.value) / 100));
  }
  return Math.min(subtotalMinor, coupon.value);
}

const couponStorageKey = "wegrow-eshop-coupon";

export function readStoredCouponCode(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(couponStorageKey) ?? "";
  } catch {
    return "";
  }
}

export function writeStoredCouponCode(code: string) {
  if (typeof window === "undefined") return;
  try {
    if (code.trim()) {
      window.localStorage.setItem(couponStorageKey, code.trim().toUpperCase());
    } else {
      window.localStorage.removeItem(couponStorageKey);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}
