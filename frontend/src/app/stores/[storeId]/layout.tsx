import { StoreShell } from "./store-shell";

/**
 * The store dashboard loads its data in the browser after sign-in (StoreShell shows a
 * spinner until the store arrives), so navigations into it can't be instant by design.
 * This opts the segment out of Next.js's instant-navigation check, which would otherwise
 * report it as a "dropped segment" in development. `instant` must be exported from a
 * server component, hence this thin wrapper.
 */
export const instant = false;

export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return <StoreShell>{children}</StoreShell>;
}
