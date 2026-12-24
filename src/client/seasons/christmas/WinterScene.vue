<script setup lang="ts">
import { useSeason } from '../season.js'

defineProps<{ entrance?:boolean; photo?:boolean }>()
const { greeting } = useSeason()
const colors = ['#ffe6a0', '#ffa492', '#fdf5cd', '#86efe3']
const bulbs = Array.from({ length: 27 }, (_, i) => {
  const x = 10 + i * 30
  const u = (x % 400) / 400
  return { x, y: 12 + 160 * u * (1-u), color: colors[i % colors.length] }
})
// Rows of fir boughs, garlands and lights, back to front.
const tiers = [
  [642, 304, 1.28], [642, 258, 1.08], [642, 218, .89], [642, 185, .72],
  [642, 156, .56], [642, 130, .41], [642, 111, .29],
]
const garlands = tiers.slice(0, 6).flatMap(([cx, y, scale], row) =>
  Array.from({ length: 15 - 2 * row }, (_, i) => {
    const x = i / (14 - row*2) - .5
    return { x:cx + x * 170 * scale, y:y + (70 - 86*x*x + (row%2 ? -20 : 20)*x) * scale,
      color: colors[(row+i) % 4], r:2.3 + scale * (i % 3 ? .4 : 1.65) }
  }))
</script>

