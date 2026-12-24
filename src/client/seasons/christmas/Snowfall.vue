<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ night: boolean; still: boolean; paused: boolean }>()
const canvas = ref<HTMLCanvasElement>()
let ctx: CanvasRenderingContext2D | null
let width = 0, height = 0, frame = 0, last = 0, time = 0
let welcomed = false
interface Flake { x:number; y:number; phase:number; r:number; depth:number; crystal:boolean }
let flakes: Flake[] = []
const sparks: { x:number; y:number; at:number }[] = []

function resize() {
  const el = canvas.value
  if (!ctx || !el) return
  width = el.clientWidth
  height = el.clientHeight
  const scale = Math.min(devicePixelRatio || 1, 2)
  el.width = Math.round(width * scale)
  el.height = Math.round(height * scale)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  const count = width < 380 ? 62 : width < 768 ? 82 : width < 1100 ? 112 : 150
  flakes = Array.from({ length: count }, (_, i) => {
    const depth = [.22, .36, .6, 1][i % 4]
    return { x: Math.random() * width, y: Math.random() * height, phase: Math.random() * 6.28,
      r: .42 + depth * (1 + Math.random()), depth, crystal: i % 12 === 3 }
  })
  paint(0)
}

function burst(x:number, y:number) {
  if (sparks.length >= 3) sparks.shift()
  sparks.push({ x, y, at:time })
}
function touch(event: MouseEvent) {
  // Passive click, not pointerdown: scrolling and drawing must never fire bursts.
  if (props.paused || props.still || !props.night || !event.detail || !(event.target instanceof Element)) return
  if (!event.target.closest('.winter-scene, .entrance-art, .night-cover, .pair-brand') ||
      event.target.closest('button, input, textarea, dialog')) return
  burst(event.clientX, event.clientY)
}

function paint(dt: number) {
  const c = ctx
  if (!c || !height || !width) return
  c.clearRect(0, 0, width, height)
  c.fillStyle = c.strokeStyle = props.night ? '#edfaff' : '#448599'
  c.lineWidth = .85
  for (const f of flakes) {
    const w = time * (.52 + f.depth * .38) + f.phase
    f.y += dt * (10 + 30 * f.depth)
    if (f.y > height + 8) { f.y = -8; f.x = Math.random() * width }
    const x = f.x + Math.sin(w) * (9 + 18 * f.depth)
    // Pale snow on reading pages stays in the margins, never over chat or photos.
    if (!props.night && x > 15 && x < width - 15 && f.y > 54) continue
    c.globalAlpha = (props.night ? .82 : .45) * (.28 + .55 * f.depth + .13 * Math.sin(w * 2))
    c.beginPath()
    if (f.crystal) {
      c.save()
      c.translate(x, f.y)
      c.rotate(w * .58)
      const r = f.r * 2.75
      for (let i = 0; i < 6; i++) {
        c.moveTo(0, 0); c.lineTo(r, 0)
        c.moveTo(.76*r, -.23*r); c.lineTo(.5*r, 0); c.lineTo(.76*r, .23*r)
        c.rotate(Math.PI / 3)
      }
      c.stroke()
      c.restore()
    } else {
      c.arc(x, f.y, f.r, 0, 2*Math.PI)
      c.fill()
    }
  }
  if (!welcomed && time >= 1 && props.night) {
    welcomed = true
    const art = document.querySelector('.winter-scene:not(.winter-photo)')?.getBoundingClientRect()
    if (art && art.top >= 0 && art.bottom < height) burst(art.left + art.width * .4, art.top + art.height * .37)
  }
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i], t = (time - s.at) / .94
    if (t >= 1) { sparks.splice(i, 1); continue }
    for (let n = 0; n < 30; n++) {
      const angle = n * 2.4, radius = (24 + n * 47 % 52) * (1 - (1 - t) ** 3)
      const x = s.x + Math.cos(angle) * radius, y = s.y + Math.sin(angle) * radius + t*t*34
      c.globalAlpha = (1 - t) ** 1.5
      c.fillStyle = ['#ffde9a','#fff7cf','#ff9e92'][n % 3]
      c.fillRect(x-1, y-1, 2.3, 2.3)
      if (n % 4 === 0) { c.fillRect(x-3,y,6,1); c.fillRect(x,y-3,1,6) }
    }
  }
  c.globalAlpha = 1
}

function tick(now:number) {
  const delta = now - last
  const step = sparks.length ? 16 : props.night ? 32 : 64
  if (delta >= step) {
    const dt = Math.min(delta, 80) / 1000
    last = now
    time += dt
    paint(dt)
  }
  frame = requestAnimationFrame(tick)
}
function sync() {
  cancelAnimationFrame(frame)
  if (!ctx || props.paused) return
  sparks.length = 0
  paint(0)
  last = performance.now()
  if (!props.still) frame = requestAnimationFrame(tick)
}
onMounted(() => {
  ctx = canvas.value?.getContext('2d') ?? null
  if (!ctx) return
  resize()
  sync()
  window.addEventListener('resize', resize)
  window.addEventListener('click', touch, { passive:true })
})
watch(() => [props.still, props.paused, props.night], sync)
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  window.removeEventListener('resize', resize)
  window.removeEventListener('click', touch)
})
</script>

<template>
  <div class="winter-sky" aria-hidden="true">
    <div class="winter-halo"></div>
    <div class="winter-stars"></div>
    <div class="winter-drift"></div>
  </div>
  <canvas ref="canvas" class="winter-snow" aria-hidden="true"></canvas>
</template>
