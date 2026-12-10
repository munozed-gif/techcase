import json, glob, os, re, datetime
S='/tmp/claude-0/s/993495510431/scratchpad'
CASE='e3f44c8d-87e3-48b7-9aa5-a488dcad5241'
rows={}
for f in glob.glob(S+'/**/usage.jsonl', recursive=True):
    d=os.path.dirname(f)
    for l in open(f):
        if not l.strip(): continue
        r=json.loads(l)
        if r.get('case_id')!=CASE: continue
        obj=None
        p=os.path.join(d, r['id']+'.prompt.md')
        if os.path.exists(p):
            t=open(p, errors='ignore').read()
            m=re.search(r'^(?:Name|Object)\s*:\s*([A-Z][A-Z0-9_/]{3,})', t, re.M)
            if m: obj=m.group(1)
        rows[r['id']]=(r,obj)
def phase(f):
    if f in ('sap_implementation','dev_plan','migration','prototype','sap_diagnostics'): return 'development'
    if f=='sap_live_check': return 'test'
    if re.match(r'^(spec|context_analyze|blueprint|sap_coverage|proposal_validation)',f): return 'design'
    return 'other'
vals=[]
for id,(r,obj) in sorted(rows.items(), key=lambda x:x[1][0]['at']):
    end=datetime.datetime.fromisoformat(r['at'].replace('Z','+00:00'))
    secs=max(1,float(r.get('seconds') or 1))
    st=end-datetime.timedelta(seconds=secs)
    f=r.get('feature') or 'other'
    ph=phase(f)
    if f=='other' and obj: ph='development'
    q=lambda s: "null" if s is None else "'"+str(s).replace("'","''")+"'"
    vals.append(f"({q(r.get('project_id'))},{q(obj)},'{ph}','ai:{f}',{q(r.get('user_id'))},'{st.isoformat()}','{end.isoformat()}',{secs},{q(id)},{q(f)})")
import json as J
out=[]
for id,(r,obj) in sorted(rows.items(), key=lambda x:x[1][0]['at']):
    end=datetime.datetime.fromisoformat(r['at'].replace('Z','+00:00')); secs=max(1,float(r.get('seconds') or 1)); st=end-datetime.timedelta(seconds=secs)
    f=r.get('feature') or 'other'; ph=phase(f)
    if f=='other' and obj: ph='development'
    out.append(dict(case_id=CASE,project_id=r.get('project_id'),object_name=obj,phase=ph,category='machine',source='session',kind='ai:'+f,user_id=r.get('user_id'),started_at=st.isoformat(),ended_at=end.isoformat(),duration_s=round(secs,1),model='claude-session',reconstructed=True,meta={'src':'session_log','id':id,'feature':f}))
J.dump(out,open(S+'/recon/step1.json','w'))
if 0: print("insert into effort_events(case_id,project_id,object_name,phase,category,source,kind,user_id,started_at,ended_at,duration_s,model,reconstructed,meta)\nselect '"+CASE+"'::uuid,v.p::uuid,v.o,v.ph,'machine','session',v.k,v.u::uuid,v.s::timestamptz,v.e::timestamptz,v.d,'claude-session',true,jsonb_build_object('src','session_log','id',v.id,'feature',v.f)\nfrom (values\n"+",\n".join(vals)+"\n) v(p,o,ph,k,u,s,e,d,id,f);")
import sys; print(len(vals), sum(1 for v in rows.values() if v[1]), file=sys.stderr)
