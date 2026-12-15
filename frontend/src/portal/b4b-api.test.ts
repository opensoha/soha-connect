import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  myAppsApi,
  resolveSafeHostedUrl,
} from '@/portal/my-apps-api'
import { onboardingApi } from '@/portal/onboarding-api'
import {
  detectPasskeySupport,
  extractTotpSecret,
  mfaApi,
} from '@/portal/mfa-api'
import { portalExtraEn, portalExtraZh } from '@/i18n/portal-extra-i18n'
import type { HostedApp, HostedAppRevision } from '@/types'

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function hostedApp(overrides: Partial<HostedApp> = {}): HostedApp {
  return {
    id: 'app-1',
    name: 'Demo',
    kind: 'static',
    dnsLabel: 'demo',
    host: 'demo.soha.local',
    url: 'https://demo.soha.local/',
    spaFallback: false,
    ownerUserId: 'user-1',
    maintainerUserIds: [],
    visibility: { mode: 'private' },
    status: 'online',
    routeGeneration: 1,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-02T00:00:00Z',
    ...overrides,
  }
}

function hostedAppRevision(overrides: Partial<HostedAppRevision> = {}): HostedAppRevision {
  return {
    id: 'rev-1',
    appId: 'app-1',
    revisionNumber: 1,
    kind: 'static',
    status: 'ready',
    bundleSha256: 'sha',
    fileCount: 2,
    totalBytes: 1024,
    spaFallback: false,
    createdBy: 'user-1',
    createdAt: '2025-01-01T00:00:00Z',
    ...overrides,
  }
}

let fetchMock: ReturnType<typeof vi.fn>

function lastCall(): [string, RequestInit] {
  const calls = fetchMock.mock.calls
  return calls[calls.length - 1] as unknown as [string, RequestInit]
}

function lastBody(): unknown {
  const init = lastCall()[1]
  return typeof init.body === 'string' ? JSON.parse(init.body) : undefined
}

function lastHeaders(): Headers {
  return lastCall()[1].headers as Headers
}

