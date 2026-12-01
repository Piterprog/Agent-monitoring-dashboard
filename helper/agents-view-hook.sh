#!/bin/sh
# Agent Monitor hook — local only: Claude Code runs it on this Mac, it writes small files under ~/.agents-view
# and never sends anything anywhere.
#  - ~/.agents-view/modes/<session_id>.json  the permission mode (auto mode, accept edits, plan, …) as soon as it changes
#  - ~/.agents-view/hooks/<session_id>.json  live signals: what a permission prompt asks (tool + short target),
#    a failed turn (its error kind), a compaction starting / done, how the session ended.
# Only those fields are kept (never tool output, messages or summaries); the files are private (0600) and the server redacts
# secrets before it cuts a target to 200 characters. Never prints, never blocks, always exits 0.
input=$(cat)
base="${AV_STATE_DIR:-$HOME/.agents-view}"
py='
import json,sys,os,re,time
try:
    d=json.loads(sys.stdin.read())
except Exception:
    sys.exit(0)
if not isinstance(d,dict): sys.exit(0)
sid=d.get("session_id") or ""
if not isinstance(sid,str) or not re.fullmatch(r"[0-9A-Za-z-]{8,64}",sid): sys.exit(0)
os.umask(0o077)
base=sys.argv[1]; now=int(time.time()*1000); ev=d.get("hook_event_name")
def write(sub,obj):
    dr=os.path.join(base,sub); os.makedirs(dr,exist_ok=True)
    tmp=os.path.join(dr,".%s.%d"%(sid,os.getpid()))
    with open(tmp,"w") as f: json.dump(obj,f)
    os.replace(tmp,os.path.join(dr,sid+".json"))
mode=d.get("permission_mode")
if isinstance(mode,str) and re.fullmatch(r"[A-Za-z]{1,32}",mode):
    write("modes",{"mode":mode,"ts":now,"event":ev})
def s(v,n): return v[:n] if isinstance(v,str) else None
def target(name,inp):
    if not isinstance(inp,dict): return None
    for k in ("command","file_path","notebook_path","url","pattern","path","query","description"):
        v=inp.get(k)
        if isinstance(v,str) and v.strip(): return v.strip().split("\n")[0][:2000]
    return None
upd=None
if ev=="PermissionRequest" and isinstance(d.get("tool_name"),str):
    upd={"ask":{"tool":d["tool_name"][:80],"target":target(d["tool_name"],d.get("tool_input")),"ts":now}}
elif ev=="StopFailure":
    upd={"failure":{"error":s(d.get("error"),40) or "unknown","details":s(d.get("error_details"),2000) if isinstance(d.get("error_details"),str) else None,"ts":now}}
elif ev=="PreCompact":
    upd={"compact":{"trigger":s(d.get("trigger"),10),"ts":now}}
elif ev=="PostCompact":
    upd={"compact":{"trigger":s(d.get("trigger"),10),"ts":now,"done":now}}
elif ev=="SessionEnd":
    upd={"ended":{"reason":s(d.get("reason"),40) or "other","ts":now}}
if upd:
    f=os.path.join(base,"hooks",sid+".json")
    try:
        cur=json.load(open(f))
        if not isinstance(cur,dict): cur={}
    except Exception: cur={}
    if "compact" in upd and "done" not in upd["compact"]: cur.pop("compact",None)
    cur.update(upd)
    write("hooks",cur)
'
node_js='let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const d=JSON.parse(s),fs=require("fs"),p=require("path");if(!d||typeof d!=="object")return;const sid=d.session_id||"";if(typeof sid!=="string"||!/^[0-9A-Za-z-]{8,64}$/.test(sid))return;process.umask(0o077);const base=process.argv[1],now=Date.now(),ev=d.hook_event_name;const write=(sub,o)=>{const dr=p.join(base,sub);fs.mkdirSync(dr,{recursive:true});const t=p.join(dr,"."+sid+"."+process.pid);fs.writeFileSync(t,JSON.stringify(o));fs.renameSync(t,p.join(dr,sid+".json"))};const m=d.permission_mode;if(typeof m==="string"&&/^[A-Za-z]{1,32}$/.test(m))write("modes",{mode:m,ts:now,event:ev});const str=(v,n)=>typeof v==="string"?v.slice(0,n):null;const target=i=>{if(!i||typeof i!=="object")return null;for(const k of["command","file_path","notebook_path","url","pattern","path","query","description"]){const v=i[k];if(typeof v==="string"&&v.trim())return v.trim().split("\n")[0].slice(0,2000)}return null};let u=null;if(ev==="PermissionRequest"&&typeof d.tool_name==="string")u={ask:{tool:d.tool_name.slice(0,80),target:target(d.tool_input),ts:now}};else if(ev==="StopFailure")u={failure:{error:str(d.error,40)||"unknown",details:str(d.error_details,2000),ts:now}};else if(ev==="PreCompact")u={compact:{trigger:str(d.trigger,10),ts:now}};else if(ev==="PostCompact")u={compact:{trigger:str(d.trigger,10),ts:now,done:now}};else if(ev==="SessionEnd")u={ended:{reason:str(d.reason,40)||"other",ts:now}};if(u){const f=p.join(base,"hooks",sid+".json");let cur={};try{cur=JSON.parse(fs.readFileSync(f,"utf8"));if(!cur||typeof cur!=="object")cur={}}catch{}if(u.compact&&!("done" in u.compact))delete cur.compact;Object.assign(cur,u);write("hooks",cur)}}catch{}})'
# python3 first, node as the fallback (also when python3 is only the macOS stub that is not installed)
if command -v python3 >/dev/null 2>&1 && printf '%s' "$input" | python3 -c "$py" "$base" >/dev/null 2>&1; then
  :
elif command -v node >/dev/null 2>&1; then
  printf '%s' "$input" | node -e "$node_js" "$base" >/dev/null 2>&1
fi
exit 0
