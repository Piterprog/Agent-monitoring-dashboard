#!/bin/sh
# Agent Monitor hook — local only: Claude Code runs it on this computer, it writes small files under ~/.agents-view
# and never sends anything anywhere.
#  - ~/.agents-view/modes/<session_id>.json  the permission mode (auto mode, accept edits, plan, …) as soon as it changes
#  - ~/.agents-view/hooks/<session_id>.json  live signals: what a permission prompt asks (tool + short target),
#    a failed turn (its error kind), a compaction starting / done, how the session ended.
# Only those fields are kept (never tool output, messages or summaries); the files are private (0600) and the server redacts
# secrets before it cuts a target to 2000 characters. Always exits 0.
# Answer from the dashboard (only while ~/.agents-view/approvals.on exists: on by default, Settings → Connections turns it off): a permission
# prompt of a terminal session gets a random id, and the hook waits for the dashboard's Allow / Deny for that id
# (~/.agents-view/decisions/<session>.json, written by the bridge). Only when
#  - the session's entry in Claude Code's registry (interactive or background) is a live process that started this hook
#    (never a headless -p run, never a stale file), and
#  - the dashboard can show the whole action: Bash command, WebFetch url, WebSearch query, Read path, Glob / Grep pattern,
#    at most 2000 characters, a Bash command may run over lines (edits, writes and MCP calls are answered in the terminal).
# The terminal shows its own prompt meanwhile: whichever answers first wins. The hook stops waiting when a tool result reaches
# the transcript (answered in the terminal) or after AV_APPROVE_WAIT_S (570 s; a background session, which has no terminal: up to its hook timeout - 30 s, ≤ 3540 s), and then prints nothing. It only ever prints one
# allow or deny for that one prompt: never rules, never a mode.
# Stop a scheduled task from the dashboard (~/.agents-view/stops/<session>.json, written by the bridge on your click): when
# that task's prompt arrives (a CronCreate job or a /loop run), the hook tells Claude to delete it (CronDelete) or end the
# loop instead of doing it; if the same task runs again after that, the run is blocked. Nothing else is ever changed.
input=$(cat)
base="${AV_STATE_DIR:-$HOME/.agents-view}"
py='
import json,sys,os,re,time,stat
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
    write("modes",{"mode":mode,"ts":now,"event":ev,"hv":5})
def s(v,n): return v[:n] if isinstance(v,str) else None
STOP_MSG={"cron":"Agent Monitor: the user stopped this scheduled task in the dashboard. Do not do the task. Call CronDelete with id \"%s\" now, then reply only: Stopped the scheduled task.",
    "loop":"Agent Monitor: the user stopped this /loop in the dashboard. Do not do the task and do not call ScheduleWakeup again (that ends the loop). Reply only: Stopped the loop."}
def stops(prompt):
    # a stop for this prompt in this session: the reply Claude Code reads, or None
    sf=os.path.join(base,"stops",sid+".json")
    try:
        st=os.lstat(sf)
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid(): return None
        with open(sf) as f: x=json.load(f)
    except Exception: return None
    ts=x.get("tasks") if isinstance(x,dict) else None
    if not isinstance(ts,list): return None
    # the prompt of the task as the dashboard knows it (its start, maybe cut): this prompt must begin with it
    n=lambda v:" ".join(v.split())
    p=n(prompt)
    for t in ts:
        k=n(t["prompt"])[:200] if isinstance(t,dict) and isinstance(t.get("prompt"),str) else ""
        if len(k)<8 or not p.startswith(k): continue
        if not isinstance(t.get("until"),(int,float)) or t["until"]<now: continue
        tid=t.get("id"); via=t.get("via")
        if via not in STOP_MSG or not isinstance(tid,str) or not re.fullmatch(r"[0-9A-Za-z_-]{1,40}",tid): continue
        if t.get("told"): return {"decision":"block","reason":"Agent Monitor: this scheduled task was stopped in the dashboard, so this run is skipped."}
        t["told"]=now
        try: write("stops",x)
        except Exception: pass
        return {"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":STOP_MSG[via]%tid if via=="cron" else STOP_MSG[via]}}
    return None
if ev=="UserPromptSubmit" and isinstance(d.get("prompt"),str):
    r=stops(d["prompt"])
    if r: sys.stdout.write(json.dumps(r))
    sys.exit(0)
