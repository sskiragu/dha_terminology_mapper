import {NextResponse} from "next/server";import {clearSession,getSessionUser} from "@/lib/auth";import {audit} from "@/lib/audit";
export async function POST(){const u=await getSessionUser();if(u)await audit("AUTH_LOGOUT",u.id,{});await clearSession();return NextResponse.json({ok:true});}
