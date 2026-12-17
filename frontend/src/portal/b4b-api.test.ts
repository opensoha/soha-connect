import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  detectPasskeySupport,
  extractTotpSecret,
  mfaApi,
} from '@/portal/mfa-api'
import { portalExtraEn, portalExtraZh } from '@/i18n/portal-extra-i18n'

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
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