def ancestors():
    out=set(); p=os.getppid()
    for _ in range(16):
        if p<=1 or p in out: break
        out.add(p)
        try:
            import subprocess
            p=int(subprocess.run(["ps","-o","ppid=","-p",str(p)],capture_output=True,text=True,timeout=2).stdout.strip() or 0)
        except Exception: break
    return out
def kind():
    # the registry entry for this session, only if it is the live claude process that started this hook
    sd=os.path.join(os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"),".claude"),"sessions")
    try: names=os.listdir(sd)
    except Exception: return None
    up=None
    for n in names:
        if not re.fullmatch(r"[0-9]{1,10}\.json",n): continue
        try:
            with open(os.path.join(sd,n)) as f: r=json.load(f)
        except Exception: continue
        if not isinstance(r,dict) or r.get("sessionId")!=sid: continue
        pid=r.get("pid")
        if not isinstance(pid,int) or pid<=1: continue
        if up is None: up=ancestors()
        if pid in up: return r.get("kind")
    return None
SHOWN={"Bash":"command","WebFetch":"url","WebSearch":"query","Read":"file_path","Glob":"pattern","Grep":"pattern"}
# fields the one line would not show (where a search looks, a sandbox off, a command left running): such a prompt stays in the terminal
HIDDEN={"Bash":("dangerouslyDisableSandbox","run_in_background"),"Grep":("path","glob","type"),"Glob":("path",)}
def whole(name,inp):
    # the dashboard shows this action whole: a known tool, its one field, at most 2000 characters
    # (a Bash command may run over lines and use tabs; no other control character anywhere)
    k=SHOWN.get(name)
    v=inp.get(k) if k and isinstance(inp,dict) else None
    if isinstance(inp,dict) and any(inp.get(x) for x in HIDDEN.get(name,())): return False
    bad=r"[\x00-\x08\x0b-\x1f\x7f]" if name=="Bash" else r"[\x00-\x1f\x7f]"
    return isinstance(v,str) and 0<len(v.strip())<=2000 and not re.search(bad,v.strip())
def qs_of(inp):
    # a question the dashboard can show whole: 1-4 questions, each with its options (labels and short notes)
    q=inp.get("questions") if isinstance(inp,dict) else None
    if not isinstance(q,list) or not 1<=len(q)<=4: return None
    out=[]
    for x in q:
        if not isinstance(x,dict): return None
        t=x.get("question"); o=x.get("options"); h=x.get("header")
        if not isinstance(t,str) or not 0<len(t.strip())<=500 or re.search(r"[\x00-\x09\x0b-\x1f\x7f]",t): return None
        if not isinstance(o,list) or not 1<=len(o)<=8: return None
        opts=[]
        for y in o:
            if not isinstance(y,dict): return None
            l=y.get("label"); ds=y.get("description") or ""
            if not isinstance(l,str) or not 0<len(l.strip())<=120 or not isinstance(ds,str): return None
            opts.append({"label":l,"description":ds[:300]})
        out.append({"question":t,"header":h[:40] if isinstance(h,str) else "","multiSelect":x.get("multiSelect") is True,"options":opts})
    return out
# how long a prompt waits for the dashboard: a background session has no terminal to answer in, so it waits up to an hour
# (the timeout of this hook in settings.json is 3600 s); a terminal session shows the same prompt in its terminal
try: W=max(0,min(3590,int(os.environ.get("AV_APPROVE_WAIT_S") or 0)))
except Exception: W=0
def limit():
    # the timeout Claude Code gives this hook (settings.json, PermissionRequest): we must answer before it ends
    try:
        cfg=json.load(open(os.path.join(os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude"),"settings.json")))
        for g in cfg["hooks"]["PermissionRequest"]:
            for x in g.get("hooks",[]):
                if "agents-view-hook" in str(x.get("command","")): return max(60,min(3600,int(x.get("timeout") or 600)))
    except Exception: pass
    return 600
aid=None
def target(name,inp):
    if not isinstance(inp,dict): return None
    for k in ("command","file_path","notebook_path","url","pattern","path","query","description"):
        v=inp.get(k)
        if isinstance(v,str) and v.strip(): return v.strip().split("\n")[0][:2000]
    return None
upd=None; qs=None; ti=d.get("tool_input")
if ev=="PermissionRequest" and isinstance(d.get("tool_name"),str):
    tn=d["tool_name"]
    upd={"ask":{"tool":tn[:80],"target":target(tn,ti),"ts":now}}
    if tn=="AskUserQuestion":
        qs=qs_of(ti)
        if qs: upd["ask"]["questions"]=qs; upd["ask"]["target"]=qs[0]["question"].split("\n")[0][:2000]
    kd=kind() if os.path.exists(os.path.join(base,"approvals.on")) and (qs is not None if tn=="AskUserQuestion" else whole(tn,ti)) else None
    if kd in ("interactive","bg"):
        if tn!="AskUserQuestion": upd["ask"]["target"]=ti[SHOWN[tn]].strip()
        W=W or (min(3540,limit()-30) if kd=="bg" else 570)
        aid=os.urandom(16).hex(); upd["ask"]["id"]=aid; upd["ask"]["until"]=now+W*1000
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
if aid:
    # answered in the terminal = a tool result after this point (the tool_use line itself may land just after we start)
    tp=d.get("transcript_path"); pos=None
    if isinstance(tp,str):
        try: pos=os.path.getsize(tp)
        except Exception: pos=None
    dec=os.path.join(base,"decisions",sid+".json"); end=time.time()+W; out=None; ans=None
    while time.time()<end:
        try:
            st=os.lstat(dec)
            if stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid():
                with open(dec) as f: x=json.load(f)
                if isinstance(x,dict) and x.get("id")==aid and x.get("behavior") in ("allow","deny"):
                    os.remove(dec); out=x["behavior"]; ans=x.get("answers"); break
        except Exception: pass
        if pos is not None:
            try:
                sz=os.path.getsize(tp)
                if sz<pos: break
                if sz>pos:
                    with open(tp,"rb") as fh:
                        fh.seek(pos); chunk=fh.read(min(sz-pos,4000000))
                    pos+=len(chunk)
                    if b"\"tool_result\"" in chunk: break
            except Exception: break
        time.sleep(0.25)
    f=os.path.join(base,"hooks",sid+".json")
    try:
        with open(f) as fh: cur=json.load(fh)
        a=cur.get("ask") if isinstance(cur,dict) else None
        if isinstance(a,dict) and a.get("id")==aid:
            a.pop("until",None); a.pop("id",None); write("hooks",cur)
    except Exception: pass
    if out:
        dd={"behavior":out}
        if out=="deny": dd["message"]="Not answered: the user skipped it in Agent Monitor (the dashboard)." if qs else "Denied in Agent Monitor (the dashboard)."
        if out=="allow" and qs is not None:
            # the answers, by question index, keyed by each question as Claude asked it; none at all = nothing passed on
            a=ans if isinstance(ans,list) else []; m={}
            for i,q in enumerate(ti["questions"]):
                v=a[i] if i<len(a) else None
                if isinstance(v,str) and v.strip(): m[q["question"]]=re.sub(r"[\x00-\x1f\x7f]+"," ",v).strip()[:1000]
            dd=dict(dd,updatedInput=dict(ti,answers=m)) if m else None
        if dd: sys.stdout.write(json.dumps({"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":dd}}))
'
node_js='
let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{
const fs=require("fs"),p=require("path"),os=require("os"),crypto=require("crypto");
const d=JSON.parse(s);if(!d||typeof d!=="object")return;
const sid=d.session_id||"";if(typeof sid!=="string"||!/^[0-9A-Za-z-]{8,64}$/.test(sid))return;
process.umask(0o077);const base=process.argv[1],now=Date.now(),ev=d.hook_event_name;
const write=(sub,o)=>{const dr=p.join(base,sub);fs.mkdirSync(dr,{recursive:true});const t=p.join(dr,"."+sid+"."+process.pid);fs.writeFileSync(t,JSON.stringify(o));fs.renameSync(t,p.join(dr,sid+".json"))};
const m=d.permission_mode;if(typeof m==="string"&&/^[A-Za-z]{1,32}$/.test(m))write("modes",{mode:m,ts:now,event:ev,hv:5});
const str=(v,n)=>typeof v==="string"?v.slice(0,n):null;
const STOP={cron:id=>`Agent Monitor: the user stopped this scheduled task in the dashboard. Do not do the task. Call CronDelete with id "${id}" now, then reply only: Stopped the scheduled task.`,loop:()=>"Agent Monitor: the user stopped this /loop in the dashboard. Do not do the task and do not call ScheduleWakeup again (that ends the loop). Reply only: Stopped the loop."};
if(ev==="UserPromptSubmit"&&typeof d.prompt==="string"){const sf=p.join(base,"stops",sid+".json");let x=null;
  try{const st=fs.lstatSync(sf);if(st.isFile()&&st.uid===process.getuid())x=JSON.parse(fs.readFileSync(sf,"utf8"))}catch{}
  const ts=x&&typeof x==="object"&&Array.isArray(x.tasks)?x.tasks:[];const nz=v=>v.split(/\s+/).filter(Boolean).join(" ");const pr=nz(d.prompt);
  for(const t of ts){const k=t&&typeof t==="object"&&typeof t.prompt==="string"?nz(t.prompt).slice(0,200):"";if(k.length<8||!pr.startsWith(k))continue;
    if(typeof t.until!=="number"||t.until<now)continue;if(!STOP[t.via]||typeof t.id!=="string"||!/^[0-9A-Za-z_-]{1,40}$/.test(t.id))continue;
    if(t.told){process.stdout.write(JSON.stringify({decision:"block",reason:"Agent Monitor: this scheduled task was stopped in the dashboard, so this run is skipped."}));return}
    t.told=now;try{write("stops",x)}catch{}
    process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"UserPromptSubmit",additionalContext:STOP[t.via](t.id)}}));return}
  return}
