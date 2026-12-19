// Original ribbon heart. All geometry fits the Android adaptive icon's 66 dp safe circle.
import { writeFile, mkdir } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const ribbon = 'M54 79C41 71 25 61 25 46C25 31 43 24 54 38L62 48C66 53 70 52 74 49C71 60 61 60 55 53L48 45C41 36 32 41 34 50C36 59 47 68 54 73C63 67 75 57 81 46C83 59 66 73 54 79Z'
const glint = 'M68 24Q69.8 35 80 37Q69.8 38.4 68 50Q66.2 38.4 56 37Q66.2 35 68 24Z'
const front = [ribbon,glint]
const bg = 'M0 0H108V108H0Z'
const dusk = ['#4026B2','#8651EE','#F269A7','#FFAD8B']
const pearl = ['#FFFFFF','#FFF5F9','#FFE4EA']
const colors = ['#FFFCEE','#FFEFAE']
const palette = [dusk,pearl,colors]
const tracks = [[24,14,83,96],[33,34,65,79],[63,23,74,50]]
const steps = c => c.map((color,i) => [color,+(i/(c.length-1)).toFixed(4)])
const gradient = n => {
  const [x,y,x2,y2]=tracks[n]
  return `<linearGradient id="g${n}" gradientUnits="userSpaceOnUse" x1="${x}" y1="${y}" x2="${x2}" y2="${y2}">${steps(palette[n]).map(([c,o])=>`<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`
}
const vector = (d,i) => {
  if (i===undefined) return `    <path android:fillColor="#FFFFFFFF" android:pathData="${d}"/>\n`
  const [x,y,x2,y2]=tracks[i]
  return `    <path android:pathData="${d}">
        <aapt:attr name="android:fillColor">
            <gradient android:type="linear" android:startX="${x}" android:startY="${y}" android:endX="${x2}" android:endY="${y2}">
${steps(palette[i]).map(([c,o])=>`                <item android:color="${c}" android:offset="${o}"/>`).join('\n')}
            </gradient>
        </aapt:attr>
    </path>
`
}
const res = 'android/app/src/main/res/'
const save = async (name,content) => {
  const target=resolve(root,res+name)
  await mkdir(dirname(target),{recursive:true})
  await writeFile(target,content)
}
const xml = (paths,small=false) => `<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt"
    android:width="${small?24:108}dp" android:height="${small?24:108}dp" android:viewportWidth="${small?64:108}" android:viewportHeight="${small?64:108}">
${small?'    <group android:translateX="-22" android:translateY="-20">\n':''}${paths}${small?'    </group>\n':''}</vector>
`
const monochrome = front.map(p=>vector(p)).join('')
await save('drawable/orbit_field.xml',xml(vector(bg,0)))
await save('drawable/hut.xml',xml(front.map((p,i)=>vector(p,i+1)).join('')))
await save('drawable/orbit_mono.xml',xml(monochrome))
await save('drawable/ic_notification.xml',xml(monochrome,true))
await save('mipmap-anydpi/ic_launcher.xml',`<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/orbit_field"/>
    <foreground android:drawable="@drawable/hut"/>
    <monochrome android:drawable="@drawable/orbit_mono"/>
</adaptive-icon>
`)
for (const n of [180,192,512]) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n*2}" height="${n*2}" viewBox="11 11 86 86">
    <defs>${palette.map((_,i)=>gradient(i)).join('')}</defs>
    ${[bg,...front].map((path,i)=>`<path fill="url(#g${i})" d="${path}"/>`).join('')}
  </svg>`
  await sharp(Buffer.from(svg)).resize(n,n).removeAlpha().png().toFile(resolve(root,'public/icon-'+n+'.png'))
}
