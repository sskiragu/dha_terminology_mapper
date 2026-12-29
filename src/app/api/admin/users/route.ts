import { Department } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

const departmentSchema = z.union([z.nativeEnum(Department), z.null()]);

const createSchema = z.object({
  username: z.string().trim().min(2).max(100),
  displayName: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(200).optional().or(z.literal("")),
  department: departmentSchema.optional().default(null),
  roleId: z.string().min(1),
  isActive: z.boolean().optional().default(true),
});

const updateSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().trim().min(2).max(150).optional(),
  email: z.string().trim().email().max(200).optional().or(z.literal("")),
  department: departmentSchema.optional(),
  roleId: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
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

  const users = await prisma.user.findMany({
    include: { role: true },
    orderBy: [{ isActive: "desc" }, { displayName: "asc" }],
  });

  return NextResponse.json(
    users.map(u => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      email: u.email,
      department: u.department,
      isActive: u.isActive,
      roleId: u.roleId,
      role: { id: u.role.id, name: u.role.name, description: u.role.description },
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    }))
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid user details", details: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const role = await prisma.role.findUnique({ where: { id: data.roleId } });
  if (!role) return NextResponse.json({ error: "Role not found" }, { status: 404 });

  const username = data.username.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) return NextResponse.json({ error: "Username is already provisioned" }, { status: 409 });

  const user = await prisma.user.create({
    data: {
      username,
      displayName: data.displayName,
      email: data.email || null,
      department: data.department,
      roleId: data.roleId,
      isActive: data.isActive,
    },
    include: { role: true },
  });

  await audit("ADMIN_USER_CREATED", auth.user.id, {
    userId: user.id,
    username: user.username,
    role: user.role.name,
    department: user.department,
  });

  return NextResponse.json(user, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = updateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid user update", details: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const current = await prisma.user.findUnique({ where: { id: data.id }, include: { role: true } });
  if (!current) return NextResponse.json({ error: "User not found" }, { status: 404 });

  if (current.id === auth.user.id && data.isActive === false) {
    return NextResponse.json({ error: "You cannot deactivate your own account" }, { status: 400 });
  }

  if (data.roleId) {
    const role = await prisma.role.findUnique({ where: { id: data.roleId } });
    if (!role) return NextResponse.json({ error: "Role not found" }, { status: 404 });
  }

  const user = await prisma.user.update({
    where: { id: data.id },
    data: {
      ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
      ...(data.email !== undefined ? { email: data.email || null } : {}),
      ...(data.department !== undefined ? { department: data.department } : {}),
      ...(data.roleId !== undefined ? { roleId: data.roleId } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
    include: { role: true },
  });

  await audit("ADMIN_USER_UPDATED", auth.user.id, {
    userId: user.id,
    username: user.username,
    role: user.role.name,
    department: user.department,
    isActive: user.isActive,
  });

  return NextResponse.json(user);
}
