import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/permissions";

const COOKIE = "care_dha_session";
function secret(){
  const v = process.env.JWT_SECRET;
  if (!v || v.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");
  return new TextEncoder().encode(v);
}
export async function createSession(userId:string){
  const hours = Math.max(1, Number(process.env.SESSION_HOURS || 8));
  const token = await new SignJWT({ sub:userId }).setProtectedHeader({alg:"HS256"}).setIssuedAt().setExpirationTime(`${hours}h`).sign(secret());
  const jar = await cookies();
  //jar.set(COOKIE, token, { httpOnly:true, sameSite:"lax", secure:process.env.NODE_ENV==="production", path:"/", maxAge:hours*3600 });
  jar.set(COOKIE, token, {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.SESSION_COOKIE_SECURE === "true",
  path: "/",
  maxAge: hours * 3600
});
}
export async function clearSession(){ const jar=await cookies(); jar.set(COOKIE,"",{httpOnly:true,path:"/",maxAge:0}); }
export async function getSessionUser():Promise<SessionUser|null>{
  const token=(await cookies()).get(COOKIE)?.value;
  if(!token) return null;
  try{
    const {payload}=await jwtVerify(token, secret());
    if(!payload.sub) return null;
    const u=await prisma.user.findUnique({where:{id:payload.sub}, include:{role:{include:{permissions:true}}}});
    if(!u || !u.isActive) return null;
    return {id:u.id, username:u.username, displayName:u.displayName, department:u.department, role:u.role.name, permissions:u.role.permissions.map(p=>p.key)};
  }catch{return null;}
}
export async function requireSession(){ const u=await getSessionUser(); if(!u) redirect("/login"); return u; }
