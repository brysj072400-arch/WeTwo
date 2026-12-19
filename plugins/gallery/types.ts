export interface Photo {
  id: string
  authorId: number
  day: string
  caption: string
  width: number
  height: number
  createdAt: number
}
export interface PhotoList { items: Photo[]; nextOffset: number | null }
