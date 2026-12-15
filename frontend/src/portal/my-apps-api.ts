import { ApiError, assistantRequest, validateExternalHostedAppURL } from "@/api";
import type {
  HostedApp,
  HostedAppRevision,
  HostedAppStatus,
  HostedAppVisibilityInput,
} from "@/types";

export type HostedAppListEnvelope = { items: HostedApp[]; total: number };

export type HostedAppRevisionListEnvelope = {
  items: HostedAppRevision[];
  total?: number;
};

export type HostedAppRevisionLog = {
  source: "build" | "runtime";
  code: string;
  message: string;
  at: string;
};

export type HostedAppRevisionLogsEnvelope = { items: HostedAppRevisionLog[] };

export type DeleteHostedAppResult = { appId: string; deleted: boolean };

const jsonHeaders = { "Content-Type": "application/json" };

function requireRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiError(
      0,
      "response_contract_mismatch",
      `Invalid ${what} response`,
    );
  }
  return value as Record<string, unknown>;
}

function requireItems<T>(value: unknown, what: string): T[] {
  const record = requireRecord(value, what);
  if (!Array.isArray(record.items)) {
    throw new ApiError(
      0,
      "response_contract_mismatch",
      `Invalid ${what} response`,
    );
  }
  return record.items as T[];
}

function normalizeAppId(appId: string): string {
  const trimmed = typeof appId === "string" ? appId.trim() : "";
  if (!trimmed || trimmed.length > 256) {
    throw new ApiError(400, "invalid_argument", "Invalid hosted app ID");
  }
  return encodeURIComponent(trimmed);
}

function requireHostedApp(value: unknown, what: string): HostedApp {
  const record = requireRecord(value, what);
  if (typeof record.id !== "string" || !record.id) {
    throw new ApiError(
      0,
      "response_contract_mismatch",
      `Invalid ${what} response`,
    );
  }
  return value as HostedApp;
}

function optionalReason(reason?: string): string | undefined {
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  return trimmed ? trimmed : undefined;
}

function writeInit(payload: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  };
}

export const myAppsApi = {
  async listMyApps(params?: {
    query?: string;
    status?: HostedAppStatus;
    limit?: number;
    offset?: number;
  }): Promise<HostedAppListEnvelope> {
    const searchParams = new URLSearchParams({ scope: "mine" });
    const query = params?.query?.trim();
    if (query) searchParams.set("query", query);
    if (params?.status) searchParams.set("status", params.status);
    if (typeof params?.limit === "number")
      searchParams.set("limit", String(params.limit));
    if (typeof params?.offset === "number")
      searchParams.set("offset", String(params.offset));
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps?${searchParams.toString()}`,
    );
    const record = requireRecord(result, "hosted app list");
    if (
      !Array.isArray(record.items) ||
      typeof record.total !== "number" ||
      record.total < 0
    ) {
      throw new ApiError(
        0,
        "response_contract_mismatch",
        "Invalid hosted app list response",
      );
    }
    return { items: record.items as HostedApp[], total: record.total };
  },

  async getApp(appId: string): Promise<HostedApp> {
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps/${normalizeAppId(appId)}`,
    );
    return requireHostedApp(result, "hosted app");
  },

  async listRevisions(
    appId: string,
    params?: { limit?: number; offset?: number },
  ): Promise<HostedAppRevisionListEnvelope> {
    const searchParams = new URLSearchParams();
    if (typeof params?.limit === "number")
      searchParams.set("limit", String(params.limit));
    if (typeof params?.offset === "number")
      searchParams.set("offset", String(params.offset));
    const suffix = searchParams.toString();
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps/${normalizeAppId(appId)}/revisions${
        suffix ? `?${suffix}` : ""
      }`,
    );
    const items = requireItems<HostedAppRevision>(result, "revision list");
    const record = requireRecord(result, "revision list");
    const total =
      typeof record.total === "number" && record.total >= 0
        ? record.total
        : undefined;
    return total === undefined ? { items } : { items, total };
  },

  async getRevisionLogs(
    appId: string,
    revisionId: string,
  ): Promise<HostedAppRevisionLogsEnvelope> {
    const revision = typeof revisionId === "string" ? revisionId.trim() : "";
    if (!revision || revision.length > 256) {
      throw new ApiError(400, "invalid_argument", "Invalid hosted app revision ID");
    }
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps/${normalizeAppId(appId)}/revisions/${encodeURIComponent(
        revision,
      )}/logs`,
    );
    const items = requireItems<HostedAppRevisionLog>(result, "revision logs");
    return { items };
  },

  async updateVisibility(
    appId: string,
    input: { visibility: HostedAppVisibilityInput; reason?: string },
  ): Promise<HostedApp> {
    const payload: Record<string, unknown> = { visibility: input.visibility };
    const reason = optionalReason(input.reason);
    if (reason) payload.reason = reason;
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps/${normalizeAppId(appId)}/visibility`,
      { ...writeInit(payload), method: "PUT" },
    );
    return requireHostedApp(result, "hosted app");
  },

  async takeOffline(appId: string, reason?: string): Promise<HostedApp> {
    const payload: Record<string, unknown> = {};
    const trimmed = optionalReason(reason);
    if (trimmed) payload.reason = trimmed;
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps/${normalizeAppId(appId)}/offline`,
      writeInit(payload),
    );
    return requireHostedApp(result, "hosted app");
  },

  async bringOnline(appId: string, reason?: string): Promise<HostedApp> {
    const payload: Record<string, unknown> = {};
    const trimmed = optionalReason(reason);
    if (trimmed) payload.reason = trimmed;
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps/${normalizeAppId(appId)}/online`,
      writeInit(payload),
    );
    return requireHostedApp(result, "hosted app");
  },

  async deleteApp(
    appId: string,
    input: { confirmationName: string; reason?: string },
  ): Promise<DeleteHostedAppResult> {
    const confirmationName =
      typeof input?.confirmationName === "string"
        ? input.confirmationName.trim()
        : "";
    if (!confirmationName || confirmationName.length > 256) {
      throw new ApiError(
        400,
        "invalid_argument",
        "Invalid hosted app confirmation name",
      );
    }
    const payload: Record<string, unknown> = { confirmationName };
    const reason = optionalReason(input.reason);
    if (reason) payload.reason = reason;
    const result = await assistantRequest<unknown>(
      `/app-hosting/apps/${normalizeAppId(appId)}/delete`,
      writeInit(payload),
    );
    const record = requireRecord(result, "hosted app deletion");
    const deleted = record.deleted;
    if (typeof record.appId !== "string" || deleted !== true) {
      throw new ApiError(
        0,
        "response_contract_mismatch",
        "Invalid hosted app deletion response",
      );
    }
    return { appId: record.appId, deleted: true };
  },
};

/**
 * Resolve a hosted app URL for the native browser handoff. Only absolute
 * http(s) URLs without embedded credentials are accepted; everything else is
 * treated as unsafe and yields `null` so callers never navigate blindly.
 */
export function resolveSafeHostedUrl(
  rawUrl: string | undefined | null,
  serverUrl?: string,
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const resolved = validateExternalHostedAppURL(trimmed, serverUrl);
    return resolved.length > 4096 ? null : resolved;
  } catch {
    return null;
  }
}
