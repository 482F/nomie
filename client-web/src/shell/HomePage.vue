<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { useEntries } from '../workspace/use-workspace.ts'
import BackgroundSyncSettings from './BackgroundSyncSettings.vue'
import EntryItem from './EntryItem.vue'
import LocalWorkspaceForm from './LocalWorkspaceForm.vue'
import SecretStoreNotice from './SecretStoreNotice.vue'
import WorkspaceForm from './WorkspaceForm.vue'
import { routeNames } from './url.ts'

/* `#/`: 端末の登録の一覧 (登録した順)・開く・作る・外す */

const entries = useEntries()
</script>

<template>
  <main class="home">
    <h1>ワークスペース</h1>
    <SecretStoreNotice />
    <ul v-if="entries.length > 0" class="entries">
      <EntryItem v-for="entry in entries" :key="entry.id" :entry="entry" />
    </ul>
    <p v-else>ワークスペースはまだありません</p>
    <section>
      <h2>開く</h2>
      <WorkspaceForm mode="open" navigate />
    </section>
    <section>
      <h2>サーバに作って開く</h2>
      <WorkspaceForm mode="create" navigate />
    </section>
    <section>
      <h2>サーバにつながずに作って開く</h2>
      <p>
        この端末だけに置きます。後から、一覧の「サーバに作ってつなぐ」で、サーバに新しく作ってつなげます
      </p>
      <LocalWorkspaceForm />
    </section>
    <p>
      <RouterLink class="plugins-link" :to="{ name: routeNames.plugins }">
        プラグイン
      </RouterLink>
    </p>
    <BackgroundSyncSettings />
  </main>
</template>
