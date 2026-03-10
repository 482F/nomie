import { createCommunicatorI } from '@pinipi/client/communicator/interface.ts'
import type { Operation } from '../plugin/type.ts'

export const c2cCommunicatorI = createCommunicatorI<{
  operate: (operations: Operation[]) => null
  getLatestOperatedDatetime: (pluginName: string) => number
  getOperationsAfter: (pluginName: string, baseDatetime: number) => Operation[]
}>()
