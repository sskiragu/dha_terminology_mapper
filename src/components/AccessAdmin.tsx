"use client";

import { useEffect, useMemo, useState } from "react";

type Department = "PHARMACY" | "LABORATORY" | "RADIOLOGY" | "CLINICAL" | "MRD";

type Permission = {
  id: string;
  key: string;
  description: string | null;
  _count?: { roles: number };
};

type Role = {
  id: string;
  name: string;
  description: string | null;
  permissions: Permission[];
  _count?: { users: number };
};

type User = {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  department: Department | null;
  isActive: boolean;
  roleId: string;
  role: { id: string; name: string; description: string | null };
  createdAt: string;
  updatedAt: string;
};

type Tab = "users" | "roles" | "permissions";

const departments: Array<{ value: Department | ""; label: string }> = [
  { value: "", label: "All / no department" },
  { value: "PHARMACY", label: "Pharmacy" },
  { value: "LABORATORY", label: "Laboratory" },
  { value: "RADIOLOGY", label: "Radiology" },
  { value: "CLINICAL", label: "Clinical" },
  { value: "MRD", label: "Medical Records" },
];

function badge(active: boolean) {
  return active
    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
    : "bg-slate-100 text-slate-600 ring-1 ring-slate-200";
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, cache: "no-store" });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `Request failed (${r.status})`);
  return body as T;
}

