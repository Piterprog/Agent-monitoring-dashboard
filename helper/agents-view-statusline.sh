#!/bin/sh
# Agent Monitor statusline helper — saves Claude Code's rate-limit info for the dashboard.
# Reads the statusline JSON on stdin, writes ~/.agents-view/limits.json atomically,
# then runs your previous statusline ($AV_WRAPPED_STATUSLINE) with the same input.
# It must never fail or slow Claude Code down: every step is best-effort.
input=$(cat)
dir="${AV_STATE_DIR:-$HOME/.agents-view}"
mkdir -p "$dir" 2>/dev/null
tmp="$dir/.limits.$$"
line=""
extract='
import json,sys,time
try:
    d=json.loads(sys.stdin.read())
except Exception:
    sys.exit(1)
if not isinstance(d,dict): sys.exit(1)
def obj(v):
    return v if isinstance(v,dict) else {}
def num(v):
    return isinstance(v,(int,float)) and not isinstance(v,bool)
def w(x):
    if not isinstance(x,dict): return None
    p=x.get("used_percentage")
    if not num(p): p=x.get("utilization")
    if not num(p): return None
    r=x.get("resets_at")
    return {"usedPct":p,"resetsAt":r if num(r) else None}
rl=obj(d.get("rate_limits"))
out={"ts":int(time.time()*1000),"sessionId":d.get("session_id")}
for k,n in (("five_hour","fiveHour"),("seven_day","sevenDay"),("seven_day_sonnet","sevenDaySonnet"),("seven_day_opus","sevenDayOpus")):
    v=w(rl.get(k))
    if v: out[n]=v
ms=rl.get("model_scoped")
if isinstance(ms,list):
    m=[]
    for e in ms:
        v=w(e)
        nm=obj(e).get("display_name") or obj(e).get("name")
        if v and isinstance(nm,str): m.append({"name":nm[:60],"usedPct":v["usedPct"],"resetsAt":v["resetsAt"]})
    if m: out["modelScoped"]=m[:10]
c=obj(d.get("cost")).get("total_cost_usd")
if c is not None: out["costUsd"]=c
p=obj(d.get("context_window")).get("used_percentage")
if p is not None: out["contextPct"]=p
sp=w(rl.get("spend_limit"))
if sp:
    so=obj(rl.get("spend_limit"))
    for k,n in (("used_usd","usedUsd"),("limit_usd","limitUsd")):
        if num(so.get(k)): sp[n]=so[k]
    if isinstance(so.get("period"),str): sp["period"]=so["period"][:20]
    out["spendLimit"]=sp
import os
# a render without rate limits (Claude Code sends them only now and then) keeps the last windows that have not reset yet
try:
    pv=json.load(open(os.path.join(os.environ["AV_DIR"],"limits.json")))
    for k in ("fiveHour","sevenDay","spendLimit"):
        x=obj(pv.get(k))
        if k not in out and num(x.get("usedPct")) and num(x.get("resetsAt")) and x["resetsAt"]>time.time(): out[k]=x
