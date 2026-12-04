import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type OrderStatus = "pending" | "paid" | "failed" | "cancelled";

export type BillingDetails = {
  firstName: string;
  lastName: string;
  country: string;
  streetAddress: string;
  apartment?: string;
  city: string;
  state: string;
  postcode: string;
  phone?: string;
  email: string;
};

export type OrderItem = {
  productId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
  currency: string;
};

export type PaymentRecord = {
  method: "card";
  cardLast4: string;
  cardBrand: string;
  transactionId?: string;
  phpStatus?: string;
  gatewayMessage?: string;
};

export type OrderRecord = {
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  billing: BillingDetails;
  items: OrderItem[];
  couponCode?: string;
  discountMinor: number;
  subtotalMinor: number;
  totalMinor: number;
  currency: string;
  payment: PaymentRecord;
};

const DATA_DIR = path.join(process.cwd(), "data");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");

let writeQueue: Promise<void> = Promise.resolve();

async function readAllOrders(): Promise<OrderRecord[]> {
  try {
    const raw = await fs.readFile(ORDERS_FILE, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OrderRecord[]) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

async function writeAllOrders(orders: OrderRecord[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempFile = path.join(
    DATA_DIR,
    `orders.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`,
  );
  await fs.writeFile(tempFile, JSON.stringify(orders, null, 2), "utf8");
  await fs.rename(tempFile, ORDERS_FILE);
}

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function generateOrderIds(): { orderId: string; orderNumber: string } {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randomPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  const orderId = `WG-${datePart}-${randomPart}`;
  const orderNumber = `#${datePart.slice(2)}-${randomPart}`;
  return { orderId, orderNumber };
}

export async function createOrder(
  input: Omit<OrderRecord, "orderId" | "orderNumber" | "createdAt" | "updatedAt">,
): Promise<OrderRecord> {
  return enqueueWrite(async () => {
    const orders = await readAllOrders();
    const { orderId, orderNumber } = generateOrderIds();
    const now = new Date().toISOString();
    const record: OrderRecord = {
      ...input,
      orderId,
      orderNumber,
      createdAt: now,
      updatedAt: now,
    };
    orders.unshift(record);
    await writeAllOrders(orders);
    return record;
  });
}

export async function getOrderById(orderId: string): Promise<OrderRecord | null> {
  const normalized = orderId.trim();
  if (!normalized) return null;
  const orders = await readAllOrders();
  return orders.find((order) => order.orderId === normalized) ?? null;
}

export async function updateOrderPaymentStatus(
  orderId: string,
  updates: {
    status: OrderStatus;
    transactionId?: string;
    phpStatus?: string;
    gatewayMessage?: string;
  },
): Promise<OrderRecord | null> {
  return enqueueWrite(async () => {
    const orders = await readAllOrders();
    const index = orders.findIndex((order) => order.orderId === orderId);
    if (index === -1) return null;

    const existing = orders[index];
    const updated: OrderRecord = {
      ...existing,
      status: updates.status,
      updatedAt: new Date().toISOString(),
      payment: {
        ...existing.payment,
        transactionId: updates.transactionId ?? existing.payment.transactionId,
        phpStatus: updates.phpStatus ?? existing.payment.phpStatus,
        gatewayMessage: updates.gatewayMessage ?? existing.payment.gatewayMessage,
      },
    };
    orders[index] = updated;
    await writeAllOrders(orders);
    return updated;
  });
}
