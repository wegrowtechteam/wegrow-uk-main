import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getPriceCurrency, getProduct, priceInMinorUnits } from "@/lib/eshop/catalogue";
import { calculateDiscountMinor, validateCoupon } from "@/lib/eshop/coupons";
import {
  createOrder,
  type BillingDetails,
  type OrderItem,
  updateOrderPaymentStatus,
} from "@/lib/eshop/ordersDb";

export const dynamic = "force-dynamic";

type CheckoutRequestBody = {
  billing?: Partial<BillingDetails>;
  items?: Array<{ productId?: string; quantity?: number }>;
  couponCode?: string;
  card?: {
    number?: string;
    expiry?: string;
    cvc?: string;
  };
  acceptedTerms?: boolean;
  humanVerified?: boolean;
};

function detectCardBrand(digits: string): string {
  if (/^4/.test(digits)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(digits)) return "Mastercard";
  if (/^3[47]/.test(digits)) return "American Express";
  return "Card";
}

function isValidExpiry(expiry: string): boolean {
  const match = /^(\d{2})\s*\/\s*(\d{2})$/.exec(expiry.trim());
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  if (month < 1 || month > 12) return false;

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  return year > currentYear || (year === currentYear && month >= currentMonth);
}

function cleanString(value: unknown, maxLength = 200): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export async function POST(request: NextRequest) {
  let body: CheckoutRequestBody;
  try {
    body = (await request.json()) as CheckoutRequestBody;
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request payload." }, { status: 400 });
  }

  const billingInput = body.billing ?? {};
  const billing: BillingDetails = {
    firstName: cleanString(billingInput.firstName, 80),
    lastName: cleanString(billingInput.lastName, 80),
    country: cleanString(billingInput.country, 80),
    streetAddress: cleanString(billingInput.streetAddress, 160),
    apartment: cleanString(billingInput.apartment, 120),
    city: cleanString(billingInput.city, 80),
    state: cleanString(billingInput.state, 80),
    postcode: cleanString(billingInput.postcode, 30),
    phone: cleanString(billingInput.phone, 40),
    email: cleanString(billingInput.email, 160),
  };

  if (
    !billing.firstName ||
    !billing.lastName ||
    !billing.country ||
    !billing.streetAddress ||
    !billing.city ||
    !billing.state ||
    !billing.postcode ||
    !billing.email
  ) {
    return NextResponse.json(
      { success: false, error: "Please complete all required billing details." },
      { status: 400 },
    );
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billing.email)) {
    return NextResponse.json(
      { success: false, error: "Please enter a valid email address." },
      { status: 400 },
    );
  }

  if (!body.acceptedTerms) {
    return NextResponse.json(
      { success: false, error: "You must agree to the Terms and Conditions and Privacy Policy." },
      { status: 400 },
    );
  }

  if (!body.humanVerified) {
    return NextResponse.json(
      { success: false, error: "Please complete the human verification check." },
      { status: 400 },
    );
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    return NextResponse.json(
      { success: false, error: "Your basket is empty." },
      { status: 400 },
    );
  }

  const orderItems: OrderItem[] = [];
  for (const entry of rawItems) {
    const productId = cleanString(entry.productId, 120);
    const quantity = Number(entry.quantity);
    const product = getProduct(productId);
    if (!product || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) {
      return NextResponse.json(
        { success: false, error: "One or more items in your basket are invalid." },
        { status: 400 },
      );
    }
    const unitPriceMinor = priceInMinorUnits(product.price);
    const currency = getPriceCurrency(product.price);
    orderItems.push({
      productId: product.id,
      name: product.name,
      unitPriceMinor,
      quantity,
      lineTotalMinor: unitPriceMinor * quantity,
      currency,
    });
  }

  const subtotalMinor = orderItems.reduce((sum, item) => sum + item.lineTotalMinor, 0);
  const currency = orderItems[0]?.currency ?? "GBP";
  const appliedCoupon = body.couponCode ? validateCoupon(body.couponCode) : null;
  const discountMinor = calculateDiscountMinor(subtotalMinor, appliedCoupon);
  const totalMinor = Math.max(0, subtotalMinor - discountMinor);

  const cardDigits = cleanString(body.card?.number, 32).replace(/\D/g, "");
  const cardExpiry = cleanString(body.card?.expiry, 10);
  const cardCvc = cleanString(body.card?.cvc, 6).replace(/\D/g, "");

  if (cardDigits.length < 13 || cardDigits.length > 19) {
    return NextResponse.json(
      { success: false, error: "Please enter a valid card number." },
      { status: 400 },
    );
  }

  if (!isValidExpiry(cardExpiry)) {
    return NextResponse.json(
      { success: false, error: "Please enter a valid card expiry date (MM/YY)." },
      { status: 400 },
    );
  }

  if (cardCvc.length < 3 || cardCvc.length > 4) {
    return NextResponse.json(
      { success: false, error: "Please enter a valid 3 or 4 digit CVC/CVV." },
      { status: 400 },
    );
  }

  // Persist order in Next.js database before contacting the PHP payment processor.
  // Never store full card numbers or CVC in the database.
  const order = await createOrder({
    status: "pending",
    billing,
    items: orderItems,
    couponCode: appliedCoupon?.code,
    discountMinor,
    subtotalMinor,
    totalMinor,
    currency,
    payment: {
      method: "card",
      cardLast4: cardDigits.slice(-4),
      cardBrand: detectCardBrand(cardDigits),
    },
  });

  const siteOrigin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || request.nextUrl.origin;
  const thankYouUrl = `${siteOrigin}/eshop/thank-you?orderId=${encodeURIComponent(order.orderId)}`;
  const callbackUrl = `${siteOrigin}/api/payment/callback`;

  const phpEndpoint = process.env.PAYMENT_PHP_ENDPOINT?.trim();

  if (!phpEndpoint) {
    // Sandbox / demo mode when PAYMENT_PHP_ENDPOINT is not configured yet.
    const demoTxId = `DEMO-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    await updateOrderPaymentStatus(order.orderId, {
      status: "paid",
      transactionId: demoTxId,
      phpStatus: "demo_success",
      gatewayMessage: "Processed in Next.js sandbox mode (PAYMENT_PHP_ENDPOINT not configured).",
    });

    return NextResponse.json({
      success: true,
      orderId: order.orderId,
      status: "paid",
      transactionId: demoTxId,
      redirectUrl: `/eshop/thank-you?orderId=${encodeURIComponent(order.orderId)}`,
    });
  }

  // Forward collected order + payment details to the WordPress / PHP payment processor.
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (process.env.PAYMENT_WEBHOOK_SECRET) {
      headers["X-WeGrow-Secret"] = process.env.PAYMENT_WEBHOOK_SECRET;
    }

    const phpResponse = await fetch(phpEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        amount: (order.totalMinor / 100).toFixed(2),
        amountMinor: order.totalMinor,
        currency: order.currency,
        billing: order.billing,
        items: order.items,
        couponCode: order.couponCode ?? null,
        discountMinor: order.discountMinor,
        card: {
          number: cardDigits,
          expiry: cardExpiry,
          cvc: cardCvc,
        },
        returnUrl: thankYouUrl,
        callbackUrl,
      }),
      cache: "no-store",
    });

    const phpData = (await phpResponse.json().catch(() => ({}))) as {
      success?: boolean;
      status?: string;
      transactionId?: string;
      redirectUrl?: string;
      message?: string;
      error?: string;
    };

    const normalizedStatus = (phpData.status ?? "").toLowerCase();
    const isPaid =
      phpResponse.ok &&
      (phpData.success === true ||
        normalizedStatus === "paid" ||
        normalizedStatus === "success" ||
        normalizedStatus === "completed");

    if (phpData.redirectUrl) {
      return NextResponse.json({
        success: true,
        orderId: order.orderId,
        status: isPaid ? "paid" : "pending",
        redirectUrl: phpData.redirectUrl,
      });
    }

    if (isPaid) {
      const txId =
        phpData.transactionId || `PHP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      await updateOrderPaymentStatus(order.orderId, {
        status: "paid",
        transactionId: txId,
        phpStatus: phpData.status ?? "success",
        gatewayMessage: phpData.message,
      });

      return NextResponse.json({
        success: true,
        orderId: order.orderId,
        status: "paid",
        transactionId: txId,
        redirectUrl: `/eshop/thank-you?orderId=${encodeURIComponent(order.orderId)}`,
      });
    }

    const failureMessage =
      phpData.message || phpData.error || "Payment could not be completed. Please check your card details.";
    await updateOrderPaymentStatus(order.orderId, {
      status: "failed",
      transactionId: phpData.transactionId,
      phpStatus: phpData.status ?? `http_${phpResponse.status}`,
      gatewayMessage: failureMessage,
    });

    return NextResponse.json(
      { success: false, orderId: order.orderId, error: failureMessage },
      { status: 402 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to reach payment processor.";
    await updateOrderPaymentStatus(order.orderId, {
      status: "failed",
      phpStatus: "network_error",
      gatewayMessage: message,
    });

    return NextResponse.json(
      {
        success: false,
        orderId: order.orderId,
        error: "Unable to connect to the payment processor. Please try again.",
      },
      { status: 502 },
    );
  }
}
