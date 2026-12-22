<script setup lang="ts">
import NoteView from './NoteView.vue'
import { noteUi } from './ui.ts'

/* 画面 note/view。`id` の message を 1 件の画面で開く。id が替わったら部品を作り直す (編集中の状態を前の件から持ち越さない) */

const params = noteUi.useParams('view')
</script>

<template>
  <NoteView :key="params.value.id" :id="params.value.id" />
</template>
