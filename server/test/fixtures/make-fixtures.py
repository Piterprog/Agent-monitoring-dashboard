import json,os,sys
# Regenerates the synthetic Claude Code transcripts in ./claude (all content is made up; shapes follow what Claude Code writes).
# Usage: python3 server/test/fixtures/make-fixtures.py server/test/fixtures/claude
root=sys.argv[1]
P=os.path.join(root,'projects','-work-demo-app')
S1='aaaaaaaa-0000-4000-8000-000000000001'; S2='aaaaaaaa-0000-4000-8000-000000000002'
CWD='/work/demo-app'; V='9.9.9'
def base(uuid,t,parent=None,**kw):
    d={'parentUuid':parent,'isSidechain':False,'userType':'external','cwd':CWD,'sessionId':S1,'version':V,'gitBranch':'feature/demo','entrypoint':'cli','type':None,'uuid':uuid,'timestamp':f'2026-11-29T10:{t}.000Z'}
    d.update(kw); return d
def usage(i,o,cr,cw): return {'input_tokens':i,'output_tokens':o,'cache_read_input_tokens':cr,'cache_creation_input_tokens':cw,'cache_creation':{'ephemeral_5m_input_tokens':cw,'ephemeral_1h_input_tokens':0},'service_tier':'standard'}
def asst(uuid,t,content,mid,req,u,**kw):
    return base(uuid,t,type='assistant',requestId=req,message={'id':mid,'type':'message','role':'assistant','model':'claude-opus-5-5','content':content,'stop_reason':'tool_use','usage':u},**kw)