export default function AccessAdmin({ currentUserId }: { currentUserId: string }) {
  const [tab, setTab] = useState<Tab>("users");
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");

  const [newUser, setNewUser] = useState({
    username: "",
    displayName: "",
    email: "",
    department: "" as Department | "",
    roleId: "",
  });

  const [newRole, setNewRole] = useState({
    name: "",
    description: "",
    permissionIds: [] as string[],
  });

  const [newPermission, setNewPermission] = useState({
    key: "",
    description: "",
  });

  async function load() {
    setBusy(true);
    setMessage("");
    try {
      const [u, r, p] = await Promise.all([
        json<User[]>("/api/admin/users"),
        json<Role[]>("/api/admin/roles"),
        json<Permission[]>("/api/admin/permissions"),
      ]);
      setUsers(u);
      setRoles(r);
      setPermissions(p);
      if (!newUser.roleId && r[0]) setNewUser(v => ({ ...v, roleId: r[0].id }));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Failed to load administration data");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(u =>
      [u.username, u.displayName, u.email || "", u.role.name, u.department || ""]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [users, search]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await json<User>("/api/admin/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...newUser,
          department: newUser.department || null,
        }),
      });
      setNewUser({
        username: "",
        displayName: "",
        email: "",
        department: "",
        roleId: roles[0]?.id || "",
      });
      setMessage("User provisioned. LDAP authentication can be used immediately once enabled.");
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "User creation failed");
    } finally {
      setBusy(false);
    }
  }

  async function updateUser(id: string, patch: Record<string, unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await json<User>("/api/admin/users", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "User update failed");
    } finally {
      setBusy(false);
    }
  }

  async function createRole(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await json<Role>("/api/admin/roles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(newRole),
      });
      setNewRole({ name: "", description: "", permissionIds: [] });
      setMessage("Role created.");
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Role creation failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveRole(role: Role) {
    setBusy(true);
    setMessage("");
    try {
      await json<Role>("/api/admin/roles", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: role.id,
          description: role.description || "",
          permissionIds: role.permissions.map(p => p.id),
        }),
      });
      setMessage(`${role.name} permissions saved.`);
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Role update failed");
    } finally {
      setBusy(false);
    }
  }

  async function deleteRole(role: Role) {
    if (!confirm(`Delete role ${role.name}?`)) return;
    setBusy(true);
    setMessage("");
    try {
      await json("/api/admin/roles", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: role.id }),
      });
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Role deletion failed");
    } finally {
      setBusy(false);
    }
  }

  async function createPermission(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await json<Permission>("/api/admin/permissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(newPermission),
      });
      setNewPermission({ key: "", description: "" });
      setMessage("Permission created.");
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Permission creation failed");
    } finally {
      setBusy(false);
    }
  }

  function togglePermission(role: Role, permission: Permission) {
    setRoles(current =>
      current.map(r => {
        if (r.id !== role.id) return r;
        const has = r.permissions.some(p => p.id === permission.id);
        return {
          ...r,
          permissions: has
            ? r.permissions.filter(p => p.id !== permission.id)
            : [...r.permissions, permission].sort((a, b) => a.key.localeCompare(b.key)),
        };
      })
    );
  }

  return (
    <div className="space-y-5">
      <section className="hero-panel">
        <div>
          <div className="eyebrow">Administration</div>
          <h1 className="page-title">Access & governance</h1>
          <p className="page-subtitle">
            Provision staff, assign department-scoped roles and control application permissions.
            Authentication remains with AKHS AD/LDAP in production.
          </p>
        </div>
        <button className="btn-secondary" onClick={load} disabled={busy}>Refresh</button>
      </section>

      <section className="card">
        <div className="tab-row">
          {([
            ["users", "Users", users.length],
            ["roles", "Roles", roles.length],
            ["permissions", "Permissions", permissions.length],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              className={`tab-button ${tab === key ? "tab-button-active" : ""}`}
              onClick={() => setTab(key)}
            >
              {label}<span className="count-pill">{count}</span>
            </button>
          ))}
        </div>
        {message && <div className="notice mt-4">{message}</div>}
      </section>

      {tab === "users" && (
        <div className="grid xl:grid-cols-[1fr_360px] gap-5">
          <section className="card overflow-hidden">
            <div className="card-header">
              <div>
                <h2 className="section-title">Provisioned users</h2>
                <p className="section-copy">Deactivate access rather than deleting user history.</p>
              </div>
              <input
                className="input max-w-xs"
                placeholder="Search users..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <div className="overflow-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>User</th><th>Department</th><th>Role</th><th>Status</th><th>Access</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map(user => (
                    <tr key={user.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{user.displayName}</div>
                        <div className="text-xs text-slate-500">@{user.username}{user.email ? ` · ${user.email}` : ""}</div>
                      </td>
                      <td>
                        <select
                          className="input input-compact"
                          value={user.department || ""}
                          disabled={busy}
                          onChange={e => updateUser(user.id, { department: e.target.value || null })}
                        >
                          {departments.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
                        </select>
                      </td>
                      <td>
                        <select
                          className="input input-compact"
                          value={user.roleId}
                          disabled={busy}
                          onChange={e => updateUser(user.id, { roleId: e.target.value })}
                        >
                          {roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
                        </select>
                      </td>
                      <td><span className={`status-pill ${badge(user.isActive)}`}>{user.isActive ? "ACTIVE" : "INACTIVE"}</span></td>
                      <td>
                        <button
                          className={user.isActive ? "btn-danger-ghost" : "btn-secondary"}
                          disabled={busy || user.id === currentUserId}
                          onClick={() => updateUser(user.id, { isActive: !user.isActive })}
                          title={user.id === currentUserId ? "You cannot deactivate your own account" : ""}
                        >
                          {user.isActive ? "Deactivate" : "Reactivate"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filteredUsers.length === 0 && <div className="empty-state">No users match your search.</div>}
            </div>
          </section>

          <form className="card p-5 h-fit" onSubmit={createUser}>
            <div className="eyebrow">New access</div>
            <h2 className="section-title mt-1">Provision user</h2>
            <p className="section-copy mb-4">Creates application authorization only; no local password is created.</p>
            <div className="space-y-3">
              <label className="field-label">Username
                <input className="input mt-1" required value={newUser.username} onChange={e => setNewUser(v => ({...v, username:e.target.value}))} placeholder="e.g. jdoe" />
              </label>
              <label className="field-label">Display name
                <input className="input mt-1" required value={newUser.displayName} onChange={e => setNewUser(v => ({...v, displayName:e.target.value}))} />
              </label>
              <label className="field-label">Email
                <input className="input mt-1" type="email" value={newUser.email} onChange={e => setNewUser(v => ({...v, email:e.target.value}))} />
              </label>
              <label className="field-label">Department
                <select className="input mt-1" value={newUser.department} onChange={e => setNewUser(v => ({...v, department:e.target.value as Department | ""}))}>
                  {departments.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </label>
              <label className="field-label">Role
                <select className="input mt-1" required value={newUser.roleId} onChange={e => setNewUser(v => ({...v, roleId:e.target.value}))}>
                  {roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
                </select>
              </label>
              <button className="btn-primary w-full" disabled={busy || !newUser.roleId}>Provision user</button>
            </div>
          </form>
        </div>
      )}

      {tab === "roles" && (
        <div className="grid xl:grid-cols-[1fr_360px] gap-5">
          <section className="space-y-4">
            {roles.map(role => (
              <div key={role.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex gap-2 items-center">
                      <h2 className="section-title">{role.name}</h2>
                      <span className="count-pill">{role._count?.users || 0} users</span>
                    </div>
                    <input
                      className="input mt-2 max-w-xl"
                      value={role.description || ""}
                      onChange={e => setRoles(list => list.map(r => r.id === role.id ? {...r, description:e.target.value} : r))}
                      placeholder="Role purpose"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-secondary" disabled={busy} onClick={() => saveRole(role)}>Save</button>
                    {role.name !== "ADMIN" && <button className="btn-danger-ghost" disabled={busy || (role._count?.users || 0) > 0} onClick={() => deleteRole(role)}>Delete</button>}
                  </div>
                </div>
                <div className="permission-grid mt-4">
                  {permissions.map(permission => {
                    const checked = role.permissions.some(p => p.id === permission.id);
                    return (
                      <label key={permission.id} className={`permission-option ${checked ? "permission-option-active" : ""}`}>
                        <input type="checkbox" checked={checked} onChange={() => togglePermission(role, permission)} />
                        <span><b>{permission.key}</b><small>{permission.description}</small></span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>

          <form className="card p-5 h-fit" onSubmit={createRole}>
            <div className="eyebrow">RBAC</div>
            <h2 className="section-title mt-1">Create role</h2>
            <div className="space-y-3 mt-4">
              <label className="field-label">Role name
                <input className="input mt-1 uppercase" required value={newRole.name} onChange={e => setNewRole(v => ({...v, name:e.target.value.toUpperCase().replace(/\s+/g,"_")}))} placeholder="PHARMACY_APPROVER" />
              </label>
              <label className="field-label">Description
                <textarea className="input mt-1 min-h-20" value={newRole.description} onChange={e => setNewRole(v => ({...v, description:e.target.value}))} />
              </label>
              <div>
                <div className="field-label mb-2">Permissions</div>
                <div className="space-y-2 max-h-72 overflow-auto">
                  {permissions.map(p => (
                    <label key={p.id} className="permission-option">
                      <input type="checkbox" checked={newRole.permissionIds.includes(p.id)} onChange={() => setNewRole(v => ({...v, permissionIds:v.permissionIds.includes(p.id) ? v.permissionIds.filter(id=>id!==p.id) : [...v.permissionIds,p.id]}))} />
                      <span><b>{p.key}</b><small>{p.description}</small></span>
                    </label>
                  ))}
                </div>
              </div>
              <button className="btn-primary w-full" disabled={busy}>Create role</button>
            </div>
          </form>
        </div>
      )}

      {tab === "permissions" && (
        <div className="grid xl:grid-cols-[1fr_360px] gap-5">
          <section className="card overflow-hidden">
            <div className="card-header">
              <div><h2 className="section-title">Permission catalog</h2><p className="section-copy">Permissions are assigned to roles, not directly to users.</p></div>
            </div>
            <div className="overflow-auto">
              <table className="data-table">
                <thead><tr><th>Permission</th><th>Description</th><th>Roles</th></tr></thead>
                <tbody>
                  {permissions.map(p => (
                    <tr key={p.id}>
                      <td><code className="code-chip">{p.key}</code></td>
                      <td>{p.description}</td>
                      <td>{p._count?.roles || 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <form className="card p-5 h-fit" onSubmit={createPermission}>
            <div className="eyebrow">Permission catalog</div>
            <h2 className="section-title mt-1">Add permission</h2>
            <p className="section-copy mb-4">Only add permissions that are enforced by application code.</p>
            <div className="space-y-3">
              <label className="field-label">Key
                <input className="input mt-1" required value={newPermission.key} onChange={e => setNewPermission(v => ({...v,key:e.target.value.toLowerCase().replace(/\s+/g,".")}))} placeholder="e.g. audit.view" />
              </label>
              <label className="field-label">Description
                <textarea className="input mt-1 min-h-20" required value={newPermission.description} onChange={e => setNewPermission(v => ({...v,description:e.target.value}))} />
              </label>
              <button className="btn-primary w-full" disabled={busy}>Add permission</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
