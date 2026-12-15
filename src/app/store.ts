import { create } from 'zustand'
import { listBands, listSongs, type Band, type SongMeta } from '../db/repo'

export type View =
  | { name: 'library' }
  | { name: 'song'; id: string }
  | { name: 'audio' }
  | { name: 'textTab'; text?: string; image?: Uint8Array; fileName?: string }

interface AppState {
  view: View
  bands: Band[]
  songs: SongMeta[]
  loaded: boolean
  go: (view: View) => void
  refresh: () => Promise<void>
}

export const useApp = create<AppState>((set) => ({
  view: { name: 'library' },
  bands: [],
  songs: [],
  loaded: false,
  go: (view) => set({ view }),
  refresh: async () => {
    const [bands, songs] = await Promise.all([listBands(), listSongs()])
    set({ bands, songs, loaded: true })
  },
}))
