import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

const corePermissions = new Set([
  "mapping.view",
  "mapping.create",
  "mapping.submit",
  "mapping.review",
  "mapping.export",
  "terminology.search",
  "terminology.register",
  "terminology.import",
  "source.read",
  "admin.manage",
]);

const keySchema = z.string().trim().min(3).max(100).regex(/^[a-z0-9_.-]+$/, "Use lowercase letters, numbers, dots, dashes or underscores");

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

  const permissions = await prisma.permission.findMany({
    include: { _count: { select: { roles: true } } },
    orderBy: { key: "asc" },
  });
  return NextResponse.json(permissions);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = z.object({
    key: keySchema,
    description: z.string().trim().min(2).max(300),
  }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid permission details", details: parsed.error.flatten() }, { status: 400 });
  }

  const permission = await prisma.permission.create({ data: parsed.data });
  await audit("ADMIN_PERMISSION_CREATED", auth.user.id, {
    permissionId: permission.id,
    key: permission.key,
  });
  return NextResponse.json(permission, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = z.object({
    id: z.string().min(1),
    description: z.string().trim().min(2).max(300),
  }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid permission update" }, { status: 400 });

  const permission = await prisma.permission.update({
    where: { id: parsed.data.id },
    data: { description: parsed.data.description },
  });
  await audit("ADMIN_PERMISSION_UPDATED", auth.user.id, {
    permissionId: permission.id,
    key: permission.key,
  });
  return NextResponse.json(permission);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const parsed = z.object({ id: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Permission id required" }, { status: 400 });

  const permission = await prisma.permission.findUnique({
    where: { id: parsed.data.id },
    include: { _count: { select: { roles: true } } },
  });
  if (!permission) return NextResponse.json({ error: "Permission not found" }, { status: 404 });
  if (corePermissions.has(permission.key)) {
    return NextResponse.json({ error: "Core application permissions cannot be deleted" }, { status: 400 });
  }
  if (permission._count.roles > 0) {
    return NextResponse.json({ error: "Remove this permission from all roles before deleting it" }, { status: 409 });
  }

  await prisma.permission.delete({ where: { id: permission.id } });
  await audit("ADMIN_PERMISSION_DELETED", auth.user.id, {
    permissionId: permission.id,
    key: permission.key,
  });
  return NextResponse.json({ ok: true });
}
