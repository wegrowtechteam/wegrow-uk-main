import { NextRequest, NextResponse } from "next/server";
import { getOrderById, type OrderStatus, updateOrderPaymentStatus } from "@/lib/eshop/ordersDb";

export const dynamic = "force-dynamic";

function mapPhpStatus(rawStatus: string | undefined): OrderStatus {
  const normalized = (rawStatus ?? "").trim().toLowerCase();
  if (normalized === "paid" || normalized === "success" || normalized === "completed") {
    return "paid";
  }
  if (normalized === "cancelled" || normalized === "canceled") {
    return "cancelled";
  }
  if (normalized === "failed" || normalized === "declined" || normalized === "error") {
    return "failed";
  }
  return "pending";
}

export async function POST(request: NextRequest) {
  const configuredSecret = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
  if (configuredSecret) {
    const providedSecret = request.headers.get("x-wegrow-secret")?.trim();
    if (providedSecret !== configuredSecret) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
  }

  let body: {
    orderId?: string;
    status?: string;
    transactionId?: string;
    message?: string;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const orderId = body.orderId?.trim();
  if (!orderId) {
    return NextResponse.json({ success: false, error: "orderId is required" }, { status: 400 });
  }

  const existing = await getOrderById(orderId);
  if (!existing) {
    return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
  }

  const nextStatus = mapPhpStatus(body.status);
  const updated = await updateOrderPaymentStatus(orderId, {
    status: nextStatus,
    transactionId: body.transactionId,
    phpStatus: body.status,
    gatewayMessage: body.message,
  });

  return NextResponse.json({
    success: true,
    orderId: updated?.orderId,
    status: updated?.status,
  });
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const orderId = searchParams.get("orderId")?.trim() ?? "";
  const statusParam = searchParams.get("status")?.trim();
  const transactionId = searchParams.get("transactionId")?.trim() || searchParams.get("tx")?.trim();

  if (!orderId) {
    return NextResponse.redirect(new URL("/eshop/cart", request.url));
  }

  const existing = await getOrderById(orderId);
  if (existing && statusParam) {
    await updateOrderPaymentStatus(orderId, {
      status: mapPhpStatus(statusParam),
      transactionId: transactionId || undefined,
      phpStatus: statusParam,
    });
  }

  return NextResponse.redirect(
    new URL(`/eshop/thank-you?orderId=${encodeURIComponent(orderId)}`, request.url),
  );
}
