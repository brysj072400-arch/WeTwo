<script setup lang="ts">
import { computed, ref } from 'vue'
import { RotateCcw } from '@lucide/vue'
import { still } from '../../src/client/lib/atmosphere.js'
import { unpackDrawing, type Point } from './drawing.js'
const props = defineProps<{ first?:string | null; second?:string | null; edit?:boolean; thumbnail?:boolean; archive?:boolean; theatre?:boolean }>()
const replay = ref(0)
const playing = computed(() => !props.edit && !props.thumbnail && !still.value && (!props.archive || replay.value > 0))
function path(points:Point[]) {
  const p = points[0]
  if (points.length === 1) return 'M'+p.x+' '+p.y+'l.1 .1'
  let d = 'M'+p.x+' '+p.y
  for(let j=1;j<points.length-1;j++) {
    const a=points[j], b=points[j+1]
    d+=' Q'+a.x+' '+a.y+' '+(a.x+b.x)/2+' '+(a.y+b.y)/2
  }
  const end=points[points.length-1]
  return d+' L'+end.x+' '+end.y
}
const lines = computed(() => {
  const segments = [props.first,props.second].flatMap((value,i) => unpackDrawing(value).map(points => ({ points, user:i })))
  const total = segments.reduce((sum,item) => sum+item.points.length,0)
  let delay=0
  return segments.map(({ points, user }) => {
    const duration = 120 + points.length / total * Math.min(1950,total*26)
    const style = { '--ink-delay': delay+'ms', '--ink-time': duration+'ms',
      '--light': user===0 ? '#ffdd9b' : '#93ebff', '--shine': user===0 ? '#ff9d69' : '#8aabff' }
    delay+=duration
    const step=Math.max(6,Math.floor(points.length/9))
    return { path:path(points), user, style, stars:points.filter((_,i)=>i%step===0 || i===points.length-1) }
  })
})
</script>
<template>
  <div class="starlines" :class="{ 'ink-animate': playing }">
    <svg :key="replay" viewBox="0 0 480 260" role="img" :aria-label="second && first ? '两个人一起画的星光' : '手绘星光'">
      <g v-for="(line,n) in lines" :key="n" :style="line.style" :class="line.user ? 'ink-reply':'ink-first'">
        <path class="ink-glow" :d="line.path" pathLength="1"/>
        <path class="ink-solid" :d="line.path" pathLength="1"/>
        <g class="ink-tips">
          <path v-for="(p,k) in line.stars" :key="k" :transform="'translate('+p.x+' '+p.y+') scale('+(k%3===0 ? 1 : .6)+')'"
            d="M0-8Q1-1 6 0Q1 1 0 8Q-1 1-6 0Q-1-1 0-8" />
        </g>
      </g>
    </svg>
    <slot />
    <button v-if="!edit && !thumbnail && !theatre && !still" type="button" aria-label="重放星光画" @click="replay++"><RotateCcw :size="15"/></button>
  </div>
</template>
<style scoped>
.starlines { position:relative; overflow:hidden; border-radius:16px; isolation:isolate; background:radial-gradient(ellipse at 72% 110%, #945b91, transparent 59%),linear-gradient(156deg,#0b1130,#233464 70%,#373868); }
.starlines::before { content:''; position:absolute; inset:0; pointer-events:none; background-image:radial-gradient(circle,#ffffffbb .45px,transparent 1px),radial-gradient(circle,#ffdbbbaa .5px,transparent 1px),radial-gradient(circle,#94deff88 .6px,transparent 1px); background-size:49px 81px,127px 47px,57px 29px; background-position:11px 8px,34px 37px,0 0; transform:rotate(17deg) scale(1.7); opacity:.55; }
.starlines svg { display:block; overflow:visible; position:relative; }
.starlines > svg { width:100%; height:auto; aspect-ratio:480/260; }
.ink-glow,.ink-solid { fill:none; stroke:var(--light); stroke-width:3.1; stroke-linecap:round; stroke-linejoin:round; }
.ink-glow { stroke:var(--shine); --intensity:.27; opacity:.27; stroke-width:10; }
.ink-tips { fill:#fffbe3; }
.ink-animate .ink-glow,.ink-animate .ink-solid { animation:ink-flow var(--ink-time) linear var(--ink-delay) backwards; }
.ink-first .ink-tips { fill:#fff6d6; }
.ink-reply .ink-tips { fill:#d5fcff; }
.ink-animate .ink-tips { animation:ink-stars .42s ease-out calc(var(--ink-delay) + var(--ink-time)) backwards; }
.starlines > button[aria-label="重放星光画"] { z-index:2; display:grid; place-items:center; border:none; border-radius:50%; cursor:pointer; position:absolute; width:44px; height:44px; top:2px; right:2px; color:#fff; background:radial-gradient(circle,#0b0e2f9c 48%,transparent 51%); }
@keyframes ink-flow { from { stroke-dasharray:1 1; stroke-dashoffset:1; opacity:0; } 1% { opacity:var(--intensity,1); } to { stroke-dasharray:1 1; stroke-dashoffset:0; } }
@keyframes ink-stars { from { opacity:0; } to { opacity:1; } }
</style>
