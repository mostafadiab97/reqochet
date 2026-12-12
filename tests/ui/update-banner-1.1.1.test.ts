// @vitest-environment jsdom
// 1.1.1 SECURITY: a new version is offered with Download and Later; only the Download click downloads.
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { UpdateBanner } from '../../src/renderer/src/components/UpdateBanner'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('the update offer (1.1.1)', () => {
  it('shows the version, its notes and Download / Later; Later hides it; nothing downloads by itself', () => {
    const downloadUpdate = vi.fn(async () => undefined)
    ;(window as unknown as { reqochet: unknown }).reqochet = { downloadUpdate }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const status = { state: 'available' as const, version: '9.9.9', notesUrl: 'https://github.com/own/rq/releases/tag/v9.9.9' }
    act(() => root.render(createElement(UpdateBanner, { status })))
    expect(host.textContent).toContain('9.9.9')
    expect(host.querySelector('a')?.getAttribute('href')).toBe(status.notesUrl)
    expect(downloadUpdate).not.toHaveBeenCalled()
    const [download, later] = [...host.querySelectorAll('button')]
    act(() => download!.click())
    expect(downloadUpdate).toHaveBeenCalledTimes(1)
    act(() => later!.click())
    expect(host.textContent).toBe('')
    act(() => root.unmount())
  })
})
