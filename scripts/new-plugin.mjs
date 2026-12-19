import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const id = process.argv[2] ?? ''
const title = (process.argv[3] || (id==='moon-note' ? '月光便签' : '我们的新点子')).trim()
if (!/^[a-z][a-z0-9-]{1,39}$/.test(id) || ['platform','auth','health','bootstrap','app-shell','downloads','constructor','prototype','ready','heartbeat','error','open','message','con','aux','nul','prn'].includes(id) || /^(com|lpt)[1-9]$/.test(id)) {
  throw Error('用法：npm run plugin:new -- moon-note 月光便签。用小写字母开头，只含小写字母、数字或连字符，长度 2–40。')
}
if (!title || title.length>32 || /[<>\r\n]/.test(title)) throw Error('名称需在 1 到 32 个字之间')
const root=resolve(import.meta.dirname,'..','plugins',id)
await mkdir(root, {recursive:false})
const put=(file,body)=>writeFile(join(root,file),body,{flag:'wx'})
await put('plugin.json',JSON.stringify({id,name:title,apiVersion:1,version:'1.0.0',client:true},null,2)+'\n')
for (const name of ['Card.vue', 'server.ts']) {
  const source = await readFile(join(import.meta.dirname, 'templates/note', name + '.template'), 'utf8')
  await put(name, source.replaceAll('__ID__', id).replaceAll('__TABLE__', id.replaceAll('-', '_')))
}
await put('client.ts',`import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import Card from './Card.vue'
export default {
  home: [{area:'quick',placement:'together',order:3,component:Card}]
} satisfies ClientPlugin
`)
console.log('已创建 plugins/'+id+'。用 npm run build 并执行 npm run demo -- '+id+' 查看。长期启用请在 config/config.yaml 的 plugins 下添加 '+id+': { enabled: true } 并重启服务。')
