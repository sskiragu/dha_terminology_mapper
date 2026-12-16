import type { Department } from "@prisma/client";
export type SessionUser = { id:string; username:string; displayName:string; department:Department|null; role:string; permissions:string[] };
export function hasPermission(user:SessionUser, key:string){ return user.permissions.includes("*") || user.permissions.includes(key); }
export function canDepartment(user:SessionUser, department:Department){ return user.role === "ADMIN" || user.department === department; }
