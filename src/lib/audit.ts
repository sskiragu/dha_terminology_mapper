import { prisma } from "@/lib/prisma";
export async function audit(action:string, actorId:string|null, context:unknown){
  await prisma.auditLog.create({data:{action,actorId,context:context as never}});
}
