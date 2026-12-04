"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, Minus, Plus, X } from "lucide-react";
import Button from "@/components/common/Button";
import { changeCartQuantity, removeCartItem, useCart } from "@/lib/eshop/cart";
import {
  formatPrice,
  getPriceCurrency,
  getProduct,
  priceInMinorUnits,
  productHref,
} from "@/lib/eshop/catalogue";
import {
  calculateDiscountMinor,
  readStoredCouponCode,
  validateCoupon,
  writeStoredCouponCode,
} from "@/lib/eshop/coupons";

const quantityButton =
  "inline-flex h-9 w-8 items-center justify-center text-slate-600 transition-colors hover:bg-slate-200/70 disabled:cursor-not-allowed disabled:opacity-40";

export default function BasketContents() {
  const cart = useCart();
  const [couponInput, setCouponInput] = useState("");
  const [appliedCode, setAppliedCode] = useState("");
  const [couponMessage, setCouponMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  useEffect(() => {
    const saved = readStoredCouponCode();
    if (saved && validateCoupon(saved)) {
      setCouponInput(saved);
      setAppliedCode(saved);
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
        <p className="mb-4 text-brand-textSecondary">Your basket is empty.</p>
        <Button href="/eshop">Browse products</Button>
      </div>
    );
  }

  const subtotals = new Map<string, number>();
  for (const { currency, lineTotal } of items) {
    subtotals.set(currency, (subtotals.get(currency) ?? 0) + lineTotal);
  }

  const primaryCurrency = items[0]?.currency ?? "GBP";
  const primarySubtotal = subtotals.get(primaryCurrency) ?? 0;
  const activeCoupon = appliedCode ? validateCoupon(appliedCode) : null;
  const discountMinor = calculateDiscountMinor(primarySubtotal, activeCoupon);
  const finalTotal = Math.max(0, primarySubtotal - discountMinor);

  function handleApplyCoupon(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = couponInput.trim().toUpperCase();
    if (!trimmed) {
      setAppliedCode("");
      writeStoredCouponCode("");
      setCouponMessage({ type: "error", text: "Please enter a coupon code." });
      return;
    }

    const valid = validateCoupon(trimmed);
    if (!valid) {
      setCouponMessage({
        type: "error",
        text: `Coupon "${trimmed}" is not valid. Try WEGROW10 or SAVE5.`,
      });
      return;
    }

    setAppliedCode(valid.code);
    setCouponInput(valid.code);
    writeStoredCouponCode(valid.code);
    setCouponMessage({ type: "success", text: `Coupon "${valid.code}" applied (${valid.label}).` });
  }

  function handleRemoveCoupon() {
    setAppliedCode("");
    setCouponInput("");
    writeStoredCouponCode("");
    setCouponMessage(null);
  }

  function handleUpdateCart() {
    setCartNotice("Cart updated.");
    window.setTimeout(() => setCartNotice(null), 2500);
  }

  const latestItemName = items[items.length - 1]?.product.name;

  return (
    <div className="space-y-8">
      {/* Top added-to-cart banner matching screenshot */}
      <div className="flex flex-col justify-between gap-4 rounded border border-slate-200 bg-white px-5 py-3.5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
            <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
          </span>
          <span>
            &ldquo;{latestItemName}&rdquo; has been added to your cart.
          </span>
        </div>
        <Button href="/eshop" size="sm" className="shrink-0 bg-[#FF9E3D] hover:bg-[#F08C28]">
          Continue shopping
        </Button>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Left: Cart items + Coupon */}
        <div>
          <ul className="divide-y divide-brand-border border-b border-brand-border">
            {items.map(({ product, quantity, lineTotal, currency }) => (
              <li
                key={product.id}
                className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  <Link
                    href={productHref(product.id)}
                    className="relative h-20 w-20 shrink-0 overflow-hidden rounded border border-slate-100 bg-slate-50"
                    aria-label={`View ${product.name}`}
                  >
                    <Image src={product.image} alt="" fill sizes="80px" className="object-contain p-1" />
                  </Link>
                  <div className="min-w-0">
                    <Link
                      href={productHref(product.id)}
                      className="block font-bold text-slate-900 hover:text-brand-navy hover:underline"
                    >
                      {product.name}
                    </Link>
                    {product.summary && (
                      <p className="mt-1 line-clamp-1 text-sm text-slate-500">{product.summary}</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-5 sm:justify-end">
                  <span className="text-sm font-medium tabular-nums text-slate-500">
                    {product.price}
                  </span>

                  <div className="flex flex-col items-center">
                    <span className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      QTY:
                    </span>
                    <div className="inline-flex items-center rounded bg-slate-100">
                      <button
                        type="button"
                        className={quantityButton}
                        disabled={quantity === 1}
                        aria-label={`Decrease quantity for ${product.name}`}
                        onClick={() => changeCartQuantity(product.id, -1)}
                      >
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <output
                        className="min-w-8 text-center text-sm font-semibold text-slate-900"
                        aria-label={`Quantity for ${product.name}`}
                      >
                        {quantity}
                      </output>
                      <button
                        type="button"
                        className={quantityButton}
                        aria-label={`Increase quantity for ${product.name}`}
                        onClick={() => changeCartQuantity(product.id, 1)}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <p className="min-w-20 text-right font-bold tabular-nums text-slate-900">
                    {formatPrice(lineTotal, currency)}
                  </p>

                  <button
                    type="button"
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-300 text-white transition-colors hover:bg-slate-500"
                    aria-label={`Remove ${product.name} from basket`}
                    onClick={() => removeCartItem(product.id)}
                  >
                    <X className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {/* Coupon Code & Update Cart row */}
          <form onSubmit={handleApplyCoupon} className="mt-6">
            <label
              htmlFor="coupon-code"
              className="mb-2.5 block text-sm font-bold text-slate-900"
            >
              Coupon Code:
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="coupon-code"
                type="text"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                placeholder="Code here"
                className="h-11 w-full rounded bg-slate-100 px-4 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-blue sm:w-64"
              />
              <button
                type="submit"
                className="h-11 rounded bg-[#FF9E3D] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#F08C28]"
              >
                Apply coupon
              </button>
              <button
                type="button"
                onClick={handleUpdateCart}
                className="h-11 rounded bg-[#FF9E3D] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#F08C28]"
              >
                Update cart
              </button>
            </div>
            {couponMessage && (
              <p
                className={`mt-2 text-sm ${
                  couponMessage.type === "success" ? "text-emerald-700" : "text-red-600"
                }`}
              >
                {couponMessage.text}
              </p>
            )}
            {cartNotice && <p className="mt-2 text-sm text-emerald-700">{cartNotice}</p>}
          </form>
        </div>

        {/* Right: Cart totals card */}
        <aside className="rounded bg-[#F7F7F7] p-6 sm:p-7">
          <h2 className="text-xl font-bold text-slate-900">Cart totals</h2>
          <div className="mt-5 space-y-3 border-b border-slate-200 pb-4 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold text-slate-600">Subtotal</span>
              <output
                className="text-right font-medium tabular-nums text-slate-700"
                aria-label="Basket subtotal"
              >
                {Array.from(subtotals, ([currency, amount]) => (
                  <span key={currency} className="block">
                    {formatPrice(amount, currency)}
                  </span>
                ))}
              </output>
            </div>

            {activeCoupon && discountMinor > 0 && (
              <div className="flex items-center justify-between gap-3 text-emerald-700">
                <span className="flex items-center gap-2 font-medium">
                  Coupon ({activeCoupon.code})
                  <button
                    type="button"
                    onClick={handleRemoveCoupon}
                    className="text-xs underline hover:text-emerald-900"
                  >
                    Remove
                  </button>
                </span>
                <span className="tabular-nums">-{formatPrice(discountMinor, primaryCurrency)}</span>
              </div>
            )}
          </div>

          <div className="my-4 flex items-center justify-between gap-3">
            <span className="text-sm font-bold text-slate-900">Total</span>
            <output
              className="text-right text-base font-bold tabular-nums text-slate-900"
              aria-label="Basket total"
            >
              {formatPrice(finalTotal, primaryCurrency)}
            </output>
          </div>

          <Link
            href="/eshop/checkout"
            className="mt-2 inline-flex h-12 w-full items-center justify-center rounded bg-[#FF9E3D] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#F08C28]"
          >
            Proceed to checkout
          </Link>
        </aside>
      </div>
    </div>
  );
}