def user(uuid,t,content,**kw): return base(uuid,t,type='user',message={'role':'user','content':content},**kw)
L=[]
L.append({'type':'session-owner','accountUuid':'00000000-dead-4000-8000-0000000000aa','organizationUuid':'00000000-dead-4000-8000-0000000000bb','sessionId':S1})
L.append(base('00000001-0000-4000-8000-000000000001','00:00',type='attachment',attachment={'type':'hook_success','hookName':'SessionStart:startup','hookEvent':'SessionStart','content':'','stdout':'','stderr':'','exitCode':0,'command':'echo hi','durationMs':12}))
L.append({'type':'permission-mode','permissionMode':'acceptEdits','sessionId':S1})
L.append({'type':'mode','mode':'normal','sessionId':S1})
L.append(user('00000001-0000-4000-8000-000000000002','00:05','Add a dark mode toggle to the settings page',promptId='p-1'))
L.append({'type':'file-history-snapshot','messageId':'00000001-0000-4000-8000-000000000002','snapshot':{'messageId':'00000001-0000-4000-8000-000000000002','trackedFileBackups':{},'timestamp':'2026-11-29T10:00:05.000Z'},'isSnapshotUpdate':False})
L.append({'type':'api-request','sessionId':S1,'id':'req-0001','timestamp':'2026-11-29T10:00:06.000Z','version':V,'querySource':'repl_main_thread','shapeHash':'h1','params':{'model':'claude-opus-5-5','max_tokens':32000},'keep':1,'tail':[],'cacheControl':[],'requestDigest':'d1'})
L.append({'type':'api-request-blob','agentId':None,'hash':'b1','message':{'role':'user','content':[{'type':'text','text':'synthetic blob'}]},'sessionId':S1})
L.append(asst('00000001-0000-4000-8000-000000000003','00:08',[{'type':'thinking','thinking':'','signature':'sig'},{'type':'text','text':'I will look at the settings page first.'}],'msg_0001','req_0001',usage(3,40,9000,1200)))
L.append(asst('00000001-0000-4000-8000-000000000004','00:09',[{'type':'tool_use','id':'toolu_0001','name':'Read','input':{'file_path':'/work/demo-app/src/Settings.tsx'}}],'msg_0001','req_0001',usage(3,40,9000,1200)))
L.append(user('00000001-0000-4000-8000-000000000005','00:10',[{'type':'tool_result','tool_use_id':'toolu_0001','content':'export function Settings() {}'}],toolUseResult={'type':'text','file':{'filePath':'/work/demo-app/src/Settings.tsx','numLines':1}}))
L.append(asst('00000001-0000-4000-8000-000000000006','00:12',[{'type':'tool_use','id':'toolu_0002','name':'Bash','input':{'command':'curl -H "Authorization: Bearer sk-ant-FAKE0000000000000000" https://example.test/api','description':'probe'}}],'msg_0002','req_0002',usage(5,60,10200,300)))
L.append(user('00000001-0000-4000-8000-000000000007','00:13',[{'type':'tool_result','tool_use_id':'toolu_0002','content':'Exit code 7\ncurl: (7) Failed to connect','is_error':True}],toolUseResult={'stdout':'','stderr':'curl: (7) Failed to connect','interrupted':False}))
L.append(asst('00000001-0000-4000-8000-000000000008','00:15',[{'type':'tool_use','id':'toolu_0003','name':'Agent','input':{'description':'Find theme tokens','subagent_type':'Explore','prompt':'Find where colors are defined'}}],'msg_0003','req_0003',usage(4,80,10500,500)))
L.append(user('00000001-0000-4000-8000-000000000009','00:40',[{'type':'tool_result','tool_use_id':'toolu_0003','content':[{'type':'text','text':'Colors live in src/theme.css'}]}]))
L.append(asst('00000001-0000-4000-8000-00000000000a','00:42',[{'type':'tool_use','id':'toolu_0004','name':'Edit','input':{'file_path':'/work/demo-app/src/Settings.tsx','old_string':'a','new_string':'b'}}],'msg_0004','req_0004',usage(2,120,11000,200)))
L.append(user('00000001-0000-4000-8000-00000000000b','00:43',[{'type':'tool_result','tool_use_id':'toolu_0004','content':'The file has been updated.'}],toolUseResult={'filePath':'/work/demo-app/src/Settings.tsx','structuredPatch':[{'oldStart':1,'lines':['-a','+b','+c']}]}))
L.append(asst('00000001-0000-4000-8000-00000000000c','00:44',[{'type':'tool_use','id':'toolu_0005','name':'mcp__docs__search','input':{'query':'dark mode guidelines'}}],'msg_0005','req_0005',usage(2,30,11200,100)))
L.append(user('00000001-0000-4000-8000-00000000000d','00:45',[{'type':'tool_result','tool_use_id':'toolu_0005','content':"The user doesn't want to proceed with this tool use. The tool use was rejected",'is_error':True}]))
L.append(base('00000001-0000-4000-8000-00000000000e','00:46',type='system',subtype='turn_duration',durationMs=41000,messageCount=12,isMeta=False))
L.append(base('00000001-0000-4000-8000-00000000000f','00:46',type='system',subtype='stop_hook_summary',hookCount=1,hookInfos=[],hookErrors=[],hookAdditionalContext=[],preventedContinuation=False,stopReason='',hasOutput=False,level='suggestion',toolUseID='x'))
L.append({'type':'ai-title','aiTitle':'Dark mode toggle','sessionId':S1})
L.append({'type':'custom-title','customTitle':'demo: dark mode','sessionId':S1})
L.append({'type':'agent-name','agentName':'demo: dark mode','sessionId':S1})
L.append({'type':'agent-color','agentColor':'orange','sessionId':S1})
L.append({'type':'last-prompt','lastPrompt':'Add a dark mode toggle','leafUuid':'x','explicit':True,'sessionId':S1})
L.append(user('00000001-0000-4000-8000-000000000010','01:00','<command-name>/compact</command-name>',isMeta=True))
L.append(base('00000001-0000-4000-8000-000000000011','01:05',type='system',subtype='compact_boundary',content='Conversation compacted',isMeta=False,level='info',logicalParentUuid='x',compactMetadata={'trigger':'manual','preTokens':120000,'postTokens':9000,'durationMs':5000,'preCompactDiscoveredTools':['Read']}))
L.append(user('00000001-0000-4000-8000-000000000012','01:05','This session is being continued from a previous conversation that ran out of context. Summary: synthetic.',isCompactSummary=True,isVisibleInTranscriptOnly=True))
L.append(user('00000001-0000-4000-8000-000000000013','01:10','[Request interrupted by user]'))
L.append({'type':'permission-mode','permissionMode':'plan','sessionId':S1})
L.append({'type':'queue-operation','operation':'enqueue','timestamp':'2026-11-29T10:01:11.000Z','sessionId':S1,'content':'queued text'})
# a future line type and a known type with an unexpected shape
L.append({'type':'hologram-sync','sessionId':S1,'timestamp':'2026-11-29T10:01:12.000Z','payload':{'x':1}})
L.append({'sessionId':S1,'note':'a line with no type at all'})
L.append(base('00000001-0000-4000-8000-000000000014','01:13',type='assistant',response={'renamedField':True}))
# known lines with unknown extra fields still parse
L.append(user('00000001-0000-4000-8000-000000000015','01:20','Now also persist the choice',someFutureField={'a':[1,2]},promptSource='typed'))
L.append(asst('00000001-0000-4000-8000-000000000016','01:22',[{'type':'tool_use','id':'toolu_0006','name':'Write','input':{'file_path':'/work/demo-app/src/theme-store.ts','content':'x'}},{'type':'future_block','data':'?'}],'msg_0006','req_0006',usage(1,90,12000,400),futureTopLevel=7))
L.append(user('00000001-0000-4000-8000-000000000017','01:23',[{'type':'tool_result','tool_use_id':'toolu_0006','content':'File created'}],toolUseResult={'type':'create','filePath':'/work/demo-app/src/theme-store.ts','content':'export const a = 1;\nexport const b = 2;\n'}))
lines=[json.dumps(x,separators=(',',':')) for x in L]
lines.insert(20,'{"type":"assistant","uuid":"broken-json", "message": {')  # invalid JSON (a torn write)
lines.insert(21,'')  # blank line
lines.insert(22,'42')  # valid JSON but not an object
os.makedirs(P,exist_ok=True)
with open(os.path.join(P,S1+'.jsonl'),'w') as f:
    f.write('\n'.join(lines)+'\n')
    f.write('{"type":"assistant","uuid":"00000001-0000-4000-8000-0000000000ff","message":{"id":"msg_tr')  # truncated last line (still being written)
