import { RequireSession } from "@/components/session";

/**
 * Everything under /stores needs a signed-in user, checked in the browser (RequireSession
 * shows a spinner until /auth/me answers), so navigations into it can't be instant by design.
 * This opts the segment out of Next.js's instant-navigation check in development.
 */
export const instant = false;

export default function StoresLayout({ children }: { children: React.ReactNode }) {
  return <RequireSession>{children}</RequireSession>;
}
