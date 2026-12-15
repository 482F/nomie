import TimelineScreen from './TimelineScreen.vue'
import { messageUi } from './ui.ts'

/** message の UI プラグイン (外枠の ui-plugins.ts が登録する) */
export const messageUiPlugin = messageUi.implement({ timeline: TimelineScreen })
