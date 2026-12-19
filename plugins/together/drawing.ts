// A stroke is a sequence of fixed width integer pairs in a 480 × 260 frame.
// Only these pairs cross the network. No SVG or markup is accepted.
export const drawingWidth = 480
export const drawingHeight = 260
export const maxStrokes = 12
export const maxPoints = 416
export const maxDrawingLength = maxPoints * 6 + maxStrokes - 1
export type Point = { x: number; y: number }
export type Sketch = Point[][]
export const drawingLabel = '星光画'
export function packDrawing(lines: Sketch) {
  const pad = (n: number) => String(Math.round(n)).padStart(3, '0')
  return lines.map(line => line.map(p => pad(p.x) + pad(p.y)).join('')).join('.')
}
export function unpackDrawing(value: unknown): Sketch {
  if (typeof value !== 'string' || !value || value.length > maxDrawingLength || /[^0-9.]/.test(value)) return []
  const parts = value.split('.')
  if (parts.length > maxStrokes) return []
  const result: Sketch = []
  let total = 0
  for (const part of parts) {
    if (!part.length || part.length % 6) return []
    const line: Point[] = []
    for (let i = 0; i < part.length; i += 6) {
      const x = Number(part.slice(i,i+3)), y = Number(part.slice(i+3,i+6))
      if (x > drawingWidth || y > drawingHeight || ++total > maxPoints) return []
      line.push({ x, y })
    }
    result.push(line)
  }
  return result
}
