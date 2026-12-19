declare module 'justified-layout' {
  export default function layout(ratios: number[], options: {
    containerWidth: number
    containerPadding: number
    boxSpacing: number | { horizontal: number; vertical: number }
    targetRowHeight: number
    targetRowHeightTolerance: number
    showWidows?: boolean
    fullWidthBreakoutRowCadence?: number | false
  }): { containerHeight: number; boxes: { top: number; left: number; width: number; height: number }[] }
}