<template>
  <div class="winter-scene" :class="{ 'winter-photo':photo }" aria-hidden="true">
    <div v-if="!photo" class="winter-ribbon"></div>
    <div v-if="!photo" class="winter-meteor"></div>
    <svg class="winter-stage" viewBox="0 0 800 500" preserveAspectRatio="xMidYMax meet" fill="none">
      <defs>
        <linearGradient id="wt-snow" x2=".3" y2="1">
          <stop stop-color="#fff9ee"/><stop offset=".26" stop-color="#c9e7fc"/><stop offset="1" stop-color="#678bc0"/>
        </linearGradient>
        <linearGradient id="wt-ice" x2="0" y2="1">
          <stop stop-color="#99e0e1"/><stop offset="1" stop-color="#335086"/>
        </linearGradient>
        <linearGradient id="wt-fir" x2=".25" y2="1">
          <stop stop-color="#4da498"/><stop offset=".6" stop-color="#126064"/><stop offset="1" stop-color="#07283d"/>
        </linearGradient>
        <linearGradient id="wt-gold" x2=".88" y2=".55">
          <stop stop-color="#cb7835"/><stop offset=".35" stop-color="#fffbc5"/><stop offset=".65" stop-color="#ffbf52"/><stop offset="1" stop-color="#e38936"/>
        </linearGradient>
        <linearGradient id="wt-moon" x2=".23" y2="1">
          <stop stop-color="#fffdf2"/><stop offset="1" stop-color="#ffdca0"/>
        </linearGradient>
        <radialGradient id="wt-ember">
          <stop stop-color="#fff2ab"/><stop offset=".22" stop-color="#ffc364" stop-opacity=".67"/>
          <stop offset="1" stop-color="#ff8c41" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="wt-haze">
          <stop stop-color="#fffbe4" stop-opacity=".8"/><stop offset=".6" stop-color="#ffe7ac" stop-opacity=".16"/>
          <stop offset="1" stop-color="#fff2ca" stop-opacity="0"/>
        </radialGradient>
        <g id="wt-pine">
          <path d="M0 -99L-10 -72L-6 -74L-17 -55L-10 -58L-22 -37L-14 -40L-30 -15L-21 -18L-35 -3Q0 6 35 -3L21 -18L30 -15L14 -40L22 -37L10 -58L17 -55L6 -74L10 -72Z" fill="currentColor"/>
          <path d="M0 -99L-10 -72L-4 -76L-3 -72L2 -80L9 -73L4 -87ZM-1 -67L-17 -55L-8 -57L-6 -55L5 -61L13 -56ZM-4 -50L-23 -36L-12 -41L-9 -38L2 -45L17 -40L8 -46ZM-11 -33L-30 -15L-19 -20L-15 -17L0 -24L25 -17L10 -29Z" fill="url(#wt-ice)" opacity=".76"/>
        </g>
        <g id="wt-twig">
          <path d="M0 -30Q-38 38 -99 67L-77 68L-90 79L-55 75L-61 83L-20 84L-17 91L15 84L9 90L57 80L51 77L91 77L80 68L101 66Q34 30 0 -30Z" fill="url(#wt-fir)"/>
          <path d="M-99 67Q-57 37 -46 30Q-58 53 -77 60L-64 60L-71 65L-43 60Q-55 74 -99 67ZM-40 69L-8 51L-18 65L3 59Q-6 75 -40 69ZM41 38L66 55L57 54L87 67Q50 63 41 38Z" fill="url(#wt-snow)"/>
          <path d="M-89 53 Q-26 94 86 58" stroke="#f6bf65" stroke-width="1.6"/>
        </g>
        <g id="wt-deer" fill="#202640">
          <path d="M0 9L-6 4L-5 11L-1 14L-9 21L-16 20L-18 23L-8 24L6 18L15 19L26 26L27 24L21 18L30 17L32 22L34 21L31 14L19 14L24 4L31 5L32 2L25 -2L21 -2L14 8Q8 6 0 9Z"/>
          <path d="M22 0L16 -9L15 -16M18 -6L12 -8L10 -13M22 -1L22 -9L26 -14M22 -7L19 -12" fill="none" stroke="#202640" stroke-width="1.6" stroke-linecap="round"/>
          <circle cx="32" cy="2" r="1.6" fill="#ff7258"/>
        </g>
        <g id="wt-gift">
          <path d="M0 0H46V39H0Z" fill="currentColor"/>
          <path d="M0 11H46V17L0 13Z" fill="#341137" opacity=".4"/>
          <path d="M-3 0H49V10H-3Z" fill="currentColor" stroke="#ffc484" stroke-width="1.4"/>
          <path d="M18 0H27V39H18Z" fill="url(#wt-gold)"/>
          <path d="M22 0C-8 -1 6 -28 22 -1C33 -25 51 -5 22 0Z" stroke="#ffe59d" stroke-width="3.4"/>
        </g>
        <g id="wt-window">
          <rect width="24" height="32" rx="2" fill="#ffda7b" stroke="#482a31" stroke-width="4"/>
          <path d="M12 0V32M0 15H24" stroke="#ad552d" stroke-width="3"/>
          <path d="M-4 33H28" stroke="#ffeedd" stroke-width="4" stroke-linecap="round"/>
          <circle class="winter-twinkle" cx="12" cy="16" r="36" fill="url(#wt-ember)"/>
        </g>
      </defs>
      <g v-if="!photo">
        <!-- The moon, meteor and passing sleigh share the same sky. -->
        <g v-for="i in 3" :key="i" class="winter-twinkle">
          <circle v-for="n in 27" :key="n" :cx="(n*137 + i*43)%798" :cy="(n*n*71+i*39)%285" :r="(n%4)*.42+.85" fill="#fff8d6"/>
          <path v-for="n in 4" :key="'s'+n" :transform="'translate('+(n*173+i*82)%800+' '+(n*n*79+i*42)%245+')'"
            d="M0 -7Q1 0 6 0Q0 1 0 7Q-1 0 -6 0Q0 -1 0 -7Z" fill="#fff7d3"/>
        </g>
        <g transform="translate(467 139)">
          <circle r="144" fill="url(#wt-haze)"/>
          <circle r="58" fill="url(#wt-moon)" stroke="#ffffeb" stroke-width="2"/>
          <path d="M-52 10Q-21 16 -32 -9Q-17 -27 -3 -5L-2 3Q18 2 23 26Q40 26 33 41Q-24 76 -52 10Z" fill="#ffc58c" opacity=".21"/>
        </g>
        <g class="winter-sleigh">
          <g transform="translate(388 145) rotate(-9)">
            <path d="M44 10Q77 27 93 7Q120 18 136 6" stroke="#433441" stroke-width="1.6"/>
            <use href="#wt-deer" x="71" y="-3"/><use href="#wt-deer" x="122" y="-5"/>
            <path d="M-8 4Q-4 0 6 7Q14 -14 24 2L29 -10L38 -10L42 3L49 5Q58 0 57 4Q53 23 31 21H9ZM22 -14Q34 -28 39 -15L38 -10L28 -11Z" fill="#292641"/>
            <path d="M2 25H49Q59 25 63 18M15 19L12 25M44 19L40 25" stroke="#292641" stroke-width="3" stroke-linecap="round"/>
            <path d="M3 10Q23 17 52 8M27 -12L39 -11" stroke="#ffd079" stroke-width="2"/>
          </g>
        </g>
        <path d="M0 255L64 202L115 251L192 210L242 252L294 212L330 233L395 178L436 222L460 213L493 245L551 191L610 254L736 181L800 218V390H0Z" fill="#506795"/>
        <path d="M294 212L264 235L288 227L301 238L315 227L330 233ZM395 178L335 230L376 213L366 232L398 196L418 219L427 213ZM551 191L495 245L536 220L532 232L555 205L571 221ZM736 181L679 220L723 205L734 216L742 202L783 211Z" fill="url(#wt-ice)"/>
        <path d="M0 249Q137 234 311 269T637 252L800 203V415H0Z" fill="#314d72"/>
        <g color="#213c60" opacity=".75">
          <use v-for="i in 51" :key="i" href="#wt-pine" :transform="'translate('+(i*16-10)+' '+(300+16*Math.sin(i/5))+') scale('+(i%7*.084+.17)+')'"/>
        </g>
        <path d="M0 273Q222 324 470 273T800 273V500H0Z" fill="url(#wt-ice)"/>
        <g v-for="(x,i) in [64,140,184,222,316,361,552,736]" :key="x" :transform="'translate('+x+' '+(283+(i*43)%46)+') scale('+(i%3*.18+.46)+')'">
          <path d="M0 0L27 -23L52 0V27H0Z" fill="#243753"/><path d="M-6 2L27 -24L58 2" stroke="#daf7ff" stroke-width="6"/>
          <circle cx="27" cy="12" r="21" fill="url(#wt-ember)"/><path d="M14 6H21V16H14ZM31 6H38V16H31Z" fill="#ffdf8a"/>
        </g>
        <path d="M0 360Q172 283 410 326T800 282V500H0Z" fill="#5679a6"/>
        <g color="#153958">
          <use v-for="(x,i) in [0,45,99,126,266,292,343,397,546,582,720,752,789]" :key="i" href="#wt-pine"
            :transform="'translate('+x+' '+(360+i%4*9)+') scale('+(i%4*.28+.61)+')'"/>
        </g>
        <path d="M0 334Q196 390 389 352Q450 336 546 353T800 329V500H0Z" fill="url(#wt-snow)"/>
        <!-- Little timber cabin with an amber porch and a path through the snow. -->
        <g transform="translate(398 285)">
          <path d="M24 -46V-11H43V-46Z" fill="#693945"/><path d="M21 -46H45" stroke="#eaffff" stroke-linecap="round" stroke-width="6"/>
          <path class="winter-smoke" d="M34 -55C53 -80 6 -72 21 -105" stroke="#edf6fd" stroke-width="8" opacity=".37" stroke-linecap="round"/>
          <path d="M0 17H73L105 -22L141 17V73H0Z" fill="#7f4339"/>
          <path d="M1 20H69V72H1Z" fill="#392e44"/>
          <path d="M-11 17L20 -24L106 -26L68 18Z" fill="url(#wt-snow)" stroke="#e9fcff" stroke-width="5" stroke-linejoin="round"/>
          <path d="M65 21L105 -25L149 21" stroke="#382542" stroke-width="12"/>
          <path d="M61 18L105 -31L153 18" stroke="#fffdf4" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M0 27H68M0 49H68M0 66H68" stroke="#9f6250" stroke-width="2"/>
          <use href="#wt-window" transform="translate(9 30) scale(.75)"/><use href="#wt-window" transform="translate(41 30) scale(.75)"/>
          <use href="#wt-window" transform="translate(78 32) scale(.73)"/>
          <circle cx="106" cy="7" r="8" fill="#ffe099" stroke="#432937" stroke-width="4"/>
          <path d="M106 27H130V72H106Z" fill="#3c2136" stroke="#eeae67" stroke-width="3"/>
          <path d="M111 33H125V51H111Z" fill="#ffd278"/>
          <circle cx="118" cy="48" r="47" fill="url(#wt-ember)" opacity=".71"/>
          <circle v-for="i in 12" :key="i" :cx="i*7-14" cy="20" r="2" fill="#ffd984"/>
          <path d="M-8 75Q13 64 47 71T107 72L47 78Z" fill="#e3f4ff"/>
        </g>
        <path d="M507 357Q415 389 466 406Q564 430 456 500H318Q551 448 424 413Q372 393 507 357Z" fill="url(#wt-ice)"/>
        <path d="M507 357Q426 389 433 400Q396 390 507 357Z" fill="#fff5c5"/>
        <path d="M600 389Q732 359 800 350V500H374Q469 415 600 389Z" fill="url(#wt-snow)"/>
        <g color="#0b2943">
          <use href="#wt-pine" transform="translate(790 411) scale(2.6)"/>
          <use href="#wt-pine" transform="translate(45 424) scale(2)"/>
          <use href="#wt-pine" transform="translate(137 457) scale(1.6)"/>
          <use href="#wt-pine" transform="translate(210 415) scale(.9)"/>
        </g>
        <path d="M0 384Q95 422 290 413Q401 420 473 500H0Z" fill="url(#wt-snow)"/>
        <path d="M0 436Q200 412 409 500H0Z" fill="#5a7da9"/>
        <path d="M248 399L389 370M252 410L396 383M264 389V424M299 383V415M339 374V401M379 366V391" stroke="#455575" stroke-width="7" stroke-linecap="round"/>
        <path d="M248 396L389 366" stroke="#edfaff" stroke-width="4" stroke-linecap="round"/>
        <g transform="translate(410 433)">
          <ellipse cx="0" cy="30" rx="37" ry="7" fill="#446699" opacity=".7"/>
          <path d="M-11 2L-37 -14L-36 -22M-33 -12L-43 -13M12 4L36 -14V-22M32 -11L42 -15" stroke="#502e43" stroke-width="3"/>
          <circle r="26" cy="5" fill="url(#wt-snow)"/><circle r="19" cy="-30" fill="url(#wt-snow)"/>
          <path d="M-18 -16Q-6 -10 15 -15L22 -10Q3 -2 -6 -6L-13 13L-22 7L-14 -8Z" fill="#a32f42"/>
          <path d="M-21 -39Q-19 -63 7 -65L20 -44Z" fill="#ab364c"/><path d="M-21 -39L20 -44" stroke="#fff7ec" stroke-width="6" stroke-linecap="round"/>
          <circle cx="7" cy="-65" r="6" fill="#ffedd6"/>
          <path d="M2 -30L23 -26L2 -25Z" fill="#f18a44"/>
          <g fill="#213150"><circle cx="-4" cy="-32" r="2"/><circle cx="10" cy="-33" r="2"/><circle cx="4" cy="3" r="2.5"/><circle cx="4" cy="14" r="2.5"/></g>
        </g>
      </g>
      <!-- A chosen photo stays visible; keep just a miniature tree in its corner. -->
      <g :transform="photo ? 'translate(393 227) scale(.51)' : undefined">
        <ellipse cx="645" cy="431" rx="145" ry="26" fill="#3b5487" opacity=".6"/>
        <rect x="630" y="380" width="24" height="49" fill="#533546"/>
        <use v-for="([x,y,s],i) in tiers" :key="i" href="#wt-twig" :transform="'translate('+x+' '+y+') scale('+s+')'"/>
        <g v-for="(x,i) in [617,663,629,682,602,648,698,610,668,584,725]" :key="'berry'+i"
          :transform="'translate('+x+' '+(182+i*21)+')'">
          <path d="M0 -12V0" stroke="#ffcf85" stroke-width="2"/>
          <circle r="7" :fill="i%3 === 1 ? 'url(#wt-gold)' : '#b82947'" stroke="#faaa72" stroke-width="1.3"/>
          <circle cx="-2" cy="-2" r="2" fill="#ffeeba"/>
        </g>
        <g v-for="i in 3" :key="'lights'+i" class="winter-twinkle">
          <g v-for="(b,n) in garlands.filter((_, k) => k%3 === i-1)" :key="n">
            <circle :cx="b.x" :cy="b.y" :r="b.r*5" fill="url(#wt-ember)"/>
            <circle :cx="b.x" :cy="b.y" :r="b.r" :fill="b.color"/>
          </g>
        </g>
        <g transform="translate(642 106)">
          <circle class="winter-beacon" r="64" fill="url(#wt-ember)"/>
          <path d="M0 -24L6 -8L24 -7L10 4L15 21L0 12L-15 21L-10 4L-24 -7L-6 -8Z" fill="url(#wt-gold)" stroke="#fff9cf" stroke-width="2"/>
          <path d="M0 -18V13M-14 -5L12 16M14 -5L-12 16" stroke="#fff9db" stroke-width="1.5"/>
        </g>
        <use href="#wt-gift" transform="translate(549 402) rotate(-7)" color="#a82c45"/>
        <use href="#wt-gift" transform="translate(698 406) scale(.88)" color="#852542"/>
        <use href="#wt-gift" transform="translate(594 415) scale(.8)" color="#10656a"/>
      </g>
    </svg>
    <svg class="winter-lights" viewBox="0 0 800 100" preserveAspectRatio="none">
      <path d="M0 4Q200 84 400 4Q600 84 800 4" stroke="#b29768" stroke-width="2" fill="none"/>
      <g v-for="i in 3" :key="i" class="winter-twinkle">
        <g v-for="lamp in bulbs.filter((_, n) => n%3 === i-1)" :key="lamp.x" :transform="'translate('+lamp.x+' '+lamp.y+')'">
          <rect x="-2" y="-10" width="4" height="8" fill="#a88757"/>
          <circle r="18" fill="url(#wt-ember)" opacity=".8"/>
          <ellipse rx="4.4" ry="6.6" :fill="lamp.color"/>
        </g>
      </g>
      <g class="winter-bells" transform="translate(200 51)">
        <path d="M0 1C-46 -38 -44 18 0 1C40 -28 42 20 0 1L-9 22L-16 18Z" fill="#b43744" stroke="#ffa58a" stroke-width="1.5"/>
        <g v-for="i in [-1,1]" :key="i" :transform="'rotate(' + i*26 + ')'">
          <circle cy="34" r="4" fill="#ffd980"/>
          <path d="M0 5C-13 6 -7 22 -14 30Q0 36 14 30C8 20 12 6 0 5Z" fill="url(#wt-gold)"/>
        </g>
      </g>
    </svg>
    <div v-if="entrance" class="winter-note">
      <span>December &nbsp;·&nbsp; For two</span>
      <strong class="season-greeting">{{ greeting }}</strong>
      <small>往后的冬天，也要一起过。</small>
    </div>
  </div>
</template>
