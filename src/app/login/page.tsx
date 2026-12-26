"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function Login() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");

    const fd = new FormData(e.currentTarget);
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: fd.get("username"), password: fd.get("password") }),
    });
    const j = await r.json().catch(() => ({}));
    setBusy(false);

    if (!r.ok) {
      setError(j.error || "Login failed");
      return;
    }

    router.push("/dashboard");
    router.refresh();
  }

  return (
    <main className="login-page">
      <section className="login-brand-panel">
        <div className="login-brand-content">
          <div className="login-logo">DHA</div>
          <p className="eyebrow text-blue-200">Digital Health Integration</p>
          <h1 className="login-hero-title">Care2000 Terminology Mapper</h1>
          <p className="login-hero-copy">
            Govern standardized clinical terminology mappings across Care2000 with stable TERM_IDs,
            controlled approvals and traceable imports.
          </p>
          <div className="login-feature-grid">
            <div><b>HPT</b><span>Pharmacy terminology</span></div>
            <div><b>LOINC</b><span>Laboratory terminology</span></div>
            <div><b>Maker–checker</b><span>Controlled approval workflow</span></div>
          </div>
        </div>
      </section>

      <section className="login-form-panel">
        <form onSubmit={submit} className="login-card">
          <div className="mb-7">
            <div className="eyebrow">Secure access</div>
            <h2 className="text-3xl font-bold tracking-tight text-slate-950 mt-2">Welcome back</h2>
            <p className="text-sm text-slate-500 mt-2">Sign in with your authorized AKHS account.</p>
          </div>

          <div className="space-y-4">
            <label className="field-label">
              Username
              <input
                name="username"
                className="input mt-1.5"
                autoComplete="username"
                autoFocus
                required
                placeholder="Enter username"
              />
            </label>

            <label className="field-label">
              Password
              <input
                name="password"
                type="password"
                className="input mt-1.5"
                autoComplete="current-password"
                required
                placeholder="Enter password"
              />
            </label>
          </div>

          {error && <div className="error-notice mt-4">{error}</div>}

          <button disabled={busy} className="btn-primary w-full mt-6 py-3.5">
            {busy ? "Signing in…" : "Sign in"}
          </button>

          <div className="login-security-note">
            <span className="security-dot" />
            <span>Production access should use AKHS AD/LDAP. Local authentication is for controlled setup/testing only.</span>
          </div>

          <p className="text-xs text-center text-slate-400 mt-6">
            Aga Khan Hospital Mombasa · ICT
          </p>
        </form>
      </section>
    </main>
  );
}
