import { useEffect, useRef, type ReactNode } from 'react'
import * as alphaTab from '@coderline/alphatab'

export interface TabViewerProps {
  /** Guitar Pro bytes to show. */
  data: Uint8Array
  /** Called once the API exists, and again with null on unmount. */
  onApi: (api: alphaTab.AlphaTabApi | null) => void
  /** Drawn over the rendered tab, in alphaTab's coordinates (the editor cursor). */
  children?: ReactNode
}

/**
 * Wraps the alphaTab renderer + player. The outer element is the scroll
 * container, so the play cursor auto-scrolls the page like Guitar Pro.
 */
export function TabViewer({ data, onApi, children }: TabViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!hostRef.current || !scrollRef.current) return
    const api = new alphaTab.AlphaTabApi(hostRef.current, {
      // note bounds: clicking a note in edit mode picks its string
      core: { fontDirectory: '/font/', includeNoteBounds: true },
      // Smaller notation on phones so a full bar line fits the screen width.
      display: { layoutMode: alphaTab.LayoutMode.Page, scale: window.innerWidth < 720 ? 0.75 : 1.0 },
      notation: {},
      player: {
        playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
        soundFont: '/soundfont/sonivox.sf2',
        scrollElement: scrollRef.current,
        scrollMode: alphaTab.ScrollMode.Continuous,
        enableCursor: true,
        enableAnimatedBeatCursor: true,
        enableUserInteraction: true,
      },
    })
    api.load(data, [0])
    // Dev builds only: lets automated UI tests inspect the player.
    if (import.meta.env.DEV) (window as unknown as { __tvApi?: alphaTab.AlphaTabApi }).__tvApi = api
    onApi(api)
    return () => {
      onApi(null)
      api.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  return (
    <div className="tab-scroll" ref={scrollRef}>
      <div className="tab-layer">
        <div className="tab-host" ref={hostRef} />
        {children}
      </div>
    </div>
  )
}
