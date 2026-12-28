const {build}=require('esbuild'), fs=require('fs'),path=require('path'), {chromium}=require('playwright')
const root=process.cwd(),lab=__dirname,tag=process.argv[2],dir=lab+'/'+tag
fs.mkdirSync(dir,{recursive:true})
const app=`
import React from "react"
import {createRoot} from 'react-dom/client'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {Toaster} from 'sonner'
import Inbox from '@/app/(dashboard)/inbox/page'
import Page from '@/app/(dashboard)/notes/new/page'
import {useUIStore} from '@/lib/stores/ui.store'
import {CommandPalette} from '@/components/layout/command-palette'
import {ContactCard} from '@/components/entities/contact-card'
import {useContacts,useToggleContactFavorite} from '@/lib/hooks/use-contacts'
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
noteService.create=(_,x)=>req('save',x)
contactService.toggleFavorite=async (_,id)=>{const c=await req('read');return req('star',{favorite:!c.favorite})}
contactService.update=(_,id,input)=>req('star',input)
contactService.setFavorite=(_,id,favorite)=>req('star',{favorite})
function Contacts(){
 const {data}=useContacts()
 const toggle=useToggleContactFavorite()
 return <section style={{maxWidth:540,padding:32}}>{data?.slice(0,2).map(c=><ContactCard key={c.id} contact={c} onToggleFavorite={(id,favorite)=>toggle.mutate(favorite===undefined?id:{id,favorite})}/> )}</section>
}
function Lab(){
 const [show,open]=React.useState(false)
 return <QueryClientProvider client={client}><Toaster/>{show?(mode==='inbox'?<Inbox/>:mode==='note'?<Page/>:mode==='contact'?<Contacts/>:<><button style={{margin:64,padding:12,border:"1px solid"}} onPointerEnter={()=>setTimeout(()=>useUIStore.getState().setCommandPaletteIntent?.(true),100)} onClick={useUIStore.getState().openCommandPalette}>Search</button><CommandPalette/></>):<button style={{margin:32,padding:12,border:'1px solid'}} onClick={()=>open(true)}>Open {mode}</button>}</QueryClientProvider>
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
await build({stdin:{contents:app,loader:'tsx',resolveDir:root},bundle:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},outfile:dir+'/app.js',loader:{'.css':'empty'},plugins:[{name:'fixture',setup(b){
b.onResolve({filter:/^(next\/(navigation|image|dynamic)|@\/components\/providers\/auth-provider|@\/lib\/supabase\/client)$/},a=>({path:a.path,namespace:'mock'}))
b.onLoad({filter:/.*/,namespace:'mock'},a=>({resolveDir:root,loader:'tsx',contents:a.path==='next/dynamic'?`import React from 'react';export default f=>{const Component=React.lazy(()=>f().then(m=>({default:m})));return p=><React.Suspense fallback={null}><Component {...p}/></React.Suspense>}`:`export function useAuth(){return {user:{id:'fixture'}}};export const usePathname=()=>'/dashboard',useSearchParams=()=>new URLSearchParams(location.search),useRouter=()=>({push:url=>document.querySelector('#route').textContent=url,prefetch:()=>{}});export default 'img';export const createClient=()=>{throw Error('unexpected DB request')}`}))
}}]})
const browser=await chromium.launch()
try{for(const mode of (process.argv.slice(3).length?process.argv.slice(3):['note','contact','palette'])){
 for(let i=0;i<3;i++){
 let fail=i===2, rows=5000, favorite=false,requests=[],errors=[]
 const context=await browser.newContext({viewport:{width:1120,height:620},...(!i||fail?{recordVideo:{dir,size:{width:1120,height:620}}}:{})})
 const p=await context.newPage();p.setDefaultTimeout(6500)
 p.on('pageerror',e=>{errors.push(e.message);console.log('error',e.message.slice(0,180))})
 p.on('console',msg=>{if(['error','warning'].includes(msg.type()))console.log(msg.text().slice(0,180))})
 await p.route('**/*',async route=>{
 const u=new URL(route.request().url()),key=u.pathname.split('/').pop()
 if(key==='app.js'||key==='style.css')return route.fulfill({path:(key==='app.js'?dir:lab)+'/'+key})
 if(!u.pathname.startsWith('/fixture/'))return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel=stylesheet href=/style.css><style>body{font-family:Arial,sans-serif}#route{margin:20px}</style><div id=root></div><div id=route></div><script src=/app.js></script>'})
 const payload=route.request().postDataJSON();requests.push(key)
 await new Promise(r=>setTimeout(r,mode==='inbox'&&key==='resource'?1500:450))
 if(fail&&['save','star',mode==='inbox'?'resource':'goal'].includes(key))return route.fulfill({status:503,json:{}})
 if(key==='star')favorite=payload.favorite
 const row=n=>({id:key+'-'+n,name:n?'Sample '+key+' '+n:'Alex Morgan',created_at:new Date().toISOString(),status:key==='task'?'active':'inbox',role:'Researcher',favorite:n?false:favorite})
 let json=['read','star'].includes(key)?{...row(0),id:'contact-0'}:key==='save'?{...payload,id:'saved',slug:'draft'}:['types','notebooks'].includes(key)?[]:Array.from({length:mode==='inbox'&&['note','resource','project'].includes(key)?2:rows},(_,j)=>row(j))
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
 if(mode==='note'){
 result.title=await clickTime(open,()=>!!document.querySelector('input[placeholder]'))
 await p.locator('input').first().fill('Quarterly goals')
 await p.waitForTimeout(790)
 result.save=await clickTime(p.getByRole('button',{name:/save/i}).first(),fail?()=>!!document.querySelector('[data-sonner-toast]'):()=>!!document.querySelector('#route').textContent)
 if(fail&&await p.locator('input').first().inputValue()!=='Quarterly goals')throw Error('lost draft')
 }else if(mode==='inbox'){result.row=await clickTime(open,()=>document.body.innerText.includes('Alex Morgan'));await p.waitForTimeout(1400);await p.getByRole('button',{name:'Process'}).first().click();console.log('process form', (await p.locator('body').ariaSnapshot()).slice(0,520))}else if(mode==='contact'){
 await open.click()
 const star=p.locator('button[aria-label*="favorite" i]').first()
 await star.waitFor()
 await p.waitForTimeout(240)
 result.star=await clickTime(star,fail?()=>!!document.querySelector('[data-sonner-toast]')||!!document.querySelector('button .fill-yellow-400'):()=>!!document.querySelector('button .fill-yellow-400'))
 await p.waitForTimeout(1200)
 console.log('favorite',favorite,await star.getAttribute('aria-label'));if((await p.locator('button .fill-yellow-400').count()>0)!==!fail)throw Error('star mismatch')
 }else{
 await open.click();await p.waitForTimeout(1100);result.idle=requests.length
 if(mode==='hover'){await p.getByText('Search',{exact:true}).hover();await p.waitForTimeout(650);await p.getByText('Search',{exact:true}).click()}else await p.keyboard.press('Control+k');await p.locator('[cmdk-input]').waitFor()
 const t=await p.evaluate(()=>performance.now())
 await p.locator('[cmdk-input]').fill('Alex')
 await p.waitForFunction(()=>!!document.querySelector('[cmdk-item]')?.textContent.includes('Alex'))
 result.firstResult=Math.round(await p.evaluate(()=>performance.now())-t)
 }
 await p.waitForTimeout(550)
 }finally{
 console.log(JSON.stringify({...result,requests,errors}))
 if(!i||fail){await p.screenshot({path:dir+'/'+mode+i+'.png'});console.log((await p.locator('body').ariaSnapshot()).slice(0,290))}
 await context.close();if(!i||fail)await p.video().saveAs(dir+'/'+mode+i+'.webm')
 }
 }
}}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})