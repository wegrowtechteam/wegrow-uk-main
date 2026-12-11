import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getPriceCurrency, getProduct, priceInMinorUnits } from "@/lib/eshop/catalogue";
import { calculateDiscountMinor, validateCoupon } from "@/lib/eshop/coupons";
import { encryptPaymentPayload } from "@/lib/eshop/encryption";
import {
  createOrder,
  type BillingDetails,
  type OrderItem,
  updateOrderPaymentStatus,
} from "@/lib/eshop/ordersDb";
import {
  detectCardBrand as detectSupportedCardBrand,
  validateCardCvc,
  validateCardExpiry,
  validateCardNumber,
  validateEmail,
  validateNameField,
  validatePhoneOptional,
  validatePostcode,
  validateRequiredText,
} from "@/lib/eshop/validation";

export const dynamic = "force-dynamic";

const DEFAULT_PAYMENT_PHP_ENDPOINT = "https://pay.wegrowcampus.co.uk/payment/payment_process.php";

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

function formatCardBrandLabel(digits: string): string {
  const brand = detectSupportedCardBrand(digits);
  if (brand === "visa") return "Visa";
  if (brand === "mastercard") return "Mastercard";
  if (brand === "amex") return "American Express";
  return "Card";
}

function cleanString(value: unknown, maxLength = 200): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function attachOrderCookie(response: NextResponse, order: unknown) {
  try {
    const encoded = Buffer.from(JSON.stringify(order), "utf8").toString("base64url");
    if (encoded.length <= 3800) {
      response.cookies.set("wegrow_last_order", encoded, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24,
      });
    }
  } catch {
    // Ignore cookie serialization issues
  }
  return response;
}

export async function POST(request: NextRequest) {
  try {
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

  const validationError =
    validateNameField(billing.firstName) ||
    validateNameField(billing.lastName) ||
    validateRequiredText(billing.country) ||
    validateRequiredText(billing.streetAddress) ||
    validateRequiredText(billing.city) ||
    validateRequiredText(billing.state) ||
    validatePostcode(billing.postcode, billing.country) ||
    validatePhoneOptional(billing.phone ?? "") ||
    validateEmail(billing.email);

  if (validationError) {
    return NextResponse.json({ success: false, error: validationError }, { status: 400 });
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

  const cardError =
    validateCardNumber(cardDigits) ||
    validateCardExpiry(cardExpiry) ||
    validateCardCvc(cardCvc);

  if (cardError) {
    return NextResponse.json({ success: false, error: cardError }, { status: 400 });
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
      cardBrand: formatCardBrandLabel(cardDigits),
    },
  });

  const siteOrigin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || request.nextUrl.origin;
  const thankYouUrl = `${siteOrigin}/eshop/thank-you?orderId=${encodeURIComponent(order.orderId)}`;
  const callbackUrl = `${siteOrigin}/api/payment/callback`;

  const phpBaseUrl = process.env.PAYMENT_PHP_BASE_URL?.trim().replace(/\/$/, "");
  const phpEndpoint =
    process.env.PAYMENT_PHP_ENDPOINT?.trim() ||
    (phpBaseUrl ? `${phpBaseUrl}/payment/payment_process.php` : DEFAULT_PAYMENT_PHP_ENDPOINT);

  if (!phpEndpoint) {
    // Sandbox / demo mode when PAYMENT_PHP_ENDPOINT is explicitly disabled.
    const demoTxId = `DEMO-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const updatedOrder =
      (await updateOrderPaymentStatus(order.orderId, {
        status: "paid",
        transactionId: demoTxId,
        phpStatus: "demo_success",
        gatewayMessage: "Processed in Next.js sandbox mode (PAYMENT_PHP_ENDPOINT not configured).",
      })) ?? { ...order, status: "paid" as const, payment: { ...order.payment, transactionId: demoTxId } };

    return attachOrderCookie(
      NextResponse.json({
        success: true,
        orderId: order.orderId,
        status: "paid",
        transactionId: demoTxId,
        redirectUrl: `/eshop/thank-you?orderId=${encodeURIComponent(order.orderId)}`,
      }),
      updatedOrder,
    );
  }

  // Prepare AES-256-CBC encrypted payload for direct browser POST form submission
  // to the PHP file (https://pay.wegrowcampus.co.uk/payment/payment_process.php).
  const encryptedPayload = encryptPaymentPayload({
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
  });

  return attachOrderCookie(
    NextResponse.json({
      success: true,
      mode: "form_post",
      actionUrl: phpEndpoint,
      payload: encryptedPayload,
      orderId: order.orderId,
      status: "pending",
    }),
    order,
  );
  } catch (err) {
    console.error("[API Checkout] Unexpected error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Unexpected server error during checkout.",
      },
      { status: 500 },
    );
  }
}
