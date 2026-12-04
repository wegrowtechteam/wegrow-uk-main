import type { Metadata } from "next";
import Container from "@/components/common/Container";
import CheckoutForm from "@/components/eshop/CheckoutForm";

export const metadata: Metadata = {
  title: "Checkout",
  robots: { index: false, follow: true },
};

export default function CheckoutPage() {
  return (
    <Container className="pb-16 pt-8 sm:pt-12">
      <h1 className="mb-8 text-3xl font-extrabold text-brand-navy sm:text-4xl">Checkout</h1>
      <CheckoutForm />
    </Container>
  );
}