except Exception: pass
# this session: whitelisted fields only, one small file per session (never paths, env or transcript)
import os,re
sid=d.get("session_id")
if isinstance(sid,str) and re.match(r"^[A-Za-z0-9-]{8,64}$",sid):
    st={"ts":out["ts"]}
    e=obj(d.get("effort")).get("level")
    if isinstance(e,str) and re.match(r"^[a-z]{1,12}$",e): st["effort"]=e
    t=obj(d.get("thinking")).get("enabled")
    if isinstance(t,bool): st["thinking"]=t
    if isinstance(d.get("fast_mode"),bool): st["fast"]=d["fast_mode"]
    co=obj(d.get("cost"))
    if num(co.get("total_lines_added")) and num(co.get("total_lines_removed")): st["lines"]={"added":co["total_lines_added"],"removed":co["total_lines_removed"]}
    if num(co.get("total_api_duration_ms")): st["apiMs"]=co["total_api_duration_ms"]
    cw=obj(d.get("context_window"))
    if num(cw.get("remaining_percentage")): st["contextLeftPct"]=cw["remaining_percentage"]
    if isinstance(d.get("exceeds_200k_tokens"),bool): st["exceeds200k"]=d["exceeds_200k_tokens"]
    pc=obj(d.get("prompt_cache"))
    if isinstance(pc.get("warm"),bool):
        st["cache"]={"warm":pc["warm"],"expiresAt":pc.get("expires_at") if num(pc.get("expires_at")) else None,"hitRatio":pc.get("hit_ratio") if num(pc.get("hit_ratio")) else None}
    wt=obj(d.get("worktree"))
    if isinstance(wt.get("name"),str): st["worktree"]={"name":wt["name"][:80],"branch":str(wt.get("branch") or "")[:120],"originalBranch":str(wt.get("original_branch") or "")[:120]}
    pr=obj(d.get("pr"))
    if num(pr.get("number")) and isinstance(pr.get("url"),str) and pr["url"].startswith("https://"):
        st["pr"]={"number":pr["number"],"url":pr["url"][:300]}
        if isinstance(pr.get("review_state"),str): st["pr"]["reviewState"]=pr["review_state"][:30]
    try:
        sd=os.path.join(os.environ["AV_DIR"],"status")
        os.makedirs(sd,exist_ok=True)
        f=os.path.join(sd,sid+".json")
        with open(f+".tmp","w") as fh: fh.write(json.dumps(st))
        os.replace(f+".tmp",f)
    except Exception: pass
print(json.dumps(out))
'
node_extract='let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{let d;try{d=JSON.parse(s)}catch{process.exit(1)}const ob=v=>v&&typeof v==="object"&&!Array.isArray(v)?v:{};if(!d||typeof d!=="object"||Array.isArray(d))process.exit(1);const rl=ob(d.rate_limits);const num=v=>typeof v==="number"&&isFinite(v);const w=x=>{x=ob(x);let p=x.used_percentage;if(!num(p))p=x.utilization;if(!num(p))return null;return{usedPct:p,resetsAt:num(x.resets_at)?x.resets_at:null}};const o={ts:Date.now(),sessionId:d.session_id};for(const[k,n]of[["five_hour","fiveHour"],["seven_day","sevenDay"],["seven_day_sonnet","sevenDaySonnet"],["seven_day_opus","sevenDayOpus"]]){const v=w(rl[k]);if(v)o[n]=v}if(Array.isArray(rl.model_scoped)){const m=[];for(const e of rl.model_scoped){const v=w(e),nm=ob(e).display_name||ob(e).name;if(v&&typeof nm==="string")m.push({name:nm.slice(0,60),usedPct:v.usedPct,resetsAt:v.resetsAt})}if(m.length)o.modelScoped=m.slice(0,10)}if(d.cost&&d.cost.total_cost_usd!=null)o.costUsd=d.cost.total_cost_usd;if(d.context_window&&d.context_window.used_percentage!=null)o.contextPct=d.context_window.used_percentage;const sp=w(rl.spend_limit);if(sp){const so=ob(rl.spend_limit);if(num(so.used_usd))sp.usedUsd=so.used_usd;if(num(so.limit_usd))sp.limitUsd=so.limit_usd;if(typeof so.period==="string")sp.period=so.period.slice(0,20);o.spendLimit=sp}try{if(!process.env.AV_DIR)throw 0;const pv=JSON.parse(require("fs").readFileSync(require("path").join(process.env.AV_DIR,"limits.json"),"utf8"));for(const k of["fiveHour","sevenDay","spendLimit"]){const x=ob(pv[k]);if(!(k in o)&&num(x.usedPct)&&num(x.resetsAt)&&x.resetsAt>Date.now()/1000)o[k]=x}}catch{}const sid=d.session_id;if(typeof sid==="string"&&/^[A-Za-z0-9-]{8,64}$/.test(sid)){const st={ts:o.ts};const e=ob(d.effort).level;if(typeof e==="string"&&/^[a-z]{1,12}$/.test(e))st.effort=e;const t=ob(d.thinking).enabled;if(typeof t==="boolean")st.thinking=t;if(typeof d.fast_mode==="boolean")st.fast=d.fast_mode;const co=ob(d.cost);if(num(co.total_lines_added)&&num(co.total_lines_removed))st.lines={added:co.total_lines_added,removed:co.total_lines_removed};if(num(co.total_api_duration_ms))st.apiMs=co.total_api_duration_ms;const cw=ob(d.context_window);if(num(cw.remaining_percentage))st.contextLeftPct=cw.remaining_percentage;if(typeof d.exceeds_200k_tokens==="boolean")st.exceeds200k=d.exceeds_200k_tokens;const pc=ob(d.prompt_cache);if(typeof pc.warm==="boolean")st.cache={warm:pc.warm,expiresAt:num(pc.expires_at)?pc.expires_at:null,hitRatio:num(pc.hit_ratio)?pc.hit_ratio:null};const wt=ob(d.worktree);if(typeof wt.name==="string")st.worktree={name:wt.name.slice(0,80),branch:String(wt.branch||"").slice(0,120),originalBranch:String(wt.original_branch||"").slice(0,120)};const pr=ob(d.pr);if(num(pr.number)&&typeof pr.url==="string"&&pr.url.startsWith("https://")){st.pr={number:pr.number,url:pr.url.slice(0,300)};if(typeof pr.review_state==="string")st.pr.reviewState=pr.review_state.slice(0,30)}try{const fs=require("fs"),path=require("path");if(!process.env.AV_DIR)throw 0;const sd=path.join(process.env.AV_DIR,"status");fs.mkdirSync(sd,{recursive:true});const f=path.join(sd,sid+".json");fs.writeFileSync(f+".tmp",JSON.stringify(st));fs.renameSync(f+".tmp",f)}catch{}}console.log(JSON.stringify(o))})'
# python3 first, node as the fallback (also when python3 is only the macOS stub that is not installed)
if command -v python3 >/dev/null 2>&1 && printf '%s' "$input" | AV_DIR="$dir" python3 -c "$extract" > "$tmp" 2>/dev/null; then
  mv -f "$tmp" "$dir/limits.json" 2>/dev/null