const target=i=>{if(!i||typeof i!=="object")return null;for(const k of["command","file_path","notebook_path","url","pattern","path","query","description"]){const v=i[k];if(typeof v==="string"&&v.trim())return v.trim().split("\n")[0].slice(0,2000)}return null};
const ancestors=()=>{const out=new Set();let q=process.ppid;for(let i=0;i<16&&q>1&&!out.has(q);i++){out.add(q);try{q=parseInt(require("child_process").execFileSync("ps",["-o","ppid=","-p",String(q)],{encoding:"utf8",timeout:2000}).trim()||"0",10)}catch{break}}return out};
const kind=()=>{const sd=p.join(process.env.CLAUDE_CONFIG_DIR||p.join(os.homedir(),".claude"),"sessions");let names=[],up=null;try{names=fs.readdirSync(sd)}catch{return null}for(const n of names){if(!/^[0-9]{1,10}\.json$/.test(n))continue;try{const r=JSON.parse(fs.readFileSync(p.join(sd,n),"utf8"));if(!r||r.sessionId!==sid||!Number.isInteger(r.pid)||r.pid<=1)continue;if(!up)up=ancestors();if(up.has(r.pid))return r.kind}catch{}}return null};
const SHOWN={Bash:"command",WebFetch:"url",WebSearch:"query",Read:"file_path",Glob:"pattern",Grep:"pattern"};
const HIDDEN={Bash:["dangerouslyDisableSandbox","run_in_background"],Grep:["path","glob","type"],Glob:["path"]};
const whole=(name,i)=>{const k=SHOWN[name],v=k&&i&&typeof i==="object"?i[k]:null;if((HIDDEN[name]||[]).some(x=>i&&i[x]))return false;const bad=name==="Bash"?/[\x00-\x08\x0b-\x1f\x7f]/:/[\x00-\x1f\x7f]/;return typeof v==="string"&&v.trim().length>0&&v.trim().length<=2000&&!bad.test(v.trim())};
const qsOf=i=>{const q=i&&typeof i==="object"?i.questions:null;if(!Array.isArray(q)||q.length<1||q.length>4)return null;const out=[];
  for(const x of q){if(!x||typeof x!=="object")return null;const t=x.question,o=x.options,h=x.header;
    if(typeof t!=="string"||!t.trim().length||t.length>500||/[\x00-\x09\x0b-\x1f\x7f]/.test(t))return null;
    if(!Array.isArray(o)||o.length<1||o.length>8)return null;const opts=[];
    for(const y of o){if(!y||typeof y!=="object")return null;const l=y.label,ds=y.description??"";if(typeof l!=="string"||!l.trim().length||l.length>120||typeof ds!=="string")return null;opts.push({label:l,description:ds.slice(0,300)})}
    out.push({question:t,header:typeof h==="string"?h.slice(0,40):"",multiSelect:x.multiSelect===true,options:opts})}return out};
