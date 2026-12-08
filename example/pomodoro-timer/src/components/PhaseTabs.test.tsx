import { act, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import App from '../App.tsx'
import { DEFAULT_SETTINGS } from '../domain/settings.ts'
import { initialTimer } from '../domain/timer.ts'
import { useTimerStore } from '../store/timerStore.ts'

function resetStore() {
  useTimerStore.setState({
    settings: DEFAULT_SETTINGS,
    timer: initialTimer(DEFAULT_SETTINGS),
    lastEnd: null,
    lastTransitionAt: 0,
  })
}

const items = () => within(screen.getByRole('list', { name: 'Phase' })).getAllByRole('listitem')

describe('PhaseTabs durations (PHTAB)', () => {
  beforeEach(resetStore)

  it('shows each phase duration from settings', () => {
    render(<App />)
    const [focus, short, long] = items()
    expect(focus).toHaveTextContent('Focus25 min')
    expect(short).toHaveTextContent('Short Break5 min')
    expect(long).toHaveTextContent('Long Break15 min')
  })

  it('updates durations after settings change', () => {
    render(<App />)
    act(() => {
      useTimerStore
        .getState()
        .saveSettings({ ...DEFAULT_SETTINGS, focusMin: 50, shortMin: 10, longMin: 30 })
    })
    const [focus, short, long] = items()
    expect(focus).toHaveTextContent('Focus50 min')
    expect(short).toHaveTextContent('Short Break10 min')
    expect(long).toHaveTextContent('Long Break30 min')
  })
})
