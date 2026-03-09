<template>
  <div class="main">
    <!-- <session /> -->
    <!-- <session /> -->
  </div>
</template>

<script setup lang="ts">
import { useNomie } from './usable';

// import Session from './session.vue'
useNomie()
</script>

<style scoped>
.main {
  height: 100vh;
  width: 100vw;

  display: flex;
  > * {
    flex-grow: 1;
    min-width: 0;
  }
}
</style>

<style>
#app {
  padding: 0;
  margin: 0;
}
</style>
