import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'

/**
 * In-app replacements for window.confirm / window.prompt, which are not
 * reliable inside the Android WebView. Usage: `await ask.confirm('Delete?')`.
 */

export interface Choice<T extends string> { value: T; label: string; hint?: string }

type Request =
  | { kind: 'confirm'; message: string; okLabel: string; danger: boolean; resolve: (v: boolean) => void }
  | { kind: 'alert'; message: string; okLabel: string; resolve: (v: boolean) => void }
  | { kind: 'choose'; message: string; choices: Choice<string>[]; resolve: (v: string | null) => void }
  | { kind: 'prompt'; message: string; okLabel: string; initial: string; numeric?: boolean; secret?: boolean; resolve: (v: string | null) => void }

const useDialogs = create<{ current: Request | null }>(() => ({ current: null }))

export const ask = {
  confirm(message: string, opts: { okLabel?: string; danger?: boolean } = {}): Promise<boolean> {
    return new Promise((resolve) =>
      useDialogs.setState({ current: { kind: 'confirm', message, okLabel: opts.okLabel ?? 'OK', danger: opts.danger ?? false, resolve } }),
    )
  },
  alert(message: string, okLabel = 'OK'): Promise<void> {
    return new Promise((resolve) =>
      useDialogs.setState({ current: { kind: 'alert', message, okLabel, resolve: () => resolve() } }),
    )
  },
  /** Shows a list of options; resolves with the chosen value, or null when cancelled. */
  choose<T extends string>(message: string, choices: Choice<T>[]): Promise<T | null> {
    return new Promise((resolve) =>
      useDialogs.setState({ current: { kind: 'choose', message, choices, resolve: resolve as (v: string | null) => void } }),
    )
  },
  /** `numeric`: phones show the number keyboard (frets, tempo). `secret`: a password field (API keys). */
  prompt(message: string, initial = '', okLabel = 'OK', opts: { numeric?: boolean; secret?: boolean } = {}): Promise<string | null> {
    return new Promise((resolve) =>
      useDialogs.setState({ current: { kind: 'prompt', message, initial, okLabel, numeric: opts.numeric, secret: opts.secret, resolve } }),
    )
  },
}

export function DialogHost() {
  const current = useDialogs((s) => s.current)
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (current?.kind === 'prompt') {
      setValue(current.initial)
      setTimeout(() => inputRef.current?.select(), 0)
    }
  }, [current])

  if (!current) return null

  const close = (ok: boolean) => {
    useDialogs.setState({ current: null })
    if (current.kind === 'confirm' || current.kind === 'alert') current.resolve(ok)
    else if (current.kind === 'prompt') current.resolve(ok ? value : null)
    else current.resolve(null)
  }

  if (current.kind === 'choose') {
    const pick = (v: string) => { useDialogs.setState({ current: null }); current.resolve(v) }
    return (
      <div className="modal-backdrop" onClick={() => close(false)}>
        <div className="modal dialog" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') close(false) }}>
          <p>{current.message}</p>
          <div className="choices">
            {current.choices.map((c, i) => (
              <button key={c.value} autoFocus={i === 0} className="choice" onClick={() => pick(c.value)}>
                <b>{c.label}</b>{c.hint && <span className="muted">{c.hint}</span>}
              </button>
            ))}
          </div>
          <div className="actions"><button onClick={() => close(false)}>Cancel</button></div>
        </div>
      </div>
    )
  }

  return (
    <div className="modal-backdrop" onClick={() => close(false)}>
      <form
        className="modal dialog"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); close(true) }}
        onKeyDown={(e) => { if (e.key === 'Escape') close(false) }}
      >
        <p className="dialog-message">{current.message}</p>
        {current.kind === 'prompt' && <input ref={inputRef} autoFocus value={value} inputMode={current.numeric ? 'numeric' : undefined}
          type={current.secret ? 'password' : 'text'} autoComplete={current.secret ? 'off' : undefined}
          autoCapitalize={current.secret ? 'none' : undefined} spellCheck={current.secret ? false : undefined}
          onChange={(e) => setValue(e.target.value)} />}
        <div className="actions">
          {current.kind !== 'alert' && <button type="button" onClick={() => close(false)}>Cancel</button>}
          <button type="submit" autoFocus={current.kind !== 'prompt'} className={current.kind === 'confirm' && current.danger ? 'primary danger-fill' : 'primary'}>
            {current.okLabel}
          </button>
        </div>
      </form>
    </div>
  )
}
