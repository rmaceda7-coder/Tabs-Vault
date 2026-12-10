import { describe, expect, it } from 'vitest'
import { uniqueTitle } from './titles'

describe('uniqueTitle', () => {
  it('keeps a free title', () => {
    expect(uniqueTitle('My riff', ['Other'])).toBe('My riff')
  })
  it('numbers a taken title', () => {
    expect(uniqueTitle('Riff', ['Riff'])).toBe('Riff 2')
    expect(uniqueTitle('Riff', ['riff', 'Riff 2'])).toBe('Riff 3')
  })
  it('gives untitled recordings a numbered default', () => {
    expect(uniqueTitle('', [])).toBe('Recording 1')
    expect(uniqueTitle('  ', ['Recording 1', 'Recording 2'])).toBe('Recording 3')
    expect(uniqueTitle('Untitled', ['Untitled', 'Recording 1'])).toBe('Recording 2')
  })
  it('ignores case and spaces when comparing', () => {
    expect(uniqueTitle(' Bass line ', ['bass line'])).toBe('Bass line 2')
  })
})
