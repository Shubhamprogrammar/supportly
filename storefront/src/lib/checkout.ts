import { z } from "zod";

/** The checkout form, validated on the server. */
export const checkoutSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(100),
  email: z.email("Enter a valid email").max(320).transform((v) => v.toLowerCase()),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, "Enter a 10-digit mobile number").or(z.literal("")),
  line1: z.string().trim().min(5, "Enter your street address").max(200),
  city: z.string().trim().min(2, "Enter your city").max(80),
  state: z.string().trim().max(80),
  pincode: z.string().trim().regex(/^\d{6}$/, "Enter a 6-digit pincode"),
  payment: z.enum(["cod", "prepaid"]),
  cart: z
    .string()
    .transform((raw, ctx) => {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Your cart could not be read" });
        return z.NEVER;
      }
    })
    .pipe(
      z
        .array(z.object({ sku: z.string().min(1).max(64), quantity: z.number().int().min(1).max(10) }))
        .min(1, "Your cart is empty")
        .max(20, "At most 20 different products per order"),
    ),
});

export type CheckoutFields = Omit<z.input<typeof checkoutSchema>, "cart">;

/** Submitted fields kept for a moment after an error, so the form isn't emptied. */
export const CHECKOUT_FLASH_COOKIE = "sf_checkout_form";
