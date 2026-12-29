"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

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
  const pathname = usePathname();
  const has = (permission: string) =>
    user.permissions.includes("*") || user.permissions.includes(permission);

  const nav = [
    { href: "/dashboard", label: "Mapping", show: has("mapping.view") },
    { href: "/terminology", label: "Browse terminology", show: has("terminology.search") },
    { href: "/approvals", label: "Approvals", show: has("mapping.review") },
    { href: "/apply", label: "Approved mappings", show: has("mapping.apply") || has("mapping.review") || has("mapping.reset") },
    { href: "/admin/terminology", label: "Terminology admin", show: has("terminology.import") },
    { href: "/admin/access", label: "Administration", show: has("admin.manage") },
  ];

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-app">
      <header className="app-header">
        <div className="app-header-inner">
          <Link href="/dashboard" className="brand-wrap">
            <span className="brand-mark">DHA</span>
            <span>
              <span className="brand-title">Care2000 Terminology Mapper</span>
              <span className="brand-subtitle">Aga Khan Hospital · Mombasa</span>
            </span>
          </Link>

          <div className="user-menu">
            <div className="user-avatar">{user.displayName.slice(0, 1).toUpperCase()}</div>
            <div className="hidden sm:block leading-tight">
              <div className="text-sm font-semibold text-white">{user.displayName}</div>
              <div className="text-xs text-slate-300">
                {user.role}{user.department ? ` · ${user.department.replaceAll("_", " ")}` : ""}
              </div>
            </div>
            <button onClick={logout} className="header-button">Sign out</button>
          </div>
        </div>
      </header>

      <div className="app-nav-wrap">
        <nav className="app-nav">
          {nav.filter(item => item.show).map(item => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link key={item.href} href={item.href} className={`nav-link ${active ? "nav-link-active" : ""}`}>
                {item.label}
              </Link>
            );
          })}
          {has("mapping.export") && (
            <a className="nav-link" href="/api/export/approved">Export approved</a>
          )}
        </nav>
      </div>

      <main className="app-main">{children}</main>
    </div>
  );
}