let W=Math.max(0,Math.min(3590,parseInt(process.env.AV_APPROVE_WAIT_S||"0",10)||0));
const limit=()=>{try{const c=JSON.parse(fs.readFileSync(p.join(process.env.CLAUDE_CONFIG_DIR||p.join(os.homedir(),".claude"),"settings.json"),"utf8"));
  for(const g of c.hooks.PermissionRequest)for(const x of g.hooks||[])if(String(x.command||"").includes("agents-view-hook"))return Math.max(60,Math.min(3600,parseInt(x.timeout,10)||600))}catch{}return 600};
let aid=null,u=null,qs=null;const ti=d.tool_input;
if(ev==="PermissionRequest"&&typeof d.tool_name==="string"){const tn=d.tool_name;u={ask:{tool:tn.slice(0,80),target:target(ti),ts:now}};
  if(tn==="AskUserQuestion"){qs=qsOf(ti);if(qs){u.ask.questions=qs;u.ask.target=qs[0].question.split("\n")[0].slice(0,2000)}}
  const kd=fs.existsSync(p.join(base,"approvals.on"))&&(tn==="AskUserQuestion"?qs!==null:whole(tn,ti))?kind():null;
  if(kd==="interactive"||kd==="bg"){if(tn!=="AskUserQuestion")u.ask.target=ti[SHOWN[tn]].trim();W=W||(kd==="bg"?Math.min(3540,limit()-30):570);aid=crypto.randomBytes(16).toString("hex");u.ask.id=aid;u.ask.until=now+W*1000}}
