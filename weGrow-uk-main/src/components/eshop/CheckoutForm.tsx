"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CreditCard, Loader2, ShieldCheck } from "lucide-react";
import Button from "@/components/common/Button";
import { clearCart, useCart } from "@/lib/eshop/cart";
import {
  formatPrice,
  getPriceCurrency,
  getProduct,
  priceInMinorUnits,
} from "@/lib/eshop/catalogue";
import {
  calculateDiscountMinor,
  readStoredCouponCode,
  validateCoupon,
  writeStoredCouponCode,
} from "@/lib/eshop/coupons";

const COUNTRIES = [
  { code: "UK", label: "United Kingdom (UK)" },
  { code: "US", label: "United States (US)" },
  { code: "IN", label: "India" },
  { code: "CA", label: "Canada" },
  { code: "AU", label: "Australia" },
  { code: "DE", label: "Germany" },
  { code: "FR", label: "France" },
  { code: "IE", label: "Ireland" },
  { code: "SG", label: "Singapore" },
  { code: "AE", label: "United Arab Emirates" },
];

const STATES_BY_COUNTRY: Record<string, string[]> = {
  US: [
    "Alabama",
    "Alaska",
    "Arizona",
    "California",
    "Colorado",
    "Florida",
    "Georgia",
    "Illinois",
    "Massachusetts",
    "New Jersey",
    "New York",
    "North Carolina",
    "Ohio",
    "Pennsylvania",
    "Texas",
    "Virginia",
    "Washington",
  ],
  UK: [
    "Greater London",
    "West Midlands",
    "Greater Manchester",
    "West Yorkshire",
    "Kent",
    "Essex",
    "Surrey",
    "Hampshire",
    "Lancashire",
    "Scotland",
    "Wales",
    "Northern Ireland",
  ],
  IN: [
    "Andhra Pradesh",
    "Delhi",
    "Gujarat",
    "Karnataka",
    "Kerala",
    "Maharashtra",
    "Punjab",
    "Rajasthan",
    "Tamil Nadu",
    "Telangana",
    "Uttar Pradesh",
    "West Bengal",
  ],
};