# sub-agent
A='a0f00000000000001'
SA=[]
def sbase(uuid,t,**kw):
    d=base(uuid,t,**kw); d['isSidechain']=True; d['agentId']=A; return d
SA.append(sbase('00000002-0000-4000-8000-000000000001','00:16',type='user',message={'role':'user','content':'Find where colors are defined'}))
SA.append(sbase('00000002-0000-4000-8000-000000000002','00:20',type='assistant',requestId='req_s001',message={'id':'msg_s001','type':'message','role':'assistant','model':'claude-haiku-5-5','content':[{'type':'tool_use','id':'toolu_s001','name':'Grep','input':{'pattern':'--color-'}}],'usage':usage(10,20,3000,800)}))
SA.append(sbase('00000002-0000-4000-8000-000000000003','00:21',type='user',message={'role':'user','content':[{'type':'tool_result','tool_use_id':'toolu_s001','content':'src/theme.css'}]}))
SA.append(sbase('00000002-0000-4000-8000-000000000004','00:39',type='assistant',requestId='req_s002',message={'id':'msg_s002','type':'message','role':'assistant','model':'claude-haiku-5-5','content':[{'type':'text','text':'Colors live in src/theme.css'}],'usage':usage(5,15,3800,0)}))
sd=os.path.join(P,S1,'subagents'); os.makedirs(sd,exist_ok=True)
open(os.path.join(sd,f'agent-{A}.jsonl'),'w').write('\n'.join(json.dumps(x,separators=(',',':')) for x in SA)+'\n')
json.dump({'agentType':'Explore','description':'Find theme tokens','toolUseId':'toolu_0003','spawnDepth':1,'finished':True,'model':'claude-haiku-5-5','isBuiltIn':True,'someFutureFlag':'x'},open(os.path.join(sd,f'agent-{A}.meta.json'),'w'))
# a broken meta.json and its sub-agent
B='b0f00000000000002'
open(os.path.join(sd,f'agent-{B}.jsonl'),'w').write(json.dumps(sbase('00000003-0000-4000-8000-000000000001','00:30',type='user',message={'role':'user','content':'Unused helper task'}),separators=(',',':'))+'\n')
open(os.path.join(sd,f'agent-{B}.meta.json'),'w').write('{"agentType": "general-purpose", "descr')
# second session: continues the first one in the background
S2L=[]
def b2(uuid,t,**kw):
    d=base(uuid,t,**kw); d['sessionId']=S2; return d
x=b2('00000001-0000-4000-8000-000000000015','01:20',type='user',message={'role':'user','content':'Now also persist the choice'}); x['requestSessionId']=S1; S2L.append(x)
S2L.append(b2('00000004-0000-4000-8000-000000000001','02:00',type='user',message={'role':'user','content':'Run the tests'},entrypoint='sdk-ts'))
S2L.append(b2('00000004-0000-4000-8000-000000000002','02:05',type='assistant',requestId='req_b001',message={'id':'msg_b001','type':'message','role':'assistant','model':'claude-sonnet-5-5','content':[{'type':'tool_use','id':'toolu_b001','name':'Bash','input':{'command':'npm test'}}],'usage':usage(7,50,5000,2000)},entrypoint='sdk-ts'))
S2L.append({'type':'continued-in','continuedInSessionId':'aaaaaaaa-0000-4000-8000-000000000009','sessionId':S2,'timestamp':'2026-11-29T10:02:10.000Z'})
open(os.path.join(P,S2+'.jsonl'),'w').write('\n'.join(json.dumps(x,separators=(',',':')) for x in S2L)+'\n')
