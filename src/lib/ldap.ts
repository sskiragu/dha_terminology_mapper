import { Client } from "ldapts";
function bool(v:string|undefined, fallback:boolean){ if(v===undefined) return fallback; return v.toLowerCase()!=="false"; }
export async function authenticateLdap(username:string,password:string){
  if(process.env.LDAP_ENABLED!=="true") return false;
  const url=process.env.LDAP_URL, base=process.env.LDAP_BASE_DN, bindDN=process.env.LDAP_BIND_DN, bindPassword=process.env.LDAP_BIND_PASSWORD;
  if(!url||!base||!bindDN||!bindPassword) throw new Error("LDAP configuration incomplete");
  const client=new Client({url, tlsOptions:{rejectUnauthorized:bool(process.env.LDAP_TLS_REJECT_UNAUTHORIZED,true)}});
  try{
    await client.bind(bindDN, bindPassword);
    const template=process.env.LDAP_USER_FILTER || "(sAMAccountName={{username}})";
    const safe=username.replace(/[\\()*\0]/g, c=>"\\"+c.charCodeAt(0).toString(16).padStart(2,"0"));
    const filter=template.replace("{{username}}", safe);
    const result=await client.search(base,{scope:"sub",filter,attributes:["dn","displayName","mail","sAMAccountName"]});
    if(result.searchEntries.length!==1) return false;
    const dn=String(result.searchEntries[0].dn);
    await client.bind(dn,password);
    return true;
  } finally { await client.unbind().catch(()=>{}); }
}
