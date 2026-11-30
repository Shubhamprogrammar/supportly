import { RequireSession } from "@/components/session";

export default function StoresLayout({ children }: { children: React.ReactNode }) {
  return <RequireSession>{children}</RequireSession>;
}