else if(ev==="StopFailure")u={failure:{error:str(d.error,40)||"unknown",details:str(d.error_details,2000),ts:now}};
else if(ev==="PreCompact")u={compact:{trigger:str(d.trigger,10),ts:now}};
else if(ev==="PostCompact")u={compact:{trigger:str(d.trigger,10),ts:now,done:now}};
else if(ev==="SessionEnd")u={ended:{reason:str(d.reason,40)||"other",ts:now}};
const hf=p.join(base,"hooks",sid+".json");
const load=()=>{try{const c=JSON.parse(fs.readFileSync(hf,"utf8"));return c&&typeof c==="object"?c:{}}catch{return{}}};
if(u){const cur=load();if(u.compact&&!("done" in u.compact))delete cur.compact;Object.assign(cur,u);write("hooks",cur)}
if(!aid)return;
const tp=d.transcript_path;let pos=null;if(typeof tp==="string")try{pos=fs.statSync(tp).size}catch{}
const dec=p.join(base,"decisions",sid+".json"),end=Date.now()+W*1000,nap=new Int32Array(new SharedArrayBuffer(4));let out=null,ans=null;
while(Date.now()<end){
  try{const st=fs.lstatSync(dec);if(st.isFile()&&st.uid===process.getuid()){const x=JSON.parse(fs.readFileSync(dec,"utf8"));if(x&&x.id===aid&&(x.behavior==="allow"||x.behavior==="deny")){fs.unlinkSync(dec);out=x.behavior;ans=x.answers;break}}}catch{}
  if(pos!==null){let sz=-1;try{sz=fs.statSync(tp).size}catch{}if(sz<pos)break;if(sz>pos){let hit=false;try{const n=Math.min(sz-pos,4000000),b=Buffer.alloc(n),fd=fs.openSync(tp,"r");fs.readSync(fd,b,0,n,pos);fs.closeSync(fd);pos+=n;hit=b.includes("\"tool_result\"")}catch{hit=true}if(hit)break}}
  Atomics.wait(nap,0,0,250)}
const cur=load();if(cur.ask&&cur.ask.id===aid){delete cur.ask.until;delete cur.ask.id;write("hooks",cur)}
if(out){let dd={behavior:out};if(out==="deny")dd.message=qs?"Not answered: the user skipped it in Agent Monitor (the dashboard).":"Denied in Agent Monitor (the dashboard).";
  if(out==="allow"&&qs!==null){const a=Array.isArray(ans)?ans:[],m={};ti.questions.forEach((q,i)=>{const v=a[i];if(typeof v==="string"&&v.trim())m[q.question]=v.replace(/[\x00-\x1f\x7f]+/g," ").trim().slice(0,1000)});dd=Object.keys(m).length?{...dd,updatedInput:{...ti,answers:m}}:null}
  if(dd)process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PermissionRequest",decision:dd}}))}
}catch{}})'
# python3 first, node as the fallback (also when python3 is only a stub that is not installed)
# (only a decision for a prompt is ever printed: Claude Code reads it as the answer). node only when python3 cannot run at all
# (missing, or a stub): never both, so a prompt is never held twice
if command -v python3 >/dev/null 2>&1 && python3 -c "" >/dev/null 2>&1; then
  out=$(printf '%s' "$input" | python3 -c "$py" "$base" 2>/dev/null)
  printf '%s' "$out"
elif command -v node >/dev/null 2>&1; then
  printf '%s' "$input" | node -e "$node_js" "$base" 2>/dev/null
fi
exit 0
