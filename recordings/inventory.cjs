const {execFileSync}=require('node:child_process')
const fs=require('node:fs')
const ts=require(require.resolve('typescript',{paths:[process.cwd()]}))
const rev='ce1647b'
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:64*1024*1024})
const files=git('ls-tree','-r','--name-only',rev,'src').trim().split('\n').filter(f=>/\.tsx?$/.test(f)&&!/\.(test|spec)\.|\/(__tests__|api)\//.test(f)&&(/\.tsx$/.test(f)||/^src\/lib\/(hooks|stores)\//.test(f)))
const raw=execFileSync('git',['cat-file','--batch'],{input:files.map(f=>rev+':'+f+'\n').join(''),maxBuffer:64*1024*1024})
const rows=[],counts={},pages=[]
let i=0
for(const f of files){
 const nl=raw.indexOf(10,i)
 const size=Number(raw.subarray(i,nl).toString().split(' ')[2])
 const src=raw.subarray(nl+1,nl+1+size).toString();i=nl+2+size
 const tree=ts.createSourceFile(f,src,ts.ScriptTarget.Latest,true)
 if(f.endsWith('/page.tsx'))pages.push(f)
 function add(n,kind,site){
 const line=tree.getLineAndCharacterOfPosition(n.getStart()).line+1
 const text=n.getText().replace(/\s+/g,' ').slice(0,128)
 rows.push([f,line,kind,site,text,'https://github.com/Taha-Aalam/SophionOS-Core/blob/'+rev+'/'+f.split('/').map(encodeURIComponent).join('/')+'#L'+line])
 counts[kind]=(counts[kind]||0)+1
 }
 function visit(n){
 if(ts.isJsxAttribute(n)){
 const name=n.name.getText()
 const tag=n.parent.parent.tagName.getText()
 if(/^on[A-Z]/.test(name))add(n,'Event prop',tag+'.'+name)
 else if(['action','href','formAction'].includes(name))add(n,'Destination',tag+'.'+name)
 else if(name==='disabled'&&/Pending|Loading|Busy|Saving|Submitting/i.test(n.getText()))add(n,'Pending control',tag)
 }else if(ts.isAwaitExpression(n))add(n,'Await',n.expression.expression?.getText()?.slice(0,58)||'await')
 else if(ts.isCallExpression(n)){
 const callee=n.expression.getText()
 if(/\.mutate(Async)?$/.test(callee))add(n,'Mutation',callee)
 else if(/^(router\.(push|replace|back|prefetch|refresh)|redirect|useKeyboardShortcut|useEscapeBack|useClickableProps)$/.test(callee))add(n,'Navigation or shortcut',callee)
 else if(/^(useQuery|useInfiniteQuery|useMutation)$/.test(callee)||/\.(invalidateQueries|refetchQueries|prefetchQuery|fetchQuery)$/.test(callee))add(n,'Cache or data',callee)
 else if(/^(window\.)?(setTimeout|setInterval|requestIdleCallback)$/.test(callee))add(n,'Timer',callee)
 }
 ts.forEachChild(n,visit)
 }
 visit(tree)
}
const csv=[['Source','Line','Type','Site','Snippet','Permalink'],...rows].map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\n')
fs.writeFileSync(__dirname+'/interaction-index.csv',csv+'\n')
console.log(files.length,pages.length,counts,rows.length)
console.log(pages.map(f=>f.replace(/^src\/app\/|\([^)]*\)\/|page\.tsx/g,'')).join(' '))
