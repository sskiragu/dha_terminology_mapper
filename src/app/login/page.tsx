"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
export default function Login(){
 const router=useRouter(); const [error,setError]=useState(""); const [busy,setBusy]=useState(false);
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError("");const fd=new FormData(e.currentTarget);
  const r=await fetch("/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:fd.get("username"),password:fd.get("password")})});
  const j=await r.json().catch(()=>({})); setBusy(false); if(!r.ok){setError(j.error||"Login failed");return;} router.push("/dashboard");router.refresh();}
 return <main className="min-h-screen grid place-items-center p-6"><form onSubmit={submit} className="w-full max-w-md bg-white border rounded-2xl p-7 shadow-sm space-y-4">
  <div><h1 className="text-2xl font-bold">Care2000 DHA Terminology Mapper</h1><p className="text-sm text-slate-500 mt-1">Aga Khan Hospital Mombasa</p></div>
  <label className="block text-sm font-medium">Username<input name="username" className="mt-1 w-full border rounded-lg p-3" autoComplete="username" required/></label>
  <label className="block text-sm font-medium">Password<input name="password" type="password" className="mt-1 w-full border rounded-lg p-3" autoComplete="current-password" required/></label>
  {error&&<p className="text-sm text-red-600">{error}</p>}<button disabled={busy} className="w-full rounded-lg bg-slate-900 text-white p-3 font-semibold">{busy?"Signing in…":"Sign in"}</button>
  <p className="text-xs text-slate-500">Production: use AKHS AD/LDAP. Local authentication is only for initial setup/testing.</p></form></main>}
