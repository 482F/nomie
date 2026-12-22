import TimelineScreen from './TimelineScreen.vue'
import { chatUi } from './ui.ts'

/** chat の UI プラグイン (外枠の ui-plugins.ts が登録する) */
export const chatUiPlugin = chatUi.implement({ timeline: TimelineScreen })
