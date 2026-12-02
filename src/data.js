export async function api(path,{body,...options}={}){
  const response=await fetch(path,{...options,headers:{'Content-Type':'application/json',...options.headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const result=await response.json()
  if(!response.ok){const error=new Error(result.error?.message||`요청 실패 (${response.status})`);error.status=response.status;error.code=result.error?.code;throw error}
  return result
}
export async function loadListings(){
  const [list,last]=await Promise.all([api('/api/complexes'),api('/api/jobs/latest')])
  const complexes=list.complexes
  const data=await Promise.all(complexes.map(c=>api(`/api/complexes/${encodeURIComponent(c.complex_no)}/listings`)))
  // Only the matching job owns this policy. Older snapshots must retain their historical scope.
  const limitFor=id=>last.job&&id===last.job.id?{max_groups:last.job.max_groups}:{}
  return {complexes,maxGroups:list.max_groups,latest:last.job,data:data.map(entry=>({...entry,
    snapshot:entry.snapshot?{...entry.snapshot,...limitFor(entry.snapshot.id)}:null,
    latest_attempt:entry.latest_attempt?{...entry.latest_attempt,...limitFor(entry.latest_attempt.job_id)}:null,
  }))}
}
