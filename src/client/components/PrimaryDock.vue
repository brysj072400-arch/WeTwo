<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue'
import { router, warmPage } from '../lib/plugins.js'
import { notifyShell } from '../lib/android.js'
import { still } from '../lib/atmosphere.js'

const props = defineProps<{ items: {path:string; label:string; icon:Component}[]; selected:number; unread:number }>()
const dock = ref<HTMLElement>()
const lens = ref<number>()
const preview = computed(() => lens.value === undefined ? props.selected : Math.round(lens.value))
type Gesture = { id:number; x:number; y:number; left:number; width:number; dragging:boolean }
let gesture: Gesture | undefined
let suppressClick = false
function select(index:number) {
  const path = props.items[index]?.path
  if (!path) return
  const current = router.currentRoute.value
  if (current.path === path && !Object.keys(current.query).length) {
    window.scrollTo({ top:0, behavior:still.value ? 'auto' : 'smooth' })
  } else {
    if (!still.value && path !== current.path) notifyShell('tab-tick')
    void router.replace(path)
  }
}
function activate(event:MouseEvent, index:number) {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return
  event.preventDefault()
  if (!suppressClick || !event.detail) select(index)
  suppressClick = false
}
function start(event:PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !dock.value || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  suppressClick = false
  const link = event.currentTarget as HTMLElement
  const first = dock.value.querySelector('.nav-link')!.getBoundingClientRect()
  if (!first.width) return
  gesture = { id:event.pointerId, x:event.clientX, y:event.clientY, left:first.left, width:first.width, dragging:false }
  // Capture on the original anchor so a plain tap, focus and keyboard click keep native semantics.
  link.setPointerCapture(event.pointerId)
}
function move(event:PointerEvent) {
  const g = gesture
  if (!g || event.pointerId !== g.id) return
  const dx = Math.abs(event.clientX - g.x), dy = Math.abs(event.clientY - g.y)
  if (!g.dragging) {
    if (dy > 9 && dy > dx) { suppressClick = true; reset(); return }
    if (dx < 6) return
    g.dragging = true
    suppressClick = true
  }
  const x = (event.clientX - g.left) / g.width - .5
  lens.value = Math.max(0, Math.min(props.items.length - 1, x))
}
function end(event:PointerEvent) {
  const g = gesture
  if (!g || event.pointerId !== g.id) return
  const next = preview.value
  reset()
  if (g.dragging && Math.abs(event.clientY - g.y) < 65 && next !== props.selected) select(next)
}
function cancel(event:PointerEvent) {
  if (event.pointerId === gesture?.id) { suppressClick = true; reset() }
}
function reset() {
  gesture = undefined
  lens.value = undefined
}
watch(() => props.items, reset)
onBeforeUnmount(reset)
</script>

<template>
  <nav ref="dock" class="main-nav" aria-label="小屋导航" :class="{ scrubbing: lens !== undefined }"
    :style="{ '--tabs':items.length, '--slot':Math.max(0, still ? preview : lens ?? selected) }"
    @pointermove="move" @pointerup="end" @pointercancel="cancel" @lostpointercapture="cancel" @dragstart.prevent>
    <span class="nav-lens" aria-hidden="true" :class="{ hidden:preview < 0 }"></span>
    <RouterLink v-for="(entry, i) in items" :key="entry.path" :to="entry.path" custom v-slot="{ href }">
      <a :href="href" class="nav-link" :class="{ 'router-link-exact-active':selected === i, illuminated:preview === i }"
        :aria-current="selected === i ? 'page' : undefined" :data-tab="entry.path.slice(1) || 'home'"
        :aria-describedby="entry.path === '/messages' && unread ? 'nav-unread-messages' : undefined"
        @click="activate($event, i)" @pointerdown="start"
        @pointerenter="event => event.pointerType === 'mouse' && !gesture && warmPage(entry.path)"
        @focus="!gesture && warmPage(entry.path)">
        <span class="nav-icon" aria-hidden="true">
          <svg v-if="entry.path === '/'" viewBox="0 0 28 28">
            <path class="glyph" d="M3 13Q3 11.4 4.5 10.2L12 4Q14 2.2 16 4L23.5 10.2Q25 11.4 25 13V22Q25 25 22 25H6Q3 25 3 22Z"/>
            <path class="etch heart" d="M14 20C5.9 15 11.5 10.7 14 14C16.5 10.7 22.1 15 14 20Z"/>
          </svg>
          <svg v-else-if="entry.path === '/messages'" viewBox="0 0 28 28">
            <path class="glyph" d="M14 3C7.1 3 2 7.2 2 13C2 16.3 3.4 18.7 6 20.7Q6.1 23 4.2 25.1Q8.6 25.2 11 22.7C19.6 24.3 26 19.8 26 13C26 7.2 20.9 3 14 3Z"/>
            <g class="etch dots"><circle v-for="x in [9,14,19]" :key="x" :cx="x" cy="13" r="1.35"/></g>
          </svg>
          <svg v-else-if="entry.path === '/gallery'" viewBox="0 0 28 28">
            <rect class="glyph" x="3" y="3.5" width="22" height="21" rx="5.4"/>
            <path class="etch" d="m4 20 5-5q1.3-1.2 2.7 0l3 3 4.5-4.5q1.3-1.2 2.7 0l3 3"/>
            <circle class="etch sun" cx="10" cy="10" r="1.65"/>
          </svg>
          <svg v-else-if="entry.path === '/together'" viewBox="0 0 28 28">
            <path class="glyph" d="M14 25C9 21.4 2.3 16.4 2.3 10.8C2.3 3.6 10.4 1.8 14 7.2C17.6 1.8 25.7 3.6 25.7 10.8C25.7 16.4 19 21.4 14 25Z"/>
            <path class="etch glint" d="M17 8.9Q17.6 13 21.5 13.6Q17.6 14.2 17 18.3Q16.4 14.2 12.5 13.6Q16.4 13 17 8.9Z"/>
          </svg>
          <component v-else :is="entry.icon" :size="24"/>
        </span>
        <span>{{ entry.label }}</span>
        <span v-if="entry.path === '/messages' && unread" class="unread-dot" aria-hidden="true"></span>
      </a>
    </RouterLink>
    <span v-if="unread" id="nav-unread-messages" class="visually-hidden">{{ unread }} 条未读</span>
  </nav>
</template>
