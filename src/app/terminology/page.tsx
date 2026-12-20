import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import TerminologyBrowser from "@/components/TerminologyBrowser";
import { requireSession } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function Page() {
  const u = await requireSession();
  if (!hasPermission(u, "terminology.search")) redirect("/dashboard");

  return (
    <AppShell
      user={{
        displayName: u.displayName,
        role: u.role,
        department: u.department,
        permissions: u.permissions,
      }}
    >
      <TerminologyBrowser />
    </AppShell>
  );
}
