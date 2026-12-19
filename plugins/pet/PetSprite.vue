<script setup lang="ts">
import { useId } from 'vue'
import type { PetOutfit, Species } from './types.js'
defineProps<{ species: Species; stage: number; outfit?: PetOutfit; sleeping?: boolean; reaction?: 'pet' | 'play' }>()
const id = useId()
const paint = (part: string) => 'url(#' + id + part + ')'
</script>

<template>
  <svg class="pet-sprite" :class="{ 'pet-sleeping': sleeping, 'pet-lean': reaction === 'pet', 'pet-hop': reaction === 'play' }" viewBox="0 0 280 250" role="img" aria-label="小屋里的小伙伴">
    <defs>
      <linearGradient :id="id + 'coat'" x1="0" x2=".9" y1="0" y2="1">
        <stop offset="0" :stop-color="species === 'fox' ? '#ffd095' : species === 'rabbit' ? '#fff9f2' : '#ffe6ba'" />
        <stop offset="1" :stop-color="species === 'fox' ? '#d78455' : species === 'rabbit' ? '#e4c7d0' : '#e4b18b'" />
      </linearGradient>
      <radialGradient :id="id + 'cheek'"><stop stop-color="#e88884" stop-opacity=".54" /><stop offset="1" stop-color="#e88884" stop-opacity="0" /></radialGradient>
      <filter :id="id + 'shadow'" x="-40%" y="-40%" width="180%" height="200%"><feGaussianBlur stdDeviation="6" /></filter>
    </defs>
    <ellipse cx="142" cy="218" rx="74" ry="13" fill="#72564b" opacity=".14" :filter="paint('shadow')" />
    <g class="pet-body">
      <path v-if="species !== 'rabbit'" d="M180 198c26-1 40-14 43-44 25 16 28 39 12 55-12 12-35 14-57 5Z" :fill="paint('coat')" stroke="#ac765e" stroke-width="2" />
      <path v-if="species === 'fox'" d="M223 154c17 10 24 24 23 35-11-2-19-6-27-12 2-6 3-14 4-23Z" fill="#fff1dc" />
      <circle v-if="species === 'rabbit'" cx="206" cy="197" r="17" fill="#f6e7e7" stroke="#b28792" stroke-width="2" />
      <path d="M86 187c0-24 23-45 56-45s55 21 55 45c0 23-19 34-55 34s-56-11-56-34Z" :fill="paint('coat')" stroke="#ad7868" stroke-width="2" />
      <ellipse cx="141" cy="199" rx="28" ry="19" fill="#fff2de" />
      <ellipse cx="106" cy="210" rx="19" ry="12" :fill="paint('coat')" stroke="#ad7868" stroke-width="2" />
      <ellipse cx="175" cy="210" rx="19" ry="12" :fill="paint('coat')" stroke="#ad7868" stroke-width="2" />
      <g v-if="species === 'cat'">
        <path d="M80 107 73 54c-1-8 9-11 15-5l37 34m30 0 37-34c6-6 16-3 15 5l-7 53" :fill="paint('coat')" stroke="#ad7868" stroke-width="2" stroke-linejoin="round" />
        <path d="m87 84-2-21 22 20m67 0 21-20-2 21" fill="#e8a497" />
      </g>
      <g v-else-if="species === 'rabbit'">
        <path d="M99 100C79 64 77 19 95 17c15-3 33 34 37 72m17-1c6-35 27-74 43-69 17 5 6 52-14 82" :fill="paint('coat')" stroke="#ad8291" stroke-width="2" />
        <path d="M105 88c-9-21-12-48-6-49 7-2 18 24 21 44m39 0c7-23 18-46 25-45 6 2-1 28-12 49" fill="#edb3bd" />
      </g>
      <g v-else>
        <path d="m84 108-9-66c-1-7 7-10 13-5l45 40m15 0 45-40c6-5 14-2 13 5l-9 66" :fill="paint('coat')" stroke="#ad7868" stroke-width="2" stroke-linejoin="round" />
        <path d="m88 79-4-31 33 29m47 0 30-29-3 32" fill="#b67167" />
      </g>
      <path d="M61 128c0-36 29-64 79-64s79 28 79 64c0 37-33 58-79 58s-79-21-79-58Z" :fill="paint('coat')" stroke="#ad7868" stroke-width="2" />
      <path v-if="species === 'fox'" d="M63 137c22-14 45-6 77 17 32-23 55-31 77-17-5 31-37 49-77 49s-72-18-77-49Z" fill="#fff1dc" />
      <path v-else d="M94 158c0-15 22-21 46-21s46 6 46 21c0 16-17 26-46 26s-46-10-46-26Z" fill="#fff5e8" opacity=".9" />
      <path v-if="species === 'cat'" d="m122 75 8 15m10-17v18m18-16-8 15" fill="none" stroke="#bf886e" stroke-width="3" stroke-linecap="round" />
      <ellipse cx="89" cy="143" rx="17" ry="9" :fill="paint('cheek')" /><ellipse cx="191" cy="143" rx="17" ry="9" :fill="paint('cheek')" />
      <path v-if="sleeping" d="M102 126q8 9 16 0m44 0q8 9 16 0" fill="none" stroke="#583d3b" stroke-width="3" stroke-linecap="round" />
      <g v-else class="pet-eyes" fill="#583d3b">
        <ellipse cx="110" cy="124" rx="7.5" ry="10" /><ellipse cx="170" cy="124" rx="7.5" ry="10" />
        <circle cx="108" cy="121" r="2.2" fill="#fff8f0" /><circle cx="168" cy="121" r="2.2" fill="#fff8f0" />
      </g>
      <path d="M134 145q6-5 12 0-1 6-6 6t-6-6Z" fill="#9d5d62" />
      <path d="M140 151c-4 7-10 8-14 3m14-3c4 7 10 8 14 3" fill="none" stroke="#795149" stroke-width="2" stroke-linecap="round" />
      <path v-if="species === 'cat'" d="m74 144-14-4m17 11-16 2m145-9 14-4m-17 11 16 2" fill="none" stroke="#a96d62" stroke-width="1.6" stroke-linecap="round" />
      <g v-if="outfit === 'bandana'" data-outfit="bandana">
        <path d="M102 175q38 15 78 0l-8 16-30 21-34-20Z" fill="#70958b" stroke="#486d65" stroke-width="1.5" stroke-linejoin="round" />
        <path d="M108 184q34 12 65 0m-37 14 6-6 6 6-6 6Z" fill="none" stroke="#f7edcf" stroke-width="1.7" stroke-linecap="round" />
      </g>
      <g v-else-if="outfit === 'bow'" data-outfit="bow" fill="#bf657a" stroke="#85415a" stroke-width="1.8">
        <path d="M135 185c-20-17-27-13-26 3s8 20 26 5m10-8c20-17 27-13 26 3s-8 20-26 5" />
        <circle cx="140" cy="189" r="7" fill="#e39baa" />
      </g>
      <g v-else-if="outfit === 'flower'" data-outfit="flower" transform="translate(193 89)" fill="#f9eff4" stroke="#a77491" stroke-width="1.4">
        <path d="M0-7c-11-13-20 0-9 6-10 8 0 18 8 9 8 9 18-1 9-9 11-7 1-18-8-6Z" />
        <circle r="5" fill="#edbf68" stroke="#ab8151" />
      </g>
    </g>
    <path v-if="stage > 1" d="m65 103 4-9 4 9 9 4-9 4-4 9-4-9-9-4Zm145 13 3-7 3 7 7 3-7 3-3 7-3-7-7-3Zm-24-60 2-6 3 6 6 3-6 2-3 7-2-7-6-2Z" fill="#dcad5e" class="pet-star" />
    <g v-if="sleeping" class="sleepy-z" fill="#906c62" font-family="Georgia,serif" font-weight="700"><text x="197" y="81" font-size="20">z</text><text x="211" y="63" font-size="14">z</text></g>
  </svg>
