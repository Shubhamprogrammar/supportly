"use client";

import { useEffect } from "react";
import { useCart } from "./cart";

/** Empties the cart once an order has been placed. */
export function ClearCart() {
  const { clear } = useCart();
  useEffect(() => clear(), [clear]);
  return null;
}