function formatCardNumber(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

function formatExpiry(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

const inputBase =
  "h-12 w-full rounded bg-[#EEF2F7] px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-blue";

const labelBase = "mb-1.5 block text-xs font-bold text-slate-800";

export default function CheckoutForm() {
  const router = useRouter();
  const cart = useCart();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [country, setCountry] = useState("UK");
  const [streetAddress, setStreetAddress] = useState("");
  const [apartment, setApartment] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("Greater London");
  const [postcode, setPostcode] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [cardNumber, setCardNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [cvc, setCvc] = useState("");
  const [humanVerified, setHumanVerified] = useState(false);

  const [couponCode, setCouponCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const saved = readStoredCouponCode();
    if (saved && validateCoupon(saved)) {
      setCouponCode(saved);
    }
  }, []);

  const items = Object.entries(cart).flatMap(([id, quantity]) => {
    const product = getProduct(id);
    return product
      ? [
          {
            product,
            quantity,
            lineTotal: priceInMinorUnits(product.price) * quantity,
            currency: getPriceCurrency(product.price),
          },
        ]
      : [];
  });

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-brand-border bg-white p-8 text-center">
        <h2 className="mb-2 text-xl font-bold text-brand-navy">Your basket is empty</h2>
        <p className="mb-5 text-sm text-brand-textSecondary">
          Add a product from the e-shop before proceeding to checkout.
        </p>
        <Button href="/eshop">Browse products</Button>
      </div>
    );
  }

  const primaryCurrency = items[0]?.currency ?? "GBP";
  const subtotalMinor = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const activeCoupon = couponCode ? validateCoupon(couponCode) : null;
  const discountMinor = calculateDiscountMinor(subtotalMinor, activeCoupon);
  const totalMinor = Math.max(0, subtotalMinor - discountMinor);

  const stateOptions = STATES_BY_COUNTRY[country];

  function handleCountryChange(nextCountry: string) {
    setCountry(nextCountry);
    const nextStates = STATES_BY_COUNTRY[nextCountry];
    if (nextStates && nextStates.length > 0) {
      setState(nextStates[0]);
    } else {
      setState("");
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage(null);

    if (!acceptedTerms) {
      setErrorMessage("Please agree to the Terms and Conditions and Privacy Policy.");
      return;
    }

    if (!humanVerified) {
      setErrorMessage("Please confirm that you are not a robot.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          billing: {
            firstName,
            lastName,
            country,
            streetAddress,
            apartment,
            city,
            state,
            postcode,
            phone,
            email,
          },
          items: items.map(({ product, quantity }) => ({
            productId: product.id,
            quantity,
          })),
          couponCode: activeCoupon?.code ?? undefined,
          card: {
            number: cardNumber,
            expiry: expiryDate,
            cvc,
          },
          acceptedTerms,
          humanVerified,
        }),
      });

      const data = (await response.json()) as {
        success?: boolean;
        orderId?: string;
        redirectUrl?: string;
        error?: string;
      };

      if (!response.ok || !data.success) {
        setErrorMessage(data.error || "Unable to process your order. Please try again.");
        setSubmitting(false);
        return;
      }

      clearCart();
      writeStoredCouponCode("");

      if (data.redirectUrl) {
        if (/^https?:\/\//i.test(data.redirectUrl)) {
          window.location.href = data.redirectUrl;
        } else {
          router.push(data.redirectUrl);
        }
        return;
      }

      router.push(`/eshop/thank-you?orderId=${encodeURIComponent(data.orderId ?? "")}`);
    } catch {
      setErrorMessage("Network error while submitting your order. Please try again.");
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_27rem]">
      {/* Left column: Billing details */}
      <div>
        <div className="mb-6 flex items-center justify-between gap-4">
          <h2 className="text-xl font-bold text-slate-900">Billing details</h2>
          <Link
            href="/eshop/cart"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition-colors hover:text-brand-navy"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Cart
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
          <div>
            <label htmlFor="billing-first-name" className={labelBase}>
              First name <span className="text-red-500">*</span>
            </label>
            <input
              id="billing-first-name"
              name="firstName"
              type="text"
              required
              autoComplete="given-name"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className={inputBase}
            />
          </div>

          <div>
            <label htmlFor="billing-last-name" className={labelBase}>
              Last name <span className="text-red-500">*</span>
            </label>
            <input
              id="billing-last-name"
              name="lastName"
              type="text"
              required
              autoComplete="family-name"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className={inputBase}
            />
          </div>

          <div>
            <label htmlFor="billing-country" className={labelBase}>
              Country / Region <span className="text-red-500">*</span>
            </label>
            <select
              id="billing-country"
              name="country"
              required
              autoComplete="country"
              value={country}
              onChange={(e) => handleCountryChange(e.target.value)}
              className={inputBase}
            >
              {COUNTRIES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="billing-street" className={labelBase}>
              Street address <span className="text-red-500">*</span>
            </label>
            <input
              id="billing-street"
              name="streetAddress"
              type="text"
              required
              autoComplete="address-line1"
              placeholder="House number and street name"
              value={streetAddress}
              onChange={(e) => setStreetAddress(e.target.value)}
              className={inputBase}
            />
          </div>

          <div className="sm:self-end">
            <label htmlFor="billing-apartment" className="sr-only">
              Apartment, suite, unit, etc. (optional)
            </label>
            <input
              id="billing-apartment"
              name="apartment"
              type="text"
              autoComplete="address-line2"
              placeholder="Apartment, suite, unit, etc. (optional)"
              value={apartment}
              onChange={(e) => setApartment(e.target.value)}
              className={inputBase}
            />
          </div>

          <div>
            <label htmlFor="billing-city" className={labelBase}>
              Town / City <span className="text-red-500">*</span>
            </label>
            <input
              id="billing-city"
              name="city"
              type="text"
              required
              autoComplete="address-level2"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className={inputBase}
            />
          </div>

          <div>
            <label htmlFor="billing-state" className={labelBase}>
              State / County <span className="text-red-500">*</span>
            </label>
            {stateOptions ? (
              <select
                id="billing-state"
                name="state"
                required
                autoComplete="address-level1"
                value={state}
                onChange={(e) => setState(e.target.value)}
                className={inputBase}
              >
                {stateOptions.map((region) => (
                  <option key={region} value={region}>
                    {region}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="billing-state"
                name="state"
                type="text"
                required
                autoComplete="address-level1"
                value={state}
                onChange={(e) => setState(e.target.value)}
                className={inputBase}
              />
            )}
          </div>

          <div>
            <label htmlFor="billing-postcode" className={labelBase}>
              Postcode / ZIP <span className="text-red-500">*</span>
            </label>
            <input
              id="billing-postcode"
              name="postcode"
              type="text"
              required
              autoComplete="postal-code"
              value={postcode}
              onChange={(e) => setPostcode(e.target.value)}
              className={inputBase}
            />
          </div>

          <div>
            <label htmlFor="billing-phone" className={labelBase}>
              Phone <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <input
              id="billing-phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={inputBase}
            />
          </div>

          <div>
            <label htmlFor="billing-email" className={labelBase}>
              Email address <span className="text-red-500">*</span>
            </label>
            <input
              id="billing-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputBase}
            />
          </div>
        </div>

        {/* Additional information */}
        <div className="mt-8">
          <h3 className="mb-3 text-base font-bold text-slate-900">Additional information</h3>
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-blue focus:ring-brand-blue"
            />
            <span className="font-semibold leading-relaxed">
              I have read and agree to the website{" "}
              <Link
                href="/terms-and-conditions"
                target="_blank"
                className="text-[#FF9E3D] underline hover:text-[#E06F00]"
              >
                Terms and Conditions
              </Link>{" "}
              and{" "}
              <Link
                href="/privacy-policy"
                target="_blank"
                className="text-[#FF9E3D] underline hover:text-[#E06F00]"
              >
                Privacy Policy
              </Link>
              . <span className="text-red-500">*</span>
            </span>
          </label>
        </div>
      </div>

      {/* Right column: Your order + Card Payment */}
      <aside className="rounded bg-[#F7F7F7] p-6 sm:p-7">
        <h2 className="text-xl font-bold text-slate-900">Your order</h2>

        <div className="mt-5 border-b border-slate-200 pb-2 text-xs font-semibold text-slate-500">
          <div className="flex items-center justify-between">
            <span>Product</span>
            <span>Subtotal</span>
          </div>
        </div>

        <ul className="divide-y divide-slate-200 border-b border-slate-200 text-sm">
          {items.map(({ product, quantity, lineTotal, currency }) => (
            <li key={product.id} className="flex items-start justify-between gap-4 py-3.5">
              <span className="font-semibold text-slate-900">
                {product.name}{" "}
                <span className="font-normal text-slate-500">&times; {quantity}</span>
              </span>
              <span className="shrink-0 tabular-nums text-slate-700">
                {formatPrice(lineTotal, currency)}
              </span>
            </li>
          ))}
        </ul>

        <div className="space-y-3 border-b border-slate-200 py-3.5 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-slate-600">Subtotal</span>
            <span className="tabular-nums text-slate-700">
              {formatPrice(subtotalMinor, primaryCurrency)}
            </span>
          </div>

          {activeCoupon && discountMinor > 0 && (
            <div className="flex items-center justify-between text-emerald-700">
              <span>Discount ({activeCoupon.code})</span>
              <span className="tabular-nums">-{formatPrice(discountMinor, primaryCurrency)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between py-4 text-sm font-bold text-slate-900">
          <span>Total</span>
          <span className="text-base tabular-nums">
            {formatPrice(totalMinor, primaryCurrency)}
          </span>
        </div>

        {/* Card Payment Box */}
        <div className="mt-1 rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-900">
                <span className="h-2 w-2 rounded-full bg-slate-900" />
              </span>
              <CreditCard className="h-5 w-5 text-slate-800" aria-hidden="true" />
              <span className="text-sm font-bold text-slate-900">Card Payment</span>
            </div>

            {/* Visa & Mastercard badges */}
            <div className="flex items-center gap-1.5" aria-label="Visa and Mastercard accepted">
              <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-extrabold italic tracking-tight text-[#1A1F71]">
                VISA
              </span>
              <span className="inline-flex items-center" aria-hidden="true">
                <span className="h-4 w-4 rounded-full bg-[#EB001B]" />
                <span className="-ml-1.5 h-4 w-4 rounded-full bg-[#F79E1B]/90" />
              </span>
            </div>
          </div>

          <p className="mt-3 text-xs text-slate-500">
            Pay securely using your card ( Visa, MasterCard)
          </p>

          <div className="mt-4 space-y-3.5">
            <div>
              <label htmlFor="card-number" className={labelBase}>
                Card number
              </label>
              <input
                id="card-number"
                name="cardNumber"
                type="text"
                inputMode="numeric"
                autoComplete="cc-number"
                required
                placeholder="1234 5678 9012 3456"
                value={cardNumber}
                onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                className="h-11 w-full rounded border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-blue focus:outline-none focus:ring-1 focus:ring-brand-blue"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="card-expiry" className={labelBase}>
                  Expiry date
                </label>
                <input
                  id="card-expiry"
                  name="cardExpiry"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  required
                  placeholder="MM/YY"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(formatExpiry(e.target.value))}
                  className="h-11 w-full rounded border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-blue focus:outline-none focus:ring-1 focus:ring-brand-blue"
                />
              </div>

              <div>
                <label htmlFor="card-cvc" className={labelBase}>
                  CVC / CVV
                </label>
                <input
                  id="card-cvc"
                  name="cardCvc"
                  type="password"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  required
                  maxLength={4}
                  placeholder="3 digits"
                  value={cvc}
                  onChange={(e) => setCvc(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  className="h-11 w-full rounded border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-blue focus:outline-none focus:ring-1 focus:ring-brand-blue"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Human verification box matching screenshot */}
        <div className="mt-5 flex items-center justify-between rounded border border-slate-300 bg-[#F9F9F9] px-4 py-3">
          <label className="flex cursor-pointer items-center gap-3 text-xs font-medium text-slate-700">
            <button
              type="button"
              role="checkbox"
              aria-checked={humanVerified}
              onClick={() => setHumanVerified((prev) => !prev)}
              className={`flex h-6 w-6 items-center justify-center rounded border transition-colors ${
                humanVerified
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "border-slate-400 bg-white text-transparent hover:border-slate-600"
              }`}
            >
              <Check className="h-4 w-4 stroke-[3]" aria-hidden="true" />
            </button>
            <span>I&apos;m not a robot</span>
          </label>

          <div className="flex flex-col items-center text-[9px] text-slate-500">
            <ShieldCheck className="h-6 w-6 text-[#1A73E8]" aria-hidden="true" />
            <span>Verification</span>
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
          >
            {errorMessage}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded bg-[#FF9E3D] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#F08C28] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Processing payment...
            </>
          ) : (
            "Place order"
          )}
        </button>
      </aside>
    </form>
  );
}
