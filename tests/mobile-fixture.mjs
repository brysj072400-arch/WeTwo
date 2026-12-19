import { cp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

// Keep download tests independent of personal signing keys and real Android releases.
export async function fixtureApp(dir, existingAssets) {
  const assets = existingAssets ?? join(dir, 'client')
  if (!existingAssets) await cp(new URL('../dist/client/',import.meta.url), assets, { recursive:true })
  const android = join(dir,'android')
  await mkdir(android,{recursive:true})
  const payload=Buffer.from([80,75,3,4,0,0,0,0,0,0])
  const sha256=createHash('sha256').update(payload).digest('hex')
  await writeFile(join(android,sha256+'.apk'),payload)
  await writeFile(join(android,'release.json'),JSON.stringify({
    versionName:'1.3.0',versionCode:13,minSdk:26,notes:'示例更新',sha256,size:payload.length
  }))
  return assets
}
