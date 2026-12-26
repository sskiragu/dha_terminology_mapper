import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import ApplyApprovedTable from "@/components/ApplyApprovedTable";
import { requireSession } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function Page() {
  const u = await requireSession();
  const canApply = hasPermission(u, "mapping.apply");
  const canReview = hasPermission(u, "mapping.review");
  if (!canApply && !canReview) redirect("/dashboard");

  return (
    <AppShell
      user={{
        displayName: u.displayName,
        role: u.role,
        department: u.department,
        permissions: u.permissions,
      }}
    >
      <ApplyApprovedTable canApply={canApply} canReview={canReview} />
    </AppShell>
  );
}
