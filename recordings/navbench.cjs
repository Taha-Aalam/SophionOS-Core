const {chromium}=require('playwright')
;(async()=>{
const browser=await chromium.launch()
try {
for(const i of [0,1,2])for(const version of ['Before','After']){
 const context=await browser.newContext({viewport:{width:900,height:480},...(i===0?{recordVideo:{dir:__dirname+'/navvideo',size:{width:900,height:480}}}:{})})
 const p=await context.newPage()
 p.on('pageerror',e=>console.error(e.message))
 let prefetch=0, clicked=false
 await p.route('**/projects/launch*',async r=>{
 if(!clicked)prefetch++
 await new Promise(resolve=>setTimeout(resolve,350))
 if(!clicked&&i===2)return r.abort()
 return r.continue()
 })
 await p.goto('http://127.0.0.1:3377/')
 await p.waitForTimeout(450)
 const card=p.getByText(new RegExp(version))
 await card.hover()
 await p.waitForTimeout(850)
 clicked=true
 let t=await p.evaluate(()=>performance.now())
 await card.click()
 await p.waitForFunction(()=>document.querySelector('h1')?.textContent!=='Project navigation test',null,{timeout:6000})
 const feedback=await p.evaluate(()=>performance.now())
 await p.getByRole('heading',{name:'Project launch',exact:true}).waitFor({timeout:6000})
 console.log({version,i,prefetch,feedback:Math.round(feedback-t),detail:Math.round(await p.evaluate(()=>performance.now())-t)})
 await p.waitForTimeout(450)
 await context.close()
 if(!i)await p.video().saveAs(__dirname+'/navvideo/'+version+'.webm')
}
}finally{await browser.close()}
})()