</template>

<style scoped>
.pet-sprite { display:block; width:min(100%,310px); margin:0 auto; overflow:visible; }
.pet-body { transform-origin:140px 180px; animation:pet-breathe 3.4s ease-in-out infinite; }
.pet-eyes { transform-origin:center; animation:pet-blink 5.2s ease-in-out infinite; }
.pet-star { animation:pet-glimmer 2.8s ease-in-out infinite; }
.pet-sleeping .pet-body { animation-duration:5.4s; }
.pet-lean { animation:pet-lean .62s ease-in-out; }
.pet-hop { animation:pet-hop .64s ease-in-out; }
@keyframes pet-lean { 0%,100% { transform:rotate(0); } 50% { transform:rotate(-6deg) translateX(-4%); } }
@keyframes pet-hop { 0%,100% { transform:translate(0); } 45% { transform:translate(5%,-7%) rotate(3deg); } }
@keyframes pet-breathe { 0%,100% { transform:translateY(0) scale(1); } 50% { transform:translateY(-3px) scale(1.015); } }
@keyframes pet-blink { 0%,44%,48%,100% { opacity:1; } 46% { opacity:.1; } }
@keyframes pet-glimmer { 0%,100% { opacity:.48; transform:scale(.92); } 55% { opacity:1; transform:scale(1.08); } }
@media (prefers-reduced-motion:reduce) { .pet-body,.pet-eyes,.pet-star,.pet-lean,.pet-hop { animation:none; } }
</style>
