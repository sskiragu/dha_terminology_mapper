import AppShell from "@/components/AppShell";
import MappingWorkspace from "@/components/MappingWorkspace";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Page() {
  const u = await requireSession();
  return (
    <AppShell
      user={{
        displayName: u.displayName,
        role: u.role,
        department: u.department,
        permissions: u.permissions,
      }}
    >
      <MappingWorkspace session={{ ...u, department: u.department }} />
    </AppShell>
  );
}
