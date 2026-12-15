import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Dev builds only: lets automated tests run the on-device OCR and the text-tab parser directly.
if (import.meta.env.DEV) {
  void Promise.all([import('./ocr/engine'), import('./import/asciiTab'), import('./ocr/layout')]).then(([ocr, tab, layout]) => {
    Object.assign(window, { __tvOcr: { read: ocr.readTabOnDevice, parse: tab.parseAsciiTab, layout } })
  })
}
