import crypto from "node:crypto";

const ENCRYPTION_ALGORITHM = "aes-256-cbc";
const DEFAULT_SECRET_KEY = "J@mcQfTjWnZr4u7x!A%D*G-KaPdRgUkX";

/**
 * Encrypts a JSON-serializable payload using AES-256-CBC in the exact format
 * produced by PHP's:
 *   $encryptedData = openssl_encrypt($jsonData, "AES-256-CBC", $secretKey, 0, $iv);
 *   $payload = base64_encode($iv . $encryptedData);
 */
export function encryptPaymentPayload(data: unknown, secretKey?: string): string {
  const key = (secretKey || process.env.PAYMENT_ENCRYPTION_KEY || DEFAULT_SECRET_KEY).trim();
  const keyBuffer = Buffer.from(key, "utf8");
  if (keyBuffer.length !== 32) {
    throw new Error("PAYMENT_ENCRYPTION_KEY must be exactly 32 bytes for AES-256-CBC.");
  }

  const jsonData = JSON.stringify(data);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, keyBuffer, iv);

  let encryptedBase64 = cipher.update(jsonData, "utf8", "base64");
  encryptedBase64 += cipher.final("base64");

  return Buffer.concat([iv, Buffer.from(encryptedBase64, "utf8")]).toString("base64");
}
