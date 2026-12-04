"use client";

import { useEffect } from "react";
import { Printer } from "lucide-react";
import Button from "@/components/common/Button";
import { clearCart } from "@/lib/eshop/cart";
import { writeStoredCouponCode } from "@/lib/eshop/coupons";

export default function ThankYouActions({ isPaid }: { isPaid: boolean }) {
  useEffect(() => {
    if (isPaid) {
      clearCart();
      writeStoredCouponCode("");
    }
  }, [isPaid]);

  return (
    <div className="mt-8 flex flex-wrap items-center gap-4 print:hidden">
      <Button href="/eshop" className="bg-[#FF9E3D] hover:bg-[#F08C28]">
        Continue shopping
      </Button>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex items-center gap-2 rounded border border-brand-blue px-5 py-2.5 text-sm font-semibold text-brand-blue transition-colors hover:bg-brand-blue hover:text-white"
      >
        <Printer className="h-4 w-4" aria-hidden="true" />
        Print receipt
      </button>
    </div>
  );
}