describe('Task150 B4b portal APIs', () => {
  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('myAppsApi', () => {
    it('lists my apps with scope and encoded query parameters', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ data: { items: [hostedApp()], total: 1 } }),
      )

      const result = await myAppsApi.listMyApps({
        query: ' my app ',
        status: 'online',
        limit: 20,
        offset: 0,
      })

      expect(result).toEqual({ items: [hostedApp()], total: 1 })
      expect(lastCall()[0]).toBe(
        '/api/v1/app-hosting/apps?scope=mine&query=my+app&status=online&limit=20&offset=0',
      )
    })

    it('defaults the app list to the mine scope', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: { items: [], total: 0 } }))

      await expect(myAppsApi.listMyApps()).resolves.toEqual({ items: [], total: 0 })
      expect(lastCall()[0]).toBe('/api/v1/app-hosting/apps?scope=mine')
    })

    it('rejects a malformed app list envelope', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: { items: 'nope', total: 1 } }))

      await expect(myAppsApi.listMyApps()).rejects.toMatchObject({
        code: 'response_contract_mismatch',
      })
    })

    it('loads a single app with a trimmed and encoded id', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: hostedApp() }))

      await expect(myAppsApi.getApp(' app/1 ')).resolves.toEqual(hostedApp())
      expect(lastCall()[0]).toBe('/api/v1/app-hosting/apps/app%2F1')
    })

    it('lists revisions with limit and offset', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ data: { items: [hostedAppRevision()], total: 3 } }),
      )

      const result = await myAppsApi.listRevisions('app-1', { limit: 5, offset: 10 })

      expect(result).toEqual({ items: [hostedAppRevision()], total: 3 })
      expect(lastCall()[0]).toBe(
        '/api/v1/app-hosting/apps/app-1/revisions?limit=5&offset=10',
      )
    })

    it('omits total when the revision envelope does not provide it', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ data: { items: [hostedAppRevision()] } }),
      )

      const result = await myAppsApi.listRevisions('app-1')

      expect(result).toEqual({ items: [hostedAppRevision()] })
      expect('total' in result).toBe(false)
      expect(lastCall()[0]).toBe('/api/v1/app-hosting/apps/app-1/revisions')
    })

    it('reads revision logs with an encoded revision id', async () => {
      const log = {
        source: 'build' as const,
        code: 'bundle_ready',
        message: 'Bundle uploaded',
        at: '2025-01-01T00:00:00Z',
      }
      fetchMock.mockResolvedValue(jsonResponse({ data: { items: [log] } }))

      await expect(
        myAppsApi.getRevisionLogs('app-1', ' rev 1 '),
      ).resolves.toEqual({ items: [log] })
      expect(lastCall()[0]).toBe(
        '/api/v1/app-hosting/apps/app-1/revisions/rev%201/logs',
      )
    })

    it('updates visibility with a JSON PUT payload', async () => {
      const visibility = { mode: 'selected' as const, userIds: ['user-2'] }
      fetchMock.mockResolvedValue(jsonResponse({ data: hostedApp({ visibility }) }))

      await expect(
        myAppsApi.updateVisibility('app-1', { visibility, reason: ' share it ' }),
      ).resolves.toEqual(hostedApp({ visibility }))

      const [url, init] = lastCall()
      expect(url).toBe('/api/v1/app-hosting/apps/app-1/visibility')
      expect(init.method).toBe('PUT')
      expect(lastHeaders().get('Content-Type')).toBe('application/json')
      expect(lastBody()).toEqual({ visibility, reason: 'share it' })
    })

    it('takes an app offline and back online', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: hostedApp({ status: 'offline' }) }))

      await myAppsApi.takeOffline('app-1', ' maintenance ')
      expect(lastCall()[0]).toBe('/api/v1/app-hosting/apps/app-1/offline')
      expect(lastCall()[1].method).toBe('POST')
      expect(lastHeaders().get('Content-Type')).toBe('application/json')
      expect(lastBody()).toEqual({ reason: 'maintenance' })

      fetchMock.mockResolvedValue(jsonResponse({ data: hostedApp({ status: 'online' }) }))
      await myAppsApi.bringOnline('app-1')
      expect(lastCall()[0]).toBe('/api/v1/app-hosting/apps/app-1/online')
      expect(lastBody()).toEqual({})
    })

    it('sends the confirmation name when deleting an app', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ data: { appId: 'app-1', deleted: true } }),
      )

      await expect(
        myAppsApi.deleteApp('app-1', { confirmationName: ' Demo ' }),
      ).resolves.toEqual({ appId: 'app-1', deleted: true })

      const [url, init] = lastCall()
      expect(url).toBe('/api/v1/app-hosting/apps/app-1/delete')
      expect(init.method).toBe('POST')
      expect(lastHeaders().get('Content-Type')).toBe('application/json')
      expect(lastBody()).toEqual({ confirmationName: 'Demo' })
    })

    it('rejects an empty confirmation name before calling the server', async () => {
      await expect(
        myAppsApi.deleteApp('app-1', { confirmationName: '   ' }),
      ).rejects.toMatchObject({ code: 'invalid_argument' })
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('resolveSafeHostedUrl', () => {
    it('accepts absolute https URLs', () => {
      expect(resolveSafeHostedUrl(' https://demo.soha.local/path?x=1#h ')).toBe(
        'https://demo.soha.local/path?x=1#h',
      )
    })

    it('accepts http URLs only for local development servers', () => {
      expect(
        resolveSafeHostedUrl('http://127.0.0.1:8080/app', 'http://127.0.0.1:8080'),
      ).toBe('http://127.0.0.1:8080/app')
      expect(resolveSafeHostedUrl('http://example.com/app')).toBeNull()
    })

    it.each([
      'javascript:alert(1)',
      'JavaScript:alert(document.cookie)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'https://user:pass@demo.soha.local/',
      'https://user@demo.soha.local/',
      '/relative/path',
      'demo.soha.local',
      '',
      '   ',
    ])('rejects unsafe URL %s', (raw) => {
      expect(resolveSafeHostedUrl(raw)).toBeNull()
    })

    it('rejects missing and oversized input', () => {
      expect(resolveSafeHostedUrl(null)).toBeNull()
      expect(resolveSafeHostedUrl(undefined)).toBeNull()
      expect(resolveSafeHostedUrl(`https://demo.soha.local/${'a'.repeat(5000)}`)).toBeNull()
    })
  })

  describe('onboardingApi', () => {
    const checklist = {
      dismissed: false,
      completedCount: 1,
      totalCount: 5,
      allCompleted: false,
      steps: [
        {
          key: 'account_mfa',
          title: 'Secure your account',
          description: 'Add a second factor',
          completed: true,
          verificationSource: 'system' as const,
          actionLabel: 'Set up MFA',
          actionPath: '/security',
          optional: false,
          completedAt: '2025-01-01T00:00:00Z',
        },
      ],
      updatedAt: '2025-01-02T00:00:00Z',
    }

    it('loads the checklist from the portal endpoint', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: checklist }))

      await expect(onboardingApi.getChecklist()).resolves.toEqual(checklist)
      expect(lastCall()[0]).toBe('/api/v1/portal/onboarding')
      expect(lastCall()[1].method).toBeUndefined()
    })

    it('updates onboarding state with a JSON PUT payload', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: { ...checklist, dismissed: true } }))

      await expect(
        onboardingApi.updateState({
          dismissed: true,
          markStepCompleted: 'account_mfa',
        }),
      ).resolves.toEqual({ ...checklist, dismissed: true })

      const [url, init] = lastCall()
      expect(url).toBe('/api/v1/portal/onboarding/state')
      expect(init.method).toBe('PUT')
      expect(lastHeaders().get('Content-Type')).toBe('application/json')
      expect(lastBody()).toEqual({ dismissed: true, markStepCompleted: 'account_mfa' })
    })

    it('drops undefined state fields from the payload', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: checklist }))

      await onboardingApi.updateState({ resetDismissed: true })

      expect(lastBody()).toEqual({ resetDismissed: true })
    })
  })

  describe('mfaApi', () => {
    it('accepts a top-level items envelope and never exposes secrets', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({
          items: [
            {
              id: 'cred-1',
              type: 'totp',
              displayName: 'Authenticator',
              createdAt: '2025-01-01T00:00:00Z',
              lastUsedAt: '2025-01-02T00:00:00Z',
              secret: 'SHOULD-NOT-LEAK',
              secretHash: 'SHOULD-NOT-LEAK-EITHER',
            },
          ],
        }),
      )

      const credentials = await mfaApi.listCredentials()

      expect(credentials).toEqual([
        {
          id: 'cred-1',
          type: 'totp',
          displayName: 'Authenticator',
          createdAt: '2025-01-01T00:00:00Z',
          lastUsedAt: '2025-01-02T00:00:00Z',
        },
      ])
      expect(JSON.stringify(credentials)).not.toContain('SHOULD-NOT-LEAK')
      expect(lastCall()[0]).toBe('/api/v1/identity/mfa/credentials')
    })

    it('accepts a nested data.items envelope', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({
          data: {
            items: [
              {
                id: 'cred-2',
                type: 'webauthn',
                displayName: 'Passkey',
                createdAt: '2025-01-01T00:00:00Z',
              },
            ],
          },
        }),
      )

      await expect(mfaApi.listCredentials()).resolves.toEqual([
        {
          id: 'cred-2',
          type: 'webauthn',
          displayName: 'Passkey',
          createdAt: '2025-01-01T00:00:00Z',
        },
      ])
    })

    it('returns an empty list for an empty nested envelope', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: { items: [] } }))

      await expect(mfaApi.listCredentials()).resolves.toEqual([])
    })

    it('rejects a malformed credential envelope', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: { credentials: [] } }))

      await expect(mfaApi.listCredentials()).rejects.toMatchObject({
        code: 'response_contract_mismatch',
      })
    })

    it('revokes a credential with DELETE and an encoded id', async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }))

      await expect(mfaApi.revokeCredential(' cred/1 ')).resolves.toBeUndefined()
      expect(lastCall()[0]).toBe('/api/v1/identity/mfa/credentials/cred%2F1')
      expect(lastCall()[1].method).toBe('DELETE')
    })

    it('begins TOTP enrollment with a POST', async () => {
      const challenge = {
        challengeId: 'challenge-1',
        type: 'totp_enrollment' as const,
        provisioningUri: 'otpauth://totp/Soha:me?secret=JBSWY3DPEHPK3PXP',
        expiresAt: '2025-01-01T00:05:00Z',
      }
      fetchMock.mockResolvedValue(jsonResponse({ data: challenge }))

      await expect(mfaApi.beginTOTPEnrollment()).resolves.toEqual(challenge)
      expect(lastCall()[0]).toBe('/api/v1/identity/mfa/totp/enroll')
      expect(lastCall()[1].method).toBe('POST')
    })

    it('verifies a challenge with a trimmed response payload', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: { verified: true } }))

      await expect(mfaApi.verifyChallenge(' challenge-1 ', ' 123456 ')).resolves.toEqual({
        verified: true,
      })

      const [url, init] = lastCall()
      expect(url).toBe('/api/v1/identity/mfa/challenges/challenge-1/verify')
      expect(init.method).toBe('POST')
      expect(lastHeaders().get('Content-Type')).toBe('application/json')
      expect(lastBody()).toEqual({ response: '123456' })
    })

    it('regenerates recovery codes with a POST', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ data: { codes: ['aa-bb', 'cc-dd'] } }))

      await expect(mfaApi.regenerateRecoveryCodes()).resolves.toEqual({
        codes: ['aa-bb', 'cc-dd'],
      })
      expect(lastCall()[0]).toBe('/api/v1/identity/mfa/recovery-codes/regenerate')
      expect(lastCall()[1].method).toBe('POST')
    })
  })

  describe('detectPasskeySupport', () => {
    it('requires the WebAuthn API', () => {
      expect(
        detectPasskeySupport({ protocol: 'https:', hostname: 'app.soha.local' }, false),
      ).toEqual({ supported: false, reason: 'unavailable_api' })
    })

    it('rejects WebView origins', () => {
      expect(
        detectPasskeySupport({ protocol: 'wails:', hostname: 'wails.localhost' }, true),
      ).toEqual({ supported: false, reason: 'webview_origin' })
      expect(
        detectPasskeySupport({ protocol: 'https:', hostname: 'wails.localhost' }, true),
      ).toEqual({ supported: false, reason: 'webview_origin' })
      expect(
        detectPasskeySupport({ protocol: 'file:', hostname: '' }, true),
      ).toEqual({ supported: false, reason: 'webview_origin' })
    })

    it('accepts an HTTPS browser origin', () => {
      expect(
        detectPasskeySupport({ protocol: 'https:', hostname: 'app.soha.local' }, true),
      ).toEqual({ supported: true, reason: 'supported' })
    })

    it('falls back to the ambient location when none is provided', () => {
      // jsdom serves the app from http://localhost, which is not a secure WebAuthn origin.
      expect(detectPasskeySupport(undefined, true)).toEqual({
        supported: false,
        reason: 'webview_origin',
      })
    })
  })

  describe('extractTotpSecret', () => {
    it('reads the secret of a TOTP provisioning URI', () => {
      expect(
        extractTotpSecret(
          'otpauth://totp/Soha:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Soha',
        ),
      ).toBe('JBSWY3DPEHPK3PXP')
    })

    it.each([
      'https://example.com/?secret=JBSWY3DPEHPK3PXP',
      'otpauth://hotp/Soha:me?secret=JBSWY3DPEHPK3PXP',
      'otpauth://totp/Soha:me?issuer=Soha',
      'otpauth://totp/Soha:me?secret=',
      'otpauth://totp/Soha:me?secret=not-base32!',
      'otpauth://totp/Soha:me?secret=abc',
      'javascript:alert(1)',
      '',
    ])('rejects malformed provisioning URI %s', (uri) => {
      expect(extractTotpSecret(uri)).toBeNull()
    })
  })

  describe('portal extra i18n', () => {
    it('keeps the Chinese and English dictionaries aligned', () => {
      expect(Object.keys(portalExtraEn).sort()).toEqual(Object.keys(portalExtraZh).sort())
      expect(Object.keys(portalExtraZh).length).toBeGreaterThan(100)
    })

    it('has non-empty values for every key in both languages', () => {
      for (const [key, value] of Object.entries(portalExtraZh)) {
        expect(typeof value, key).toBe('string')
        expect(value.trim(), key).not.toBe('')
      }
      for (const [key, value] of Object.entries(portalExtraEn)) {
        expect(typeof value, key).toBe('string')
        expect(value.trim(), key).not.toBe('')
      }
    })
  })
})
