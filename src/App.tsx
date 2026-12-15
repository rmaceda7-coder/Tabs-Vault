import { useEffect } from 'react'
import { useApp } from './app/store'
import { Library } from './app/Library'
import { SongView } from './app/SongView'
import { DialogHost } from './components/Dialogs'
import { AudioImport } from './app/AudioImport'
import { TabImport } from './app/TabImport'

export default function App() {
  const { view, loaded, refresh } = useApp()

  useEffect(() => {
    refresh()
  }, [refresh])

  return (
    <div className="app">
      <div className="topbar">
        <span className="brand"><img src="/favicon.svg" alt="" /><span>TabsVault</span></span>
        <span className="muted">your tabs, stored and ready to practice</span>
      </div>
      {!loaded ? <div className="empty">Opening vault…</div>
        : view.name === 'library' ? <Library />
        : view.name === 'audio' ? <AudioImport />
        : view.name === 'textTab' ? <TabImport key={view.fileName ?? ''} initialText={view.text} initialImage={view.image} fileName={view.fileName} />
        : <SongView key={view.id} id={view.id} />}
      <DialogHost />
    </div>
  )
}
