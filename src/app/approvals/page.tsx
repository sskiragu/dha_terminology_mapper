import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import ApprovalsTable from "@/components/ApprovalsTable";
import { requireSession } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function Page() {
  const u = await requireSession();
  if (!hasPermission(u, "mapping.review")) redirect("/dashboard");

  return (
    <AppShell
      user={{
        displayName: u.displayName,
        role: u.role,
        department: u.department,
        permissions: u.permissions,
      }}
    >
      <ApprovalsTable
        session={{ role: u.role, department: u.department, permissions: u.permissions }}
      />
    </AppShell>
  );
}