elif command -v node >/dev/null 2>&1 && printf '%s' "$input" | AV_DIR="$dir" node -e "$node_extract" > "$tmp" 2>/dev/null; then
  mv -f "$tmp" "$dir/limits.json" 2>/dev/null
fi
rm -f "$tmp" 2>/dev/null
if [ -n "$AV_WRAPPED_STATUSLINE" ]; then
  printf '%s' "$input" | sh -c "$AV_WRAPPED_STATUSLINE" 2>/dev/null
else
  if [ -f "$dir/limits.json" ] && command -v python3 >/dev/null 2>&1; then
    line=$(python3 -c 'import json,sys
try:
  d=json.load(open(sys.argv[1]));p=[]
  if "fiveHour" in d: p.append("5h %d%%"%round(d["fiveHour"]["usedPct"]))
  if "sevenDay" in d: p.append("wk %d%%"%round(d["sevenDay"]["usedPct"]))
  print("⚡ "+" · ".join(p) if p else "")
except Exception: pass' "$dir/limits.json" 2>/dev/null)
  elif [ -f "$dir/limits.json" ] && command -v node >/dev/null 2>&1; then
    line=$(node -e 'try{const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")),p=[];if(d.fiveHour)p.push("5h "+Math.round(d.fiveHour.usedPct)+"%");if(d.sevenDay)p.push("wk "+Math.round(d.sevenDay.usedPct)+"%");console.log(p.length?"⚡ "+p.join(" · "):"")}catch{}' "$dir/limits.json" 2>/dev/null)
  fi
  printf '%s\n' "$line"
fi
exit 0
