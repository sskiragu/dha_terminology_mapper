import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

const nameSchema = z.string().trim().min(2).max(80).regex(/^[A-Z0-9_]+$/, "Use uppercase letters, numbers and underscores");

const createSchema = z.object({
  name: nameSchema,
  description: z.string().trim().max(300).optional().default(""),
  permissionIds: z.array(z.string().min(1)).default([]),
});

const updateSchema = z.object({
  id: z.string().min(1),
  name: nameSchema.optional(),
  description: z.string().trim().max(300).optional(),
  permissionIds: z.array(z.string().min(1)).optional(),
});

async function requireAdmin() {
  const user = await getSessionUser();
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!hasPermission(user, "admin.manage")) {
    return { error: NextResponse.json({ error: "Administration permission required" }, { status: 403 }) };
  }
  return { user };
}

export async function GET() {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const roles = await prisma.role.findMany({
    include: {
      permissions: { orderBy: { key: "asc" } },
      _count: { select: { users: true } },
    },
    orderBy: { name: "asc" },
  });
  return NextResponse.json(roles);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid role details", details: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const role = await prisma.role.create({
    data: {
      name: data.name,
      description: data.description || null,
      permissions: { connect: data.permissionIds.map(id => ({ id })) },
    },
    include: { permissions: true, _count: { select: { users: true } } },
  });

  await audit("ADMIN_ROLE_CREATED", auth.user.id, { roleId: role.id, name: role.name });
  return NextResponse.json(role, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = updateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid role update", details: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const current = await prisma.role.findUnique({ where: { id: data.id } });
  if (!current) return NextResponse.json({ error: "Role not found" }, { status: 404 });

  if (current.name === "ADMIN" && data.name && data.name !== "ADMIN") {
    return NextResponse.json({ error: "The ADMIN role cannot be renamed" }, { status: 400 });
  }

  if (current.name === "ADMIN" && data.permissionIds) {
    const adminPermission = await prisma.permission.findUnique({ where: { key: "admin.manage" } });
    if (!adminPermission || !data.permissionIds.includes(adminPermission.id)) {
      return NextResponse.json(
        { error: "The ADMIN role must retain admin.manage to prevent administrative lockout" },
        { status: 400 }
      );
    }
  }

  const role = await prisma.role.update({
    where: { id: data.id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.description !== undefined ? { description: data.description || null } : {}),
      ...(data.permissionIds !== undefined
        ? { permissions: { set: data.permissionIds.map(id => ({ id })) } }
        : {}),
    },
    include: { permissions: { orderBy: { key: "asc" } }, _count: { select: { users: true } } },
  });

  await audit("ADMIN_ROLE_UPDATED", auth.user.id, {
    roleId: role.id,
    name: role.name,
    permissions: role.permissions.map(p => p.key),
  });
  return NextResponse.json(role);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = z.object({ id: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Role id required" }, { status: 400 });

  const role = await prisma.role.findUnique({
    where: { id: parsed.data.id },
    include: { _count: { select: { users: true } } },
  });
  if (!role) return NextResponse.json({ error: "Role not found" }, { status: 404 });
  if (role.name === "ADMIN") return NextResponse.json({ error: "The ADMIN role cannot be deleted" }, { status: 400 });
  if (role._count.users > 0) {
    return NextResponse.json({ error: "Move users to another role before deleting this role" }, { status: 409 });
  }

  await prisma.role.delete({ where: { id: role.id } });
  await audit("ADMIN_ROLE_DELETED", auth.user.id, { roleId: role.id, name: role.name });
  return NextResponse.json({ ok: true });
}
