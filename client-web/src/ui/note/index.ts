import NoteScreen from './NoteScreen.vue'
import { noteUi } from './ui.ts'

/** note の UI プラグイン (外枠の ui-plugins.ts が登録する) */
export const noteUiPlugin = noteUi.implement({ view: NoteScreen })
