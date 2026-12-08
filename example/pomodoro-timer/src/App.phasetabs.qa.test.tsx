import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import App from './App.tsx'
import { DEFAULT_SETTINGS } from './domain/settings.ts'
import { initialTimer } from './domain/timer.ts'
import { useTimerStore } from './store/timerStore.ts'

const tabs = () => within(screen.getByRole('list', { name: 'Phase' })).getAllByRole('listitem')
const text = () => tabs().map((li) => li.textContent)

// QA (PHTAB): one E2E run of the flow through the real UI.
describe('QA: PhaseTabs durations end to end (PHTAB)', () => {
  beforeEach(() => {
    useTimerStore.setState({
      settings: DEFAULT_SETTINGS,
      timer: initialTimer(DEFAULT_SETTINGS),
      lastEnd: null,
      lastTransitionAt: 0,
    })
  })

  it('shows defaults, then new values after Settings Save; still display only', async () => {
    const u = userEvent.setup()
    render(<App />)
    expect(text()).toEqual(['Focus25 min', 'Short Break5 min', 'Long Break15 min'])

    await u.click(screen.getByRole('button', { name: 'Open settings' }))
    for (const [name, v] of [
      ['Focus', '40'],
      ['Short Break', '7'],
      ['Long Break', '20'],
    ] as const) {
      const f = screen.getByRole('textbox', { name })
      await u.clear(f)
      await u.type(f, v)
    }
    await u.click(screen.getByRole('button', { name: 'Save' }))

    expect(text()).toEqual(['Focus40 min', 'Short Break7 min', 'Long Break20 min'])
    // BR-10: no interactive children, nothing focusable.
    const list = screen.getByRole('list', { name: 'Phase' })
    expect(within(list).queryAllByRole('button')).toHaveLength(0)
    expect(within(list).queryAllByRole('tab')).toHaveLength(0)
    expect(list.querySelectorAll('[tabindex]')).toHaveLength(0)
  })

  it('cancel keeps old values', async () => {
    const u = userEvent.setup()
    render(<App />)
    await u.click(screen.getByRole('button', { name: 'Open settings' }))
    const f = screen.getByRole('textbox', { name: 'Focus' })
    await u.clear(f)
    await u.type(f, '99')
    await u.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(text()[0]).toBe('Focus25 min')
  })

  it('layout classes are well formed (jsdom cannot measure layout)', () => {
    render(<App />)
    const cls = screen.getByRole('list', { name: 'Phase' }).className.split(/\s+/)
    expect(cls).toContain('w-full')
    expect(cls.some((c) => /^h-\d+$/.test(c) || c === 'min-h-12' || c === 'min-h-10')).toBe(true)
  })
})
