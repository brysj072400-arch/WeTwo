export const journeySteps = {
  leaving: { label: '出发了', text: '我出发啦，到了跟你说。' },
  travelling: { label: '在路上', text: '我还在路上，方便时再回你。' },
  arrived: { label: '已到达', text: '平安到了。' },
  home: { label: '到家了', text: '我到家啦，你也早点休息。' },
} as const

export type JourneyStep = keyof typeof journeySteps
export interface JourneyRef {
  id: string
  day: string
  version: number
  step: JourneyStep
}
export interface JourneyUpdate {
  messageId: number
  step: JourneyStep
  createdAt: number
}
export interface JourneyState {
  mine: JourneyUpdate | null
  partner: JourneyUpdate | null
}
