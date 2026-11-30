import { PosShell } from "@/components/pos/pos-shell";
import { requireModuleAccess } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function PosLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireModuleAccess("pos");
  return <PosShell ctx={ctx}>{children}</PosShell>;
}
