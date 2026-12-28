const {build}=require('esbuild'), fs=require('fs'),path=require('path'), {chromium}=require('playwright')
const root=process.cwd(),lab=__dirname,tag=process.argv[2],dir=lab+'/'+tag
fs.mkdirSync(dir,{recursive:true})
const app=`
import React from "react"
import {createRoot} from 'react-dom/client'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {Toaster} from 'sonner'
import {NetworkContent} from '@/app/(dashboard)/dashboard/network/network-content'
import * as hooks from '@/lib/hooks/use-notes'
import {MyDayContent} from '@/app/(dashboard)/my-day/my-day-content'
import {DashboardContent} from '@/app/(dashboard)/dashboard/dashboard-content'
import Knowledge from '@/app/(dashboard)/knowledge/page'
import {knowledgeService} from '@/lib/services/knowledge.service'
import {OnboardingContent} from '@/app/onboarding/onboarding-content'
import {userSettingsService} from '@/lib/services/user-settings.service'
import {NotesContent} from '@/app/(dashboard)/notes/notes-content'
import {NoteDetailContent} from '@/app/(dashboard)/notes/[id]/note-detail-content'
import {useProjects,useUpdateProject,useUpdateProjectStatus} from '@/lib/hooks/use-projects'
import {useGoals,useUpdateGoal} from '@/lib/hooks/use-goals'
import {useTasks,useUpdateTask} from '@/lib/hooks/use-tasks'
import {KanbanBoard} from '@/components/views/kanban-board'
import {contactService} from '@/lib/services/contact.service'
import {noteService} from '@/lib/services/note.service'
import {topicService} from '@/lib/services/topic.service'
import {areaService} from '@/lib/services/area.service'
import {taskService} from '@/lib/services/task.service'
import {goalService} from '@/lib/services/goal.service'
import {projectService} from '@/lib/services/project.service'
import {resourceService} from '@/lib/services/resource.service'
const mode=location.pathname.slice(1)
const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:300000}}})
const req=async (key,body)=>{const r=await fetch('/fixture/'+key,body?{method:'POST',body:JSON.stringify(body)}:{});if(!r.ok)throw Error('Please try again');return r.json()}
for(const [k,svc] of Object.entries({contact:contactService,note:noteService,topic:topicService,area:areaService,task:taskService,goal:goalService,project:projectService,resource:resourceService}))svc.list=()=>req(k)
topicService.enrichWithCounts=x=>x
noteService.listTypes=()=>req('types')
noteService.listNotebooks=()=>req('notebooks')
noteService.getByIdentifier=()=>req('detail')
noteService.getRelatedByNotebook=async()=>[]
noteService.restore=(_,id)=>req('restore',{ids:[id]})
noteService.changeSelection=(_,ids)=>req('batch',{ids})
noteService.update=(_,id,input)=>req('editNote',input)
resourceService.listArchived=async()=>[]
topicService.listArchived=async()=>[]
goalService.update=(_,id,input)=>req('editGoal',input)
projectService.update=(_,id,input)=>req('editProject',{id,...input})
userSettingsService.setOnboardingState=async(_,input)=>{await req('persist',input);sessionStorage.setItem('wizard',JSON.stringify(input))}
taskService.listArchived=async()=>[]
taskService.update=(_,id,input)=>req('editTask',{id,...input})
taskService.create=(_,input,options)=>req('create',{...input,rowId:options?.starterTaskId})
for(const k of ['notes','topics','resources'])knowledgeService[k]=(_,q)=>req('find'+k,{q})
knowledgeService.search=async (id,q)=>{
 const [notes,resources,topics]=await Promise.all(['notes','resources','topics'].map(k=>knowledgeService[k](id,q)))
 return {notes,resources,topics,counts:{notes:notes.length,resources:resources.length,topics:topics.length}}
}
function Selection(){
 const {data}=hooks.useNotes({includeArchived:true})
 const legacy=hooks.useRestoreNote()
 const selection=hooks['useNoteSelection']?.()
 const [waiting,set]=React.useState(false)
 const [ids,left]=React.useState(['note-0','note-1','note-2'])
 const restore=async()=>{
 set(true)
 try{
 if(selection){const confirmed=await selection.mutateAsync({ids,action:'restore'});left(ids.filter(id=>!confirmed.has(id)))}
 else {for(const id of ids)await legacy.mutateAsync(id);left([])}
 }catch{}finally{set(false)}
 }
 return !data?null:<><h2>Archived notes</h2>{data.slice(0,3).map(row=><p key={row.id}>{row.name} · {row.is_archived?'Archived':'Active'}</p>)}<button disabled={waiting||!ids.length} onClick={restore}>{waiting?'Saving':'Restore '+ids.length}</button></>
}
function TaskEdit(){
 const {data}=useTasks(), update=useUpdateTask()
 const [label,set]=React.useState('Ready')
 if(!data)return null
 const save=()=>{set('Saving');update.mutateAsync({id:data[0].id,input:{name:'Revised title',due_date:'2027-01-14'}}).then(()=>set('Finished'),()=>set('Retry'))}
 return <><h2>{data[0].name}</h2><p>{data[0].due_date||'No due date'}</p><button onClick={save}>Save task</button><p role="status">{label}</p></>
}
function Edit(){
 const {data}=useProjects({status:'all'}),{data:goals}=useGoals({status:'all'})
 const project=useUpdateProject(),goal=useUpdateGoal(),move=useUpdateProjectStatus()
 const [msg,set]=React.useState('')
 if(!data||!goals)return null
 if(mode==='board')return <><button onClick={()=>move.mutate({id:'project-0',status:'active'})}>Start first</button><button onClick={()=>move.mutate({id:'project-1',status:'active'})}>Start second</button><button onClick={()=>move.mutate({id:'project-0',status:'planning'})}>Reverse first</button><KanbanBoard projects={data.slice(0,2)} areas={[]}/><p id="status">{data[0].status} {data[1].status}</p></>
 const row=mode==='goal'?goals[0]:data[0]
 return <><h2>{row.name}</h2><button onClick={()=>{set('Saving');(mode==='goal'?goal:project).mutateAsync({id:row.id,input:{name:'April launch'}}).then(()=>set('Finished'),()=>set('Retry'))}}>Save {mode}</button><p role="status">{msg}</p></>
}
const initialState=JSON.parse(sessionStorage.getItem('wizard')||'null')||{current_step:'tasks',draft:{goal_id:'goal-0',project_id:'project-0'}}
function Wizard(){useTasks();return <OnboardingContent initialState={initialState}/>}
function Lab(){
 const [show,open]=React.useState(false)
 return <QueryClientProvider client={client}><Toaster/>{show?<main style={{padding:24}}>{mode==='selection'?<NotesContent/>:mode==='inline'?<TaskEdit/>:mode==='bulk'?<Selection/>:mode==='network'?<NetworkContent/>:mode==='day'?<MyDayContent/>:mode==='dashboard'?<DashboardContent/>:mode==='knowledge'?<Knowledge/>:mode==='tasks'?<Wizard/>:mode==='note'?<><button onClick={()=>open(false)}>Close editor</button><NoteDetailContent/></>:<Edit/>}</main>:<button onClick={()=>open(true)}>Open {mode}</button>}</QueryClientProvider>
}
createRoot(document.querySelector('#root')).render(<Lab/>)
`
async function main(){
if(!fs.existsSync(lab+'/style.css')){
 const resolve=m=>require.resolve(m,{paths:[root]})
 const postcss=require(require.resolve('postcss',{paths:[resolve('@tailwindcss/postcss')]}))
 const from=root+'/src/app/globals.css'
 const css=await postcss([require(resolve('@tailwindcss/postcss'))()]).process(fs.readFileSync(from,'utf8'),{from})
 fs.writeFileSync(lab+'/style.css',css.css)
}
if(process.env.REUSE)fs.copyFileSync(path.join(lab,process.env.REUSE,'app.js'),dir+'/app.js')
else await build({stdin:{contents:app,loader:'tsx',resolveDir:root},bundle:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},outfile:dir+'/app.js',loader:{'.css':'empty'},plugins:[{name:'fixture',setup(b){
b.onResolve({filter:/^(next\/(navigation|image|dynamic)|@\/components\/providers\/auth-provider|@\/lib\/supabase\/client)$/},a=>({path:a.path,namespace:'mock'}))
b.onLoad({filter:/.*/,namespace:'mock'},a=>({resolveDir:root,loader:'tsx',contents:a.path==='next/dynamic'?`import React from 'react';export default f=>{const Component=React.lazy(()=>f().then(m=>({default:m})));return p=><React.Suspense fallback={null}><Component {...p}/></React.Suspense>}`:`export function useAuth(){return {user:{id:'fixture'}}};export const useParams=()=>({id:"draft"}),usePathname=()=>'/dashboard',useSearchParams=()=>new URLSearchParams(location.search),useRouter=()=>({push:url=>document.querySelector('#route').textContent=url,prefetch:()=>{}});export default 'img';export const createClient=()=>{throw Error('unexpected DB request')}`}))
}}]})
const browser=await chromium.launch()
try{for(const mode of (process.argv.slice(3).length?process.argv.slice(3):['tasks','project','goal','board','dashboard','knowledge','note','bulk','day','network','inline'])){
 for(let i=0;i<3;i++){
 let state={}, failed=false, writes=[], rowIds=[]
 let fail=i===2, rows=5000, favorite=false,requests=[],errors=[]
 const context=await browser.newContext({viewport:{width:1120,height:620},...(!i||fail?{recordVideo:{dir,size:{width:1120,height:620}}}:{})})
 const p=await context.newPage();p.setDefaultTimeout(mode==='selection'?8000:45000)
 p.on('pageerror',e=>{errors.push(e.message);console.log('error',e.message.slice(0,180))})
 p.on('console',msg=>{if(['error','warning'].includes(msg.type()))console.log(msg.text().slice(0,180))})
 await p.route('**/*',async route=>{
 const u=new URL(route.request().url()),key=u.pathname.split('/').pop()
 if(key==='flow.css')return route.fulfill({path:root+'/node_modules/@xyflow/react/dist/style.css'})
 if(key==='app.js'||key==='style.css')return route.fulfill({path:(key==='app.js'?dir:lab)+'/'+key})
 if(!u.pathname.startsWith('/fixture/'))return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel=stylesheet href=/flow.css><link rel=stylesheet href=/style.css><style>body{font-family:Arial,sans-serif}#route{margin:20px} main>button,#root>button{border:1px solid;padding:10px;margin:10px} main>h2{font-size:24px}</style><div id=root></div><div id=route></div><script src=/app.js></script>'})
 const payload=route.request().postDataJSON();requests.push(key)
 if(key==='create')rowIds.push(payload.rowId)
 if(payload)writes.push([key,payload.name||payload.status||payload.q||payload.content?.slice(-65)])
 await new Promise(r=>setTimeout(r,['resource','findtopics'].includes(key)&&['dashboard','knowledge','network'].includes(mode)?1650:mode==='board'&&payload?.id==='project-0'&&payload.status==='active'?1050:450))
 if(fail&&!failed&&(key==='restore'?payload.ids[0]==='note-1':mode==='board'?payload?.id==='project-1':key==='create'?payload.name==='Second':key===({network:'resource',day:'editTask',inline:'editTask',dashboard:'resource',knowledge:'findtopics',goal:'editGoal',project:'editProject',note:'editNote'})[mode])){failed=true;return route.fulfill({status:503,json:{}})}
 const row=(k,n)=>({...(mode==='network'&&k==='task'&&n<40?{project_id:'project-'+n}:{}),id:k+'-'+n,type:'article',user_id:'fixture',name:n?'Sample '+k+' '+n:'North Star '+k,created_at:'2026-11-01T00:00:00Z',updated_at:'2026-11-01T00:00:00Z',status:k==='project'?'planning':k==='task'?'todo':'inbox',is_archived:mode==='selection'||mode==='bulk'||mode==='knowledge'&&k==='note'&&n>1,slug:'draft-'+n,...state[k+'-'+n]})
 let json
 if(key==='restore'||key==='batch'){
 const ids=payload.ids.filter(id=>!fail||failed||id!=='note-1');if(fail&&key==='batch')failed=true
 for(const id of ids)state[id]={is_archived:false}
 json=key==='batch'?ids:row('note',Number(ids[0].slice(5)))
 }else if(key.startsWith('edit')){
 const k=key.slice(4).toLowerCase(),n=Number(payload.id?.split('-')[1]||0)
 json={...row(k,n),...payload};state[json.id]=json
 }else if(key==='detail')json=row('note',0)
 else if(key.startsWith('find'))json=payload.q==='North'?[row(key.slice(4,-1),0)]:[]
 else if(key==='create'||key==='persist')json={...payload,id:'new-'+payload.name}
 else json=Array.from({length:mode==='selection'?(key==='note'?3:key==='task'?rows:2):mode==='network'&&key==='task'?1000:(mode==='dashboard'||mode==='day'||mode==='inline'?key==='task':mode==='tasks'?key==='task':mode==='knowledge'||mode==='note'||mode==='bulk'?key==='note':['project','goal'].includes(key))?rows:['types','notebooks'].includes(key)?0:2},(_,j)=>row(key,j))
 await route.fulfill({json})
 })
 await p.goto('http://localhost/'+mode+'?areaId=area-1')
 const clickTime=async (locator,check)=>{
 const start=await p.evaluate(()=>performance.now())
 await locator.click()
 await p.waitForFunction(check)
 return Math.round((await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>r(performance.now())))))-start)
 }
 const open=p.getByText('Open '+mode), result={mode,i}
 try{
 const now=()=>p.evaluate(()=>performance.now())
 const seen=async (start,check)=>{await p.waitForFunction(check);return Math.round(await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>r(performance.now()))))-start)}
 if(mode==='selection'){
 await open.click()
 await p.getByRole('tab',{name:/Archive/i}).first().click()
 await p.getByRole('button',{name:/Select notes/i}).click()
 for(const name of ['North Star note','Sample note 1','Sample note 2'])await p.getByRole('checkbox',{name:'Select '+name,exact:true}).click()
 const restore=p.getByRole('button',{name:'Restore',exact:true}).first()
 const start=await now();await restore.click()
 if(fail){
 await p.getByText('1 selected',{exact:true}).waitFor()
 await p.getByRole('checkbox',{name:'Select Sample note 1',exact:true}).waitFor()
 await restore.click()
 }
 result.clear=await seen(start,()=>!document.body.innerText.includes('selected')&&!!document.querySelector('[data-type=success]'))
 if(Object.keys(state).length!==3)throw Error('missing selected rows')
 }else if(mode==='inline'){
 await open.click();const save=p.getByText('Save task');await save.waitFor()
 const start=await now();await save.click()
 result.patch=await seen(start,()=>document.body.innerText.includes('Revised title'))
 result.settled=await seen(start,()=>/Finished|Retry/.test(document.body.innerText))
 await p.waitForTimeout(750)
 if(await p.locator('h2').innerText()!==(fail?'North Star task':'Revised title')||(await p.locator('main p').first().innerText())!==(fail?'No due date':'2027-01-14'))throw Error('task mismatch')
 }else if(mode==='bulk'){
 await open.click();const go=p.getByText('Restore 3');await go.waitFor()
 result.restore=await clickTime(go,fail?()=>!!document.querySelector('[data-type=error]'):()=>document.body.innerText.includes('Restore 0'))
 await p.waitForTimeout(800)
 if(fail){result.retry=await p.locator('main button').innerText();await p.locator('main button').click();await p.getByText('Restore 0').waitFor()}
 }else if(mode==='network'){
 const start=await now();await open.click()
 if(!fail||!tag.startsWith('before')){
 result.graph=await seen(start,()=>!!document.querySelector('.react-flow__node'))
 }
 await p.waitForTimeout(2100)
 if(fail&&!tag.startsWith('before')){await p.getByRole('button',{name:'Try again',exact:true}).first().click();await p.waitForTimeout(2100)}
 result.nodes=await p.locator('.react-flow__node').count();result.summary=await p.locator('main p').first().innerText()
 }else if(mode==='day'){
 await open.click()
 await p.getByText('Your day is clear',{exact:false}).first().waitFor()
 result.plan=await clickTime(p.getByRole('button',{name:'Plan My Day'}).first(),()=>!!document.querySelector('main input[type=text]')&&document.body.textContent.includes('North Star task'))
 result.rows=await p.locator('main button[aria-label*="focus" i]').count()
 await p.locator('main input[type=text]').first().fill('task 4999')
 await p.getByText('Sample task 4999',{exact:true}).first().waitFor()
 await p.locator('main button[aria-label*="focus" i]').last().click()
 await p.waitForTimeout(1650)
 result.focused=!!state['task-4999']?.is_focused
 if(result.focused===fail)throw Error('focus mismatch')
 }else if(mode==='dashboard'){
 const t=await now();await open.click()
 await p.waitForTimeout(0)
 if(!fail||!tag.startsWith('before')){
 result.greeting=await seen(t,()=>!!document.querySelector('header h1'))
 result.panel=await seen(t,()=>document.body.innerText.includes('Execution Load'))
 }
 await p.waitForTimeout(1800)
 if(fail&&!tag.startsWith('before')){await p.getByRole('button',{name:'Try again',exact:true}).first().click();await p.getByText('Knowledge Pipeline',{exact:true}).first().waitFor()}
 }else if(mode==='tasks'){
 await open.click()
 for(const [i,name] of ['First','Second','Third'].entries()){
 if(i)await p.getByText('Add task',{exact:true}).click()
 await p.locator('input[placeholder^=Task]').nth(i).fill(name)
 }
 await p.waitForTimeout(600)
 const next=p.getByText('Continue',{exact:true})
 result.advance=await clickTime(next,fail?()=>!!document.querySelector('[data-type=error]'):()=>document.body.innerText.includes('your daily focus'))
 if(fail){
 if(!tag.startsWith('before')){
 await p.waitForFunction(()=>!!sessionStorage.getItem('wizard'));await p.reload();await open.click()
 if(await p.locator('input[placeholder^=Task]').first().inputValue()!=='Second')throw Error('lost failed row')
 }
 await next.click();await p.waitForFunction(()=>document.body.innerText.includes('your daily focus'))
 if(!tag.startsWith('before')){result.reusedId=!!rowIds[1]&&rowIds[1]===rowIds[3]&&rowIds.length===4;if(!result.reusedId)throw Error('row mismatch')}}
 }else if(mode==='knowledge'){
 await open.click()
 const input=p.locator('input').first();await input.waitFor();await p.waitForTimeout(2200);await p.getByText('Sample note 1',{exact:true}).first().waitFor()
 const t=await now();await input.fill('North')
 if(!fail||!tag.startsWith('before'))result.row=await seen(t,()=>!document.body.innerText.includes('Sample note 1')&&document.body.innerText.includes('North Star note'))
 await p.waitForTimeout(2250)
 if(fail&&!tag.startsWith('before'))await p.getByRole('button',{name:'Try again',exact:true}).first().click()
 await input.fill('Missing')
 await p.waitForTimeout(400)
 await input.fill('North')
 await p.waitForTimeout(1850)
 if((!fail||!tag.startsWith('before'))&&!await p.getByText('North Star note',{exact:true}).count())throw Error('stale search')
 }else if(mode==='board'){
 await open.click();const first=p.getByText('Start first');await first.waitFor()
 const start=await now();await first.click();await p.getByText('Start second').click();await p.getByText('Reverse first').click()
 result.moves=await seen(start,()=>document.querySelector('#status').innerText==='planning active')
 await p.waitForTimeout(2200)
 result.final=await p.locator('#status').innerText();result.server=[state['project-0']?.status,state['project-1']?.status||'planning']
 }else if(mode==='note'){
 await open.click();const editor=p.locator('[contenteditable=true]').first();await editor.waitFor();await editor.fill('New paragraph')
 const t=await now()
 result.saved=await seen(t,fail?()=>!!document.querySelector('[data-type=error]'):()=>document.body.innerText.includes('Saved'))
 if(fail&&!tag.startsWith('before')){await p.getByRole('button',{name:'Try again',exact:true}).first().click();await p.getByText('Saved',{exact:true}).first().waitFor()}
 await editor.fill('Edit in flight');await p.waitForTimeout(500);await editor.fill('Latest edit');await p.waitForTimeout(1130)
 result.latest=(await editor.innerText()).includes('Latest edit')
 await editor.fill('Before exit');await p.waitForTimeout(120);await p.getByText('Close editor').click();await p.waitForTimeout(1200)
 result.flushed=!!state['note-0']?.content?.includes('Before exit');if(!tag.startsWith('before')&&(!result.latest||!result.flushed))throw Error('lost content')
 }else{
 await open.click()
 const save=p.getByText('Save '+mode,{exact:true});await save.waitFor()
 result.settled=await clickTime(save,()=>/Finished|Retry/.test(document.body.innerText))
 await p.waitForTimeout(780)
 if(await p.locator('h2').innerText()!==(fail?'North Star '+mode:'April launch'))throw Error('rollback')
 }
 await p.waitForTimeout(550)
 }catch(e){console.log('FAILED',mode,e.message.slice(0,200));process.exitCode=1}finally{
 console.log(JSON.stringify({...result,requests,writes,errors}))
 if(!i||fail){await p.screenshot({path:dir+'/'+mode+i+'.png'});console.log((await p.locator('body').ariaSnapshot()).slice(0,290))}
 await context.close();if(!i||fail)await p.video().saveAs(dir+'/'+mode+i+'.webm')
 }
 }
}}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})