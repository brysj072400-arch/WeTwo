<script setup lang="ts">
import { BookHeart } from '@lucide/vue'
import Journal from './Journal.vue'
</script>

<template>
  <section class="journal-page">
    <header class="page-heading">
      <div><h1>小本子</h1><p>一起记事，也给自己留一页日记。</p></div>
      <BookHeart :size="30" :stroke-width="1.5" aria-hidden="true" />
    </header>
    <Journal standalone />
  </section>
</template>
