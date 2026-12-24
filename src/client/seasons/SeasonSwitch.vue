<script setup lang="ts">
import { useSeason } from './season.js'

const { offered, active, toggle } = useSeason()
</script>

<template>
  <button v-if="offered" type="button" class="season-switch" :aria-pressed="!!active"
    :title="(active ? '关闭' : '开启') + offered.label + '主题'"
    :aria-label="offered.label + '主题'" @click="toggle">
    <span><component :is="offered.icon" :size="19" aria-hidden="true" /><b>{{ offered.label }}</b></span>
  </button>
</template>
