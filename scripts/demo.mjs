import { mkdtemp, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createApp } from '../dist/server/src/server/app.js'
import { openDatabase } from '../dist/server/src/server/storage.js'
import { initializeAccounts } from '../dist/server/src/server/accounts.js'
import { readConfig } from '../dist/server/src/server/config.js'

const config=await readConfig(new URL('../config/example.yaml',import.meta.url))
const extra = process.argv.slice(2)
for (const id of extra) {
  if (!Object.hasOwn(config.plugins,id)) throw Error('没有找到插件 '+id+'，请先 npm run build')
  config.plugins[id].enabled=true
}
config.server={port:0,httpsOrigins:[]}
const root=await mkdtemp(join(await realpath(tmpdir()), 'wetwo-demo-'))
const dataDir=join(root,'data')
const people=['小满','小夏'].map((name,i)=>({name,handle:['moon','star'][i],password:randomUUID().slice(0,18)}))
let app
try {
  const db=await openDatabase(dataDir)
  try {await initializeAccounts(db,people)} finally {db.close()}
  app=(await createApp({config,dataDir})).app
  const origin=await app.listen({host:'127.0.0.1',port:0})
  console.log('临时演示，仅限本机。请在普通窗口和无痕窗口分别打开 '+origin)
  if(!process.env.WETWO_SMOKE)for(const person of people)console.log(person.name+'    '+person.handle+'    '+person.password)
  console.log('打开「一起」→「双人极光」，两边分别点亮星星。Ctrl+C 结束后删除本次演示。')
  if(!process.env.WETWO_SMOKE)await new Promise(resolve=>{
    for (const name of ['SIGINT','SIGTERM','disconnect'])process.once(name,resolve)
  })
  else {
    const session=await fetch(origin+'/api/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(people[0])})
    if(!session.ok)throw Error('演示登录失败')
    const cookie=session.headers.get('set-cookie').split(';')[0]
    for(const id of extra)if(!(await fetch(origin+'/api/'+id+'/',{headers:{cookie}})).ok)throw Error('演示插件不可用')
    console.log('Demo ready')
  }
} finally {
  await app?.close()
  await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:125})
}
