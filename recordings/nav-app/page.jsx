"use client"
import {useRouter} from "next/navigation"
import {useClickableProps as useOriginal} from '../original'
import {useClickableProps} from '../clickable'
function Card({before}){
 const router=useRouter()
 const href='/projects/launch'
 const go=()=>router.push(href)
 const original=useOriginal(go)
 const intent=useClickableProps(go,()=>router.prefetch(href))
 return <div style={{width:300,padding:16,borderRadius:10,border:'1px solid #ccc',marginBottom:18,cursor:'pointer'}} onClick={go} {...(before?original:intent)}>Project launch · {before?'Before':'After'}</div>
}
export default function Page(){return <main><h1>Project navigation test</h1><Card before/><Card/></main>}