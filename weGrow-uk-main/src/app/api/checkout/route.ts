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

type PhpGatewayResult =
  | { kind: "redirect"; url: string }
  | { kind: "html"; html: string }
  | { kind: "json"; payload: Record<string, unknown>; statusCode: number }
  | { kind: "error"; message: string; statusCode: number };

async function submitToPhpGateway(
  phpEndpoint: string,
  encryptedPayload: string,
  forwardedFor: string | null,
): Promise<PhpGatewayResult> {
  try {
    const rawBearerToken = process.env.PAYMENT_PHP_BEARER_TOKEN?.trim() ?? "";
    const bearerToken = rawBearerToken.replace(/^Bearer\s+/i, "").trim();

    const phpRes = await fetch(phpEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/html;q=0.9, */*;q=0.8",
        ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
        ...(forwardedFor ? { "X-Forwarded-For": forwardedFor } : {}),
      },
      body: JSON.stringify({ payload: encryptedPayload }),
      redirect: "manual",
    });

    if (phpRes.status >= 300 && phpRes.status < 400) {
      const location = phpRes.headers.get("location")?.trim();
      if (location) {
        return { kind: "redirect", url: new URL(location, phpEndpoint).toString() };
      }
    }

    const rawText = await phpRes.text();
    const trimmed = rawText.trim();
    const contentType = phpRes.headers.get("content-type")?.toLowerCase() ?? "";

    if (contentType.includes("json") || trimmed.startsWith("{")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return {
            kind: "json",
            payload: parsed as Record<string, unknown>,
            statusCode: phpRes.status,
          };
        }
      } catch {
        // Fall through to HTML/error handling if body is not valid JSON
      }
    }

    if (!phpRes.ok) {
      return {
        kind: "error",
        message: "Payment service returned an unexpected error. Please try again.",
        statusCode: 502,
      };
    }

    const htmlWithBase = /<base\b/i.test(rawText)
      ? rawText
      : `<base href="${phpEndpoint}">${rawText}`;

    return { kind: "html", html: htmlWithBase };
  } catch (err) {
    console.error("[API Checkout] Failed to reach PHP payment endpoint:", err);
    return {
      kind: "error",
      message: "Unable to connect to the payment processor. Please try again.",
      statusCode: 502,
    };
  }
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

  // Send AES-256-CBC encrypted payload to the PHP payment endpoint server-side so
  // JSON errors (e.g. region/card errors) can be shown cleanly on the checkout page,
  // while 3DS redirects / HTML pages still navigate the browser to the gateway.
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

  const forwardedFor =
    request.headers.get("x-forwarded-for") ?? request.headers.get("x-real-ip");
  const gatewayResult = await submitToPhpGateway(phpEndpoint, encryptedPayload, forwardedFor);

  if (gatewayResult.kind === "redirect") {
    return attachOrderCookie(
      NextResponse.json({
        success: true,
        mode: "redirect",
        redirectUrl: gatewayResult.url,
        orderId: order.orderId,
        status: "pending",
      }),
      order,
    );
  }

  if (gatewayResult.kind === "html") {
    return attachOrderCookie(
      NextResponse.json({
        success: true,
        mode: "html",
        html: gatewayResult.html,
        orderId: order.orderId,
        status: "pending",
      }),
      order,
    );
  }

  if (gatewayResult.kind === "error") {
    await updateOrderPaymentStatus(order.orderId, {
      status: "failed",
      phpStatus: "gateway_error",
      gatewayMessage: gatewayResult.message,
    });
    return NextResponse.json(
      { success: false, error: gatewayResult.message, orderId: order.orderId },
      { status: gatewayResult.statusCode },
    );
  }

  const p = gatewayResult.payload;
  const code = typeof p.code === "number" ? p.code : Number(p.code);
  const rawStatus = typeof p.status === "string" ? p.status.trim().toLowerCase() : "";
  const gatewayMessage = typeof p.message === "string" ? p.message.trim() : "";
  const txId = (
    typeof p.transid === "string"
      ? p.transid
      : typeof p.transactionId === "string"
        ? p.transactionId
        : ""
  ).trim();
  const nextRedirect = (
    typeof p.redirectUrl === "string"
      ? p.redirectUrl
      : typeof p.paymentUrl === "string"
        ? p.paymentUrl
        : typeof p.url === "string"
          ? p.url
          : ""
  ).trim();

  const isErrorResponse =
    rawStatus === "error" ||
    rawStatus === "failed" ||
    rawStatus === "declined" ||
    p.success === false ||
    (!Number.isNaN(code) && code !== 0);

  if (isErrorResponse) {
    const errorMsg = gatewayMessage || "Your payment could not be processed. Please try again.";
    await updateOrderPaymentStatus(order.orderId, {
      status: "failed",
      phpStatus: rawStatus || "error",
      gatewayMessage: errorMsg,
    });
    return NextResponse.json(
      { success: false, error: errorMsg, orderId: order.orderId },
      { status: 400 },
    );
  }

  if (nextRedirect) {
    return attachOrderCookie(
      NextResponse.json({
        success: true,
        mode: "redirect",
        redirectUrl: nextRedirect,
        orderId: order.orderId,
        status: "pending",
      }),
      order,
    );
  }

  const paidOrder =
    (await updateOrderPaymentStatus(order.orderId, {
      status: "paid",
      transactionId: txId || undefined,
      phpStatus: rawStatus || "success",
      gatewayMessage: gatewayMessage || undefined,
    })) ?? {
      ...order,
      status: "paid" as const,
      payment: {
        ...order.payment,
        transactionId: txId || order.payment.transactionId,
        phpStatus: rawStatus || "success",
        gatewayMessage: gatewayMessage || undefined,
      },
    };

  const successRedirect = `/eshop/thank-you?orderId=${encodeURIComponent(order.orderId)}&status=paid${
    txId ? `&transactionId=${encodeURIComponent(txId)}` : ""
  }`;

  return attachOrderCookie(
    NextResponse.json({
      success: true,
      orderId: order.orderId,
      status: "paid",
      transactionId: txId || undefined,
      redirectUrl: successRedirect,
    }),
    paidOrder,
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
