import { redirect } from "next/navigation";
import AccessAdmin from "@/components/AccessAdmin";
import AppShell from "@/components/AppShell";
import { requireSession } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function Page() {
  const u = await requireSession();
  if (!hasPermission(u, "admin.manage")) redirect("/dashboard");

  return (
    <AppShell
      user={{
        displayName: u.displayName,
        role: u.role,
        department: u.department,
        permissions: u.permissions,
      }}
    >
      <AccessAdmin currentUserId={u.id} />
    </AppShell>
  );
}
