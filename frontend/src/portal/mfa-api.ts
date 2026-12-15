import { ApiError, assistantRequest, requestResponse } from "@/api";

export type MFACredentialType =
  | "totp"
  | "webauthn"
  | "recovery_code"
  | (string & {});

export type MFACredential = {
  id: string;
  type: MFACredentialType;
  displayName: string;
  lastUsedAt?: string;
  createdAt: string;
};

export type MFAEnrollmentChallenge = {
  challengeId: string;
  type: "totp_enrollment";
  provisioningUri: string;
  expiresAt: string;
};

export type MFAChallengeResult = {
  verified?: boolean;
  status?: string;
  credentialId?: string;
};

export type MFARecoveryCodeSet = { codes: string[] };

export type PasskeySupportInfo = {
  supported: boolean;
  reason: "supported" | "unavailable_api" | "webview_origin";
};

const jsonHeaders = { "Content-Type": "application/json" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function contractError(what: string): ApiError {
  return new ApiError(0, "response_contract_mismatch", `Invalid ${what} response`);
}

/**
 * Build a credential view that only carries non-sensitive metadata. Anything
 * else on the wire (secret, hash, provisioning material) is dropped here so it
 * can never reach the renderer state or logs.
 */
function normalizeCredential(value: unknown): MFACredential | null {
  if (!isRecord(value)) return null;
  const id = optionalString(value.id);
  const type = optionalString(value.type);
  if (!id || !type) return null;
  const credential: MFACredential = {
    id,
    type,
    displayName: optionalString(value.displayName) ?? type,
    createdAt: optionalString(value.createdAt) ?? "",
  };
  const lastUsedAt = optionalString(value.lastUsedAt);
  if (lastUsedAt) credential.lastUsedAt = lastUsedAt;
  return credential;
}

function credentialItems(payload: unknown): unknown[] {
  if (!isRecord(payload)) throw contractError("MFA credential list");
  const container = isRecord(payload.data) ? payload.data : payload;
  if (!Array.isArray(container.items)) {
    throw contractError("MFA credential list");
  }
  return container.items;
}

async function readJSON(response: Response, what: string): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    throw contractError(what);
  }
}

function normalizeId(credentialId: string): string {
  const trimmed = typeof credentialId === "string" ? credentialId.trim() : "";
  if (!trimmed || trimmed.length > 256) {
    throw new ApiError(400, "invalid_argument", "Invalid MFA credential ID");
  }
  return encodeURIComponent(trimmed);
}

export const mfaApi = {
  async listCredentials(): Promise<MFACredential[]> {
    const response = await requestResponse("/identity/mfa/credentials");
    const payload = await readJSON(response, "MFA credential list");
    const credentials = credentialItems(payload)
      .map(normalizeCredential)
      .filter((credential): credential is MFACredential => credential !== null);
    return credentials;
  },

  async revokeCredential(credentialId: string): Promise<void> {
    const response = await requestResponse(
      `/identity/mfa/credentials/${normalizeId(credentialId)}`,
      { method: "DELETE" },
    );
    await response.body?.cancel().catch(() => undefined);
  },

  beginTOTPEnrollment(): Promise<MFAEnrollmentChallenge> {
    return assistantRequest<MFAEnrollmentChallenge>(
      "/identity/mfa/totp/enroll",
      { method: "POST" },
    );
  },

  verifyChallenge(
    challengeId: string,
    response: string,
  ): Promise<MFAChallengeResult> {
    const trimmed = typeof challengeId === "string" ? challengeId.trim() : "";
    if (!trimmed || trimmed.length > 256) {
      throw new ApiError(400, "invalid_argument", "Invalid MFA challenge ID");
    }
    const code = typeof response === "string" ? response.trim() : "";
    if (!code || code.length > 64) {
      throw new ApiError(400, "invalid_argument", "Invalid MFA challenge response");
    }
    return assistantRequest<MFAChallengeResult>(
      `/identity/mfa/challenges/${encodeURIComponent(trimmed)}/verify`,
      {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ response: code }),
      },
    );
  },

  regenerateRecoveryCodes(): Promise<MFARecoveryCodeSet> {
    return assistantRequest<MFARecoveryCodeSet>(
      "/identity/mfa/recovery-codes/regenerate",
      { method: "POST" },
    );
  },
};

type PasskeyLocation = { protocol?: string; hostname?: string };

function hasWebAuthnAPI(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined"
  );
}

/**
 * Passkeys need a secure browser origin. The desktop WebView loads the app from
 * `wails:` / `wails.localhost`, which is not a valid WebAuthn RP origin, so the
 * UI must fall back to the browser handoff instead of calling the API.
 */
export function detectPasskeySupport(
  loc: PasskeyLocation | undefined = typeof globalThis.location !== "undefined"
    ? globalThis.location
    : undefined,
  hasWebAuthn: boolean = hasWebAuthnAPI(),
): PasskeySupportInfo {
  if (!hasWebAuthn) return { supported: false, reason: "unavailable_api" };
  const protocol = (loc?.protocol ?? "").toLowerCase();
  const hostname = (loc?.hostname ?? "").toLowerCase();
  if (protocol !== "https:" || hostname === "wails.localhost") {
    return { supported: false, reason: "webview_origin" };
  }
  return { supported: true, reason: "supported" };
}

const totpSecretPattern = /^[A-Za-z2-7]+=*$/;

/**
 * Parse the `secret` of an `otpauth://totp/...` provisioning URI without ever
 * logging or persisting it. Returns `null` for anything that is not a well
 * formed TOTP enrollment URI.
 */
export function extractTotpSecret(provisioningUri: string): string | null {
  if (typeof provisioningUri !== "string") return null;
  const trimmed = provisioningUri.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  if (!/^otpauth:\/\/totp\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol.toLowerCase() !== "otpauth:") return null;
  if (parsed.hostname.toLowerCase() !== "totp") return null;
  const secret = parsed.searchParams.get("secret");
  if (!secret) return null;
  const normalized = secret.replace(/\s+/g, "");
  if (normalized.length < 8 || normalized.length > 512) return null;
  if (!totpSecretPattern.test(normalized)) return null;
  return normalized;
}
