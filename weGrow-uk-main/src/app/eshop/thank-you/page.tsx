import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AlertCircle, CheckCircle2, Clock } from "lucide-react";
import Button from "@/components/common/Button";
import Container from "@/components/common/Container";
import ThankYouActions from "@/components/eshop/ThankYouActions";
import { formatPrice } from "@/lib/eshop/catalogue";
import {
  getOrderById,
  type OrderRecord,
  type OrderStatus,
  updateOrderPaymentStatus,
  upsertOrder,
} from "@/lib/eshop/ordersDb";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Order Confirmation",
  robots: { index: false, follow: true },
};

type ThankYouParams = Promise<{
  orderId?: string;
  status?: string;
  tx?: string;
  transactionId?: string;
}>;

function mapReturnedStatus(rawStatus: string | undefined): OrderStatus | null {
  const normalized = (rawStatus ?? "").trim().toLowerCase();
  if (normalized === "paid" || normalized === "success" || normalized === "completed") {
    return "paid";
  }
  if (normalized === "failed" || normalized === "declined" || normalized === "error") {
    return "failed";
  }
  if (normalized === "cancelled" || normalized === "canceled") {
    return "cancelled";
  }
  return null;
}

export default async function ThankYouPage({ searchParams }: { searchParams: ThankYouParams }) {
  const params = await searchParams;
  const orderId = params.orderId?.trim() ?? "";

  let order = orderId ? await getOrderById(orderId) : null;

  // Fallback to the HTTP-only cookie when running on serverless platforms (e.g. Vercel)
  // where /tmp is not shared across container instances.
  if (!order && orderId) {
    try {
      const cookieStore = await cookies();
      const rawCookie = cookieStore.get("wegrow_last_order")?.value;
      if (rawCookie) {
        const parsed = JSON.parse(
          Buffer.from(rawCookie, "base64url").toString("utf8"),
        ) as OrderRecord;
        if (parsed?.orderId === orderId) {
          order = parsed;
        }
      }
    } catch {
      // Ignore invalid cookie
    }
  }

  // If the PHP payment page redirected directly back here with a status query parameter,
  // sync it to the Next.js database so the order record stays up to date.
  if (order && params.status) {
    const mapped = mapReturnedStatus(params.status);
    if (mapped && mapped !== order.status) {
      const txId = params.transactionId?.trim() || params.tx?.trim();
      const updated = await updateOrderPaymentStatus(order.orderId, {
        status: mapped,
        transactionId: txId,
        phpStatus: params.status,
      });
      if (updated) {
        order = updated;
      } else {
        order = await upsertOrder({
          ...order,
          status: mapped,
          updatedAt: new Date().toISOString(),
          payment: {
            ...order.payment,
            transactionId: txId || order.payment.transactionId,
            phpStatus: params.status,
          },
        });
      }
    }
  }

  if (!order) {
    return (
      <Container className="pb-16 pt-10 sm:pt-14">
        <div className="mx-auto max-w-2xl rounded-2xl border border-brand-border bg-white p-8 text-center">
          <AlertCircle className="mx-auto mb-3 h-10 w-10 text-amber-500" aria-hidden="true" />
          <h1 className="text-2xl font-extrabold text-brand-navy">Order not found</h1>
          <p className="mt-2 text-sm text-brand-textSecondary">
            We couldn&apos;t locate that order reference. If you just completed payment, please check
            your email confirmation or contact support.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Button href="/eshop">Return to E-shop</Button>
          </div>
        </div>
      </Container>
    );
  }

  const isPaid = order.status === "paid";
  const isFailed = order.status === "failed" || order.status === "cancelled";

  const formattedDate = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(order.createdAt));

  return (
    <Container className="pb-16 pt-8 sm:pt-12">
      <div className="mx-auto max-w-4xl">
        {/* Status Banner */}
        <div
          className={`rounded-xl border p-6 sm:p-8 ${
            isPaid
              ? "border-emerald-200 bg-emerald-50/70"
              : isFailed
                ? "border-red-200 bg-red-50/70"
                : "border-amber-200 bg-amber-50/70"
          }`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            {isPaid ? (
              <CheckCircle2 className="h-9 w-9 shrink-0 text-emerald-600" aria-hidden="true" />
            ) : isFailed ? (
              <AlertCircle className="h-9 w-9 shrink-0 text-red-600" aria-hidden="true" />
            ) : (
              <Clock className="h-9 w-9 shrink-0 text-amber-600" aria-hidden="true" />
            )}
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
                {isPaid
                  ? "Thank you. Your order has been received."
                  : isFailed
                    ? "Payment was not completed."
                    : "Your order is awaiting payment confirmation."}
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                {isPaid
                  ? `A confirmation for order ${order.orderNumber} has been recorded for ${order.billing.email}.`
                  : isFailed
                    ? order.payment.gatewayMessage ||
                      "Your card was not charged. You can return to checkout to try again."
                    : "We are waiting for confirmation from the payment processor."}
              </p>
            </div>
          </div>
        </div>

        {/* Order Overview Strip */}
        <dl className="mt-6 grid grid-cols-2 gap-4 rounded-xl border border-brand-border bg-white p-5 sm:grid-cols-5">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Order number
            </dt>
            <dd className="mt-1 text-sm font-bold text-slate-900">{order.orderNumber}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Date</dt>
            <dd className="mt-1 text-sm font-semibold text-slate-800">{formattedDate}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Email</dt>
            <dd className="mt-1 truncate text-sm font-semibold text-slate-800">
              {order.billing.email}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-slate-900">
              {formatPrice(order.totalMinor, order.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Payment method
            </dt>
            <dd className="mt-1 text-sm font-semibold text-slate-800">
              {order.payment.cardBrand} &bull;&bull;&bull;&bull; {order.payment.cardLast4}
            </dd>
          </div>
        </dl>

        {/* Order Details & Billing Address */}
        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          {/* Order Details Table */}
          <section className="rounded-xl border border-brand-border bg-white p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-brand-navy">Order details</h2>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                  isPaid
                    ? "bg-emerald-100 text-emerald-800"
                    : isFailed
                      ? "bg-red-100 text-red-800"
                      : "bg-amber-100 text-amber-800"
                }`}
              >
                {order.status}
              </span>
            </div>

            <div className="border-b border-slate-200 pb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <div className="flex justify-between">
                <span>Product</span>
                <span>Total</span>
              </div>
            </div>

            <ul className="divide-y divide-slate-200 text-sm">
              {order.items.map((item) => (
                <li key={item.productId} className="flex items-center justify-between gap-4 py-3.5">
                  <span className="font-semibold text-slate-900">
                    {item.name}{" "}
                    <span className="font-normal text-slate-500">&times; {item.quantity}</span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-slate-800">
                    {formatPrice(item.lineTotalMinor, item.currency)}
                  </span>
                </li>
              ))}
            </ul>

            <div className="mt-2 space-y-2.5 border-t border-slate-200 pt-3.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="tabular-nums">
                  {formatPrice(order.subtotalMinor, order.currency)}
                </span>
              </div>

              {order.discountMinor > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount {order.couponCode ? `(${order.couponCode})` : ""}</span>
                  <span className="tabular-nums">
                    -{formatPrice(order.discountMinor, order.currency)}
                  </span>
                </div>
              )}

              <div className="flex justify-between border-t border-slate-200 pt-3 text-base font-bold text-slate-900">
                <span>Total</span>
                <span className="tabular-nums">
                  {formatPrice(order.totalMinor, order.currency)}
                </span>
              </div>
            </div>

            {order.payment.transactionId && (
              <p className="mt-4 text-xs text-slate-500">
                Transaction ID:{" "}
                <span className="font-mono font-medium text-slate-700">
                  {order.payment.transactionId}
                </span>
              </p>
            )}
          </section>

          {/* Billing Address */}
          <section className="rounded-xl border border-brand-border bg-[#F7F7F7] p-6">
            <h2 className="mb-4 text-lg font-extrabold text-brand-navy">Billing address</h2>
            <address className="space-y-1 text-sm not-italic leading-relaxed text-slate-700">
              <p className="font-bold text-slate-900">
                {order.billing.firstName} {order.billing.lastName}
              </p>
              <p>{order.billing.streetAddress}</p>
              {order.billing.apartment && <p>{order.billing.apartment}</p>}
              <p>
                {order.billing.city}, {order.billing.state} {order.billing.postcode}
              </p>
              <p>{order.billing.country}</p>
              {order.billing.phone && <p className="pt-2">{order.billing.phone}</p>}
              <p>{order.billing.email}</p>
            </address>
          </section>
        </div>

        <ThankYouActions isPaid={isPaid} />
      </div>
    </Container>
  );
}
