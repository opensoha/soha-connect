/** @vitest-environment jsdom */

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { SoftwareAppIcon } from '@/components/software-icon'

describe('SoftwareAppIcon', () => {
  it('matches built-in icons using softwareId when package id is a UUID', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => {
      root.render(
        <SoftwareAppIcon
          software={{
            id: 'b9ae9bd3-4679-4c11-9698-51e4adee45e9',
            softwareId: 'chrome',
            name: 'Google Chrome',
            publisher: 'Google LLC',
            version: '134.0.6998.89',
            size: 6144,
          }}
        />,
      )
    })
    const icon = container.querySelector<HTMLElement>('.store-app-icon')
    expect(icon?.style.backgroundColor).toBe('rgb(37, 99, 235)')
    await act(async () => root.unmount())
  })

  it('matches built-in icons using macOS reverse-DNS bundle IDs', async () => {
    const cases: Array<[string, string]> = [
      ['com.google.chrome', 'rgb(37, 99, 235)'],
      ['com.tencent.xinwechat', 'rgb(7, 193, 96)'],
    ]
    for (const [softwareId, color] of cases) {
      const container = document.createElement('div')
      const root = createRoot(container)
      await act(async () => {
        root.render(
          <SoftwareAppIcon
            software={{
              id: '00000000-0000-0000-0000-000000000001',
              softwareId,
              name: softwareId,
              publisher: 'Test',
              version: '1.0.0',
              size: 1024,
            }}
          />,
        )
      })
      const icon = container.querySelector<HTMLElement>('.store-app-icon')
      expect(icon?.style.backgroundColor).toBe(color)
      await act(async () => root.unmount())
    }
  })
})
