import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../dist/server/src/server/app.js'
import { seed,workspace,ephemeralConfig } from './support.mjs'
test('双人极光分开点亮、重试、跨日、撤销与共享开关',async t=>{
  const {dir,close}=await workspace(t)
  const accounts=await seed(dir)
  const config=await ephemeralConfig()
  config.server.port=4321
  const {app}=await createApp({dataDir:dir,config})
  close(()=>app.close())
  const origin='http://127.0.0.1:4321',host='127.0.0.1:4321'
  const path='/api/aurora/'
  assert.equal((await app.inject({url:path,headers:{host}})).statusCode,401)
  const [a,b]=await Promise.all(accounts.map(async account=>{
    const login=await app.inject({method:'POST',url:'/api/auth/login',headers:{host,origin},payload:account})
    const cookie=login.headers['set-cookie'].split(';')[0]
    const csrf=(await app.inject({url:'/api/bootstrap',headers:{cookie,host}})).json().csrf
    return (payload,url=path)=>app.inject({url,method:payload?'PUT':'GET',headers:{host,origin,cookie,'x-csrf-token':csrf},payload})
  }))
  const {day}= (await a()).json()
  assert.match(day,/^20/)
  assert.equal((await a({day:'2001-01-01',lit:true})).statusCode,409)
  for(let i=0;i<2;i++)assert.deepEqual((await a({day,lit:true})).json(),{day,mine:true,theirs:false})
  assert.deepEqual((await b()).json(),{day,mine:false,theirs:true})
  assert.deepEqual((await b({day,lit:true})).json(),{day,mine:true,theirs:true})
  assert.deepEqual((await a({day,lit:false})).json(),{day,mine:false,theirs:true})
  const toggle='/api/settings/modules/aurora'
  assert.equal((await b({visible:false},toggle)).statusCode,200)
  assert.equal((await a()).statusCode,404)
  assert.equal((await a({visible:true},toggle)).statusCode,200)
  assert.equal((await b()).json().mine,true)
})
