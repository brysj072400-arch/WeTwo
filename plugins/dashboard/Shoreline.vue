<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { still, theatreOpen } from '../../src/client/lib/atmosphere.js'
import { drawShore, glow, randomSequence, star, type Pen } from './shore.js'
const props = defineProps<{ photo?:boolean; lights?:number; pulse?:number; staticArt?:boolean; theatre?:boolean }>()
const layer = ref<HTMLCanvasElement>()
const sky = ref<HTMLCanvasElement>()
const root = ref<HTMLElement>()
let background: Pen | null = null
let c: Pen | null = null
let observer: IntersectionObserver | undefined
let visible=false
let frame=0, previous=0, sparkAt=-5000
let pointerX=530, pointerY=109
let started=0
const random=randomSequence(914)
const twinkles=Array.from({length:34},()=>[random()*800,10+random()*196,random()*6,1+random()*2.6])
const reflections=Array.from({length:28},()=>[600+(random()-.5)*86,306+random()*86,random()*6,1+random()*2.6])
function showBase() {
  if(!background) return
  background.clearRect(0,0,800,470)
  if (!props.photo) drawShore(background,220621)
}
function shoot(x=495,y=102) {
  pointerX=x
  pointerY=y
  sparkAt=performance.now()
  sync()
}
function touch(e:MouseEvent) {
  if (!root.value || still.value || props.staticArt) return
  const box=root.value.getBoundingClientRect()
  const scale=Math.max(box.width/800,box.height/470)
  shoot((e.clientX-box.left+(800*scale-box.width)*.64)/scale,(e.clientY-box.top+(470*scale-box.height)*.34)/scale)
}
function draw(t:number) {
  if(!c) return
  c.clearRect(0,0,800,470)
  const v=still.value ? 0 : (t-started)*.001
  const a=props.lights ?? 0
  const pulse=still.value ? 9 : (t-sparkAt)*.001
  const wave=(n:number)=>(1+Math.sin(n))*.5
  c.globalCompositeOperation='lighter'
  if (!props.photo) {
    c.save()
    c.translate(395,245)
    c.rotate(-.27+.105*Math.sin(v*.69))
    const light=c.createLinearGradient(0,0,208,0)
    light.addColorStop(0,'#ffcd986e');light.addColorStop(1,'#ffda9800')
    c.fillStyle=light
    c.beginPath();c.moveTo(0,0);c.lineTo(208,-24);c.lineTo(208,23);c.fill()
    c.restore()
    for (const [x,y,p,size] of reflections) {
      c.fillStyle='#ffcf86'
      c.globalAlpha=.58*wave(v*1.75+p)
      c.fillRect(x+Math.sin(v*1.8+p)*6,y,size*3,1.6)
    }
    c.globalAlpha=1
  }
  for(const [x,y,p,r] of twinkles) {
    const alpha=wave(p+v*1.36)
    c.globalAlpha=.22+.68*alpha
    star(c,x,y,r*(.8+alpha),'#f8f0ff')
  }
  c.globalAlpha=1
  if (a===3) {
    c.save()
    c.strokeStyle='#ffe0b8d9'
    c.lineWidth=1.6
    if (pulse<1.1) c.setLineDash([Math.max(.05,216*pulse/1.1),280])
    c.beginPath()
    c.moveTo(358,116)
    c.bezierCurveTo(380,117,418,107,433,90)
    c.bezierCurveTo(446,73,420,71,431,85)
    c.bezierCurveTo(438,69,457,76,433,96)
    c.bezierCurveTo(475,85,486,44,508,58)
    c.stroke()
    c.restore()
  }
  for (let n=0;n<2;n++) {
    if (!(a & (n+1))) continue
    const [x,y] = n ? [508,58] : [358,116]
    const size=9+wave(v*1.66+n)*2
    glow(c,x,y,size*3,n?'#8fcaff':'#ff9c62',.78)
    star(c,x,y,size,'#ffe8bf')
  }
  const cycle=(v+10.4)%12
  if (!still.value && !props.staticArt && cycle<1.35) {
    const x=704-cycle*310,y=8+cycle*113
    const tint=c.createLinearGradient(x,y,x+135,y-48)
    tint.addColorStop(0,'#fff0e2');tint.addColorStop(1,'#ffc4e300')
    c.globalAlpha=Math.sin(cycle/1.35*Math.PI)
    c.strokeStyle=tint;c.lineWidth=1.75;c.beginPath();c.moveTo(x,y);c.lineTo(x+135,y-48);c.stroke()
    star(c,x,y,4,'#ffeec0')
    c.globalAlpha=1
  }
  if(pulse>=0 && pulse<2.3) {
    const progress=pulse/2.3
    for(let i=0;i<42;i++){
      const angle=i*2.4, spread=1-(1-progress)**3
      const r=(24+(i*53)%130)*spread
      const x=pointerX+Math.cos(angle)*r
      const y=pointerY+Math.sin(angle)*r*.69+progress*progress*90
      c.globalAlpha=(1-progress)**1.4
      star(c,x,y,2.1+(i%4),i%3===0?'#ff9f9e':'#ffdf99')
    }
    c.globalAlpha=1
    glow(c,pointerX,pointerY,72,'#ffd4a5',.68*(1-progress)**3)
  }
  c.globalCompositeOperation='source-over'
}
function run(t:number) {
  if(t-previous >= (t-sparkAt<1700 ? 16 : 40)) { draw(t); previous=t }
  frame=requestAnimationFrame(run)
}
function sync() {
  cancelAnimationFrame(frame)
  frame=0
  if(!visible || document.hidden || !c || (theatreOpen.value && !props.theatre)) return
  previous=performance.now()
  draw(previous)
  if(!still.value && !props.staticArt) frame=requestAnimationFrame(run)
}
onMounted(()=>{
  started=performance.now()
  background=layer.value?.getContext('2d')??null
  c=sky.value?.getContext('2d')??null
  background?.scale(1.5,1.5)
  showBase()
  if('IntersectionObserver' in window && root.value) {
    observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;sync()})
    observer.observe(root.value)
  } else {visible=true;sync()}
  document.addEventListener('visibilitychange',sync)
})
watch(()=>props.photo,()=>{showBase();sync()})
watch(()=>props.lights,sync)
watch([still,theatreOpen],sync)
watch(()=>props.pulse, value=>{if(value)shoot(props.lights===3?433:504,95)})
onBeforeUnmount(()=>{
  observer?.disconnect()
  cancelAnimationFrame(frame)
  document.removeEventListener('visibilitychange',sync)
})
</script>
<template>
  <div ref="root" class="seascape" aria-hidden="true" @click="touch">
    <canvas ref="layer" width="1200" height="705"></canvas>
    <canvas ref="sky" width="800" height="470"></canvas>
  </div>
</template>
<style scoped>
.seascape,.seascape canvas { display:block; position:absolute; inset:0; width:100%; height:100%; }
.seascape { overflow:hidden; user-select:none; -webkit-tap-highlight-color:transparent; }
.seascape canvas { object-fit:cover; object-position:64% 34%; pointer-events:none; }
</style>
