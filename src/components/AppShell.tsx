"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

export default function AppShell({
  user,
  children,
}: {
  user: {
    displayName: string;
    role: string;
    department: string | null;
    permissions: string[];
  };
  children: React.ReactNode;
}) {
  const router = useRouter();
  const canImport =
    user.permissions.includes("*") || user.permissions.includes("terminology.import");

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <>
      <header className="bg-slate-900 text-white px-5 py-3 flex flex-wrap gap-3 items-center justify-between">
        <div>
          <b>Care2000 DHA Terminology Mapper</b>
          <span className="ml-2 text-xs bg-white/10 rounded-full px-2 py-1">Mombasa</span>
        </div>
        <div className="text-sm flex gap-3 items-center">
          <span>{user.displayName} · {user.role}</span>
          <button onClick={logout} className="border border-white/30 rounded-lg px-3 py-2">
            Sign out
          </button>
        </div>
      </header>

      <div className="max-w-[1500px] mx-auto p-4">
        <nav className="flex flex-wrap gap-2 mb-4">
          <Link className="bg-white border rounded-lg px-3 py-2" href="/dashboard">
            Mapping
          </Link>
          <Link className="bg-white border rounded-lg px-3 py-2" href="/approvals">
            Approvals
          </Link>
          {canImport && (
            <Link className="bg-white border rounded-lg px-3 py-2" href="/admin/terminology">
              Terminology Import
            </Link>
          )}
          <a className="bg-white border rounded-lg px-3 py-2" href="/api/export/approved">
            Export approved
          </a>
        </nav>
        {children}
      </div>
    </>
  );
}
