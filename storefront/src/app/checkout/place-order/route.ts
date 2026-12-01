import { CHECKOUT_FLASH_COOKIE, checkoutSchema } from "@/lib/checkout";
import { isSameOrigin, seeOther } from "@/lib/http";
import { currentShopper } from "@/lib/session";
import { StoreApiError, storeApi } from "@/lib/store-api";

/** POST /checkout/place-order: the checkout form, for a signed-in shopper. Success shows the order. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const shopper = await currentShopper();
  if (!shopper) return seeOther(request, "/account?next=/checkout");
  const form = Object.fromEntries(await request.formData());
  const fields = Object.fromEntries(Object.entries(form).filter(([k, v]) => k !== "cart" && typeof v === "string")) as Record<string, string>;

  const back = (query: Record<string, string>) => {
    const response = seeOther(request, `/checkout?${new URLSearchParams(query)}`);
    response.cookies.set(CHECKOUT_FLASH_COOKIE, JSON.stringify(fields).slice(0, 3000), { httpOnly: true, sameSite: "lax", path: "/checkout", maxAge: 120 });
    return response;
  };

  const parsed = checkoutSchema.safeParse(form);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return back({ error: "invalid", message: issue?.message ?? "Please check the form" });
  }
  const input = parsed.data;

  try {
    const order = await storeApi.placeOrder({
      customer: { email: shopper.email, name: input.name, ...(input.phone ? { phone: input.phone } : {}) },
      items: input.cart,
      shippingAddress: { name: input.name, line1: input.line1, city: input.city, ...(input.state ? { state: input.state } : {}), pincode: input.pincode, country: "IN" },
      paymentMethod: input.payment,
    });
    const response = seeOther(request, `/orders/${encodeURIComponent(order.orderNumber)}?placed=1`);
    response.cookies.delete(CHECKOUT_FLASH_COOKIE);
    return response;
  } catch (error) {
    if (error instanceof StoreApiError && (error.code === "out_of_stock" || error.code === "unknown_product")) {
      const sku = String(error.details?.sku ?? "");
      return back({ error: error.code, sku, ...(error.details?.available !== undefined ? { available: String(error.details.available) } : {}) });
    }
    console.error("[checkout] order failed", error);
    return back({ error: "failed" });
  }
}
