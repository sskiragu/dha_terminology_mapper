import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
export function hashApiKey(key:string){ return crypto.createHash("sha256").update(key).digest("hex"); }
export async function verifyApiKey(key:string|null){
  if(!key) return null;
  const row=await prisma.apiClient.findUnique({where:{keyHash:hashApiKey(key)}});
  if(!row?.isActive) return null;
  await prisma.apiClient.update({where:{id:row.id},data:{lastUsedAt:new Date()}}).catch(()=>{});
  return row;
}
