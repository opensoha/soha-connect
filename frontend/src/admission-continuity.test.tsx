import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdmissionContinuity } from "@/admission-continuity";
import { getNetworkAdmissionChoices } from "@/api";
import { getAdmissionStatus, getNetworkLinkStatus, runAdmissionAction } from "@/native/host";
import { networkChoiceScope, writeNetworkChoicePreferences } from "@/network-choice-preferences";
import { useAppStore } from "@/store";
import type { AdmissionStatus, HostState, Session } from "@/types";

vi.mock("@/api", () => ({ getNetworkAdmissionChoices: vi.fn() }));
vi.mock("@/native/host", () => ({
  getNetworkLinkStatus: vi.fn(), getAdmissionStatus: vi.fn(), runAdmissionAction: vi.fn(),
}));

const server = "https://office.example";
const deviceId = "device-1";
const userId = "user-1";
const profileId = "strict-office";
let root: Root;
let client: QueryClient;
let container: HTMLDivElement;
const guest = { known: true, connected: true, medium: "wifi" as const, openWifiSsid: "Guest", dnsServers: [] };
const disconnected = { known: true, connected: false, dnsServers: [] };
const installed = {
  supported: true,
  profiles: [{ id: profileId, siteId: "site", ssid: "Office", accessMedium: "wifi", state: "installed", adapterId: "wifi-1" }],
  adapters: [{ id: "wifi-1", name: "Wi-Fi", medium: "wifi", enabled: true, linkUp: true }],
} as AdmissionStatus;
const choices = () => ({
  items: [{
    accessNetworkId: profileId, siteId: "site", siteName: "Office", accessMedium: "wifi" as const, ssid: "Office",
    authentication: "radius_802_1x" as const, // gitleaks:allow -- public protocol enum
    accessProfile: "full" as const, policyVersion: 1, autoConnect: true,
    strictOnline: { leaseUntil: new Date(Date.now() + 20_000).toISOString() },
  }],
  bootstrapNetworks: [{ accessNetworkId: "guest", siteId: "site", name: "Guest", ssid: "Guest", priority: 1, autoConnect: false }],
});

beforeEach(() => {
  vi.resetAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const host = { serverUrl: server, app: { deviceId, platform: "darwin" } } as HostState;
  const session = { user: { userId } } as Session;
  useAppStore.setState({ host, session });
  writeNetworkChoicePreferences(networkChoiceScope(server, deviceId, userId), { preferred: profileId, autoConnect: [profileId] });
  vi.mocked(getNetworkAdmissionChoices).mockImplementation(async () => choices());
  vi.mocked(getNetworkLinkStatus).mockResolvedValue(disconnected);
  vi.mocked(getAdmissionStatus).mockResolvedValue(installed);
  vi.mocked(runAdmissionAction).mockResolvedValue(installed);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  onlineManager.setOnline(true);
  container.remove();
  localStorage.clear();
});

async function startContinuity() {
  await act(async () => {
    root.render(<QueryClientProvider client={client}><AdmissionContinuity /></QueryClientProvider>);
  });
}

it("waits for the Core lease and recovers when the App regains focus", async () => {
  vi.mocked(getNetworkAdmissionChoices).mockResolvedValueOnce({
    ...choices(), items: [{ ...choices().items[0], strictOnline: {} }],
  });
  await startContinuity();
  await vi.waitFor(() => expect(getNetworkAdmissionChoices).toHaveBeenCalledTimes(1));
  expect(runAdmissionAction).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(runAdmissionAction).toHaveBeenCalledWith("connect", { profileId }));
});

it("keeps a link to an open Wi-Fi with the configured guest SSID", async () => {
  vi.mocked(getNetworkLinkStatus).mockResolvedValue(guest);
  await startContinuity();
  await vi.waitFor(() => expect(getNetworkLinkStatus).toHaveBeenCalledTimes(1));
  expect(getNetworkAdmissionChoices).not.toHaveBeenCalled();
  expect(runAdmissionAction).not.toHaveBeenCalled();
});

it("keeps a link that comes up after authorization", async () => {
  vi.mocked(getNetworkLinkStatus)
    .mockResolvedValueOnce(disconnected)
    .mockResolvedValueOnce(guest);
  await startContinuity();
  await vi.waitFor(() => expect(getNetworkLinkStatus).toHaveBeenCalledTimes(2));
  expect(runAdmissionAction).not.toHaveBeenCalled();
});

it("automatically authenticates an opted-in non-strict TLS network without visiting the Network page", async () => {
  const ordinary = choices();
  vi.mocked(getNetworkAdmissionChoices).mockResolvedValue({
    ...ordinary, items: [{ ...ordinary.items[0], strictOnline: undefined }],
  });
  await startContinuity();
  await vi.waitFor(() => expect(runAdmissionAction).toHaveBeenCalledExactlyOnceWith("connect", { profileId }));
});

it.each(["withdrawn approval", "user disables automatic connection"])("honors %s during the final link check", async (change) => {
  const ordinary = { ...choices().items[0], strictOnline: undefined };
  const authorization = { items: [ordinary], bootstrapNetworks: [] };
  vi.mocked(getNetworkAdmissionChoices).mockResolvedValue(authorization);
  let finishLinkRead!: (value: typeof disconnected) => void;
  vi.mocked(getNetworkLinkStatus)
    .mockResolvedValueOnce(disconnected)
    .mockImplementationOnce(() => new Promise((resolve) => { finishLinkRead = resolve; }));
  await startContinuity();
  await vi.waitFor(() => expect(finishLinkRead).toBeTypeOf("function"));
  await act(async () => {
    if (change === "withdrawn approval") {
      client.setQueryData(["network-connection-options", networkChoiceScope(server, deviceId, userId)], { ...authorization, items: [] });
    } else {
      writeNetworkChoicePreferences(networkChoiceScope(server, deviceId, userId), { preferred: profileId, autoConnect: [] });
    }
    finishLinkRead(disconnected);
  });
  expect(runAdmissionAction).not.toHaveBeenCalled();
});

it("never prompts for a TTLS password in background recovery", async () => {
  const ordinary = choices();
  vi.mocked(getNetworkAdmissionChoices).mockResolvedValue({
    ...ordinary, items: [{ ...ordinary.items[0], strictOnline: undefined }],
  });
  vi.mocked(getAdmissionStatus).mockResolvedValue({
    ...installed,
    profiles: [{ ...installed.profiles[0], eapMethod: "ttls", innerMethod: "pap", credentialInteraction: "system-prompt" }],
  });
  await startContinuity();
  await vi.waitFor(() => expect(getAdmissionStatus).toHaveBeenCalledTimes(1));
  expect(runAdmissionAction).not.toHaveBeenCalled();
});

it.each(["offline", "transport", "strict", "expired", "old", "revoked", "denied", "certificate"])(
  "limits single-adapter recovery to fresh non-strict authorization: %s", async scenario => {
    const option = choices().items[0];
    const key = ["network-connection-options", networkChoiceScope(server,deviceId,userId)];
    const cached = { items: scenario === "revoked" ? [] : [{ ...option, strictOnline: scenario === "strict" ? option.strictOnline : undefined }], bootstrapNetworks: [] };
    client.setQueryData(key, cached, {updatedAt: Date.now() - (scenario === "old" ? 61_000 : 100)});
    const expiry = (expired: boolean) => new Date(Date.now() + (expired ? -1000 : 60_000)).toISOString();
    vi.mocked(getAdmissionStatus).mockResolvedValue({...installed, validUntil: expiry(scenario === "expired"), certificateUntil: expiry(scenario === "certificate")});
    if (scenario === "transport" || scenario === "denied") {
      vi.mocked(getNetworkAdmissionChoices).mockRejectedValue(Object.assign(new Error(), { code: scenario === "transport" ? "network_error" : "forbidden" }));
    } else {
      onlineManager.setOnline(false);
    }
    vi.useFakeTimers();
    try {
      vi.mocked(getNetworkLinkStatus).mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 25));
        return disconnected;
      });
      await startContinuity();
      await act(async () => vi.advanceTimersByTimeAsync(50));
      const earlyExit = ["strict", "revoked", "denied"].includes(scenario);
      expect(getNetworkLinkStatus).toHaveBeenCalledTimes(earlyExit ? 1 : 2);
      expect(getAdmissionStatus).toHaveBeenCalledTimes(earlyExit ? 0 : 1);
      if (scenario === "offline" || scenario === "transport") {
        expect(runAdmissionAction).toHaveBeenCalledExactlyOnceWith("connect", {profileId});
      } else {
        expect(runAdmissionAction).not.toHaveBeenCalled();
      }
      if (!onlineManager.isOnline()) expect(getNetworkAdmissionChoices).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each(["retry", "invalidated", "denied", "revoked", "expired"])("rechecks a failed Wi-Fi association: %s", async scenario => {
  const key = ["network-connection-options", networkChoiceScope(server, deviceId, userId)];
  const option = { ...choices().items[0], strictOnline: undefined };
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    client.setQueryData(key, { items: [option], bootstrapNetworks: [] });
    const until = new Date(now + 120_000).toISOString();
    vi.mocked(getAdmissionStatus).mockResolvedValue({ ...installed, validUntil: until, certificateUntil: until });
    vi.mocked(getNetworkAdmissionChoices).mockRejectedValue(Object.assign(new Error(), {code: "network_error"}));
    vi.mocked(runAdmissionAction).mockRejectedValue(new Error("association failed"));
    await startContinuity();
    await vi.waitFor(() => expect(runAdmissionAction).toHaveBeenCalledOnce());
    if (scenario === "invalidated") await client.invalidateQueries({queryKey: key});
    if (scenario === "denied") vi.mocked(getNetworkAdmissionChoices).mockRejectedValueOnce(Object.assign(new Error(), { code: "forbidden" }));
    if (scenario === "revoked") vi.mocked(getNetworkAdmissionChoices).mockResolvedValueOnce({ items: [], bootstrapNetworks: [] });
    clock.mockReturnValue(now + (scenario === "expired" ? 61_000 : 12_000));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(getNetworkAdmissionChoices).toHaveBeenCalledTimes(2);
    expect(runAdmissionAction).toHaveBeenCalledTimes(scenario === "retry" ? 2 : 1);
    if (scenario === "denied" || scenario === "revoked") {
      onlineManager.setOnline(false);
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      expect(runAdmissionAction).toHaveBeenCalledOnce();
    }
  } finally {
    clock.mockRestore();
  }
});

it("checks Core when only the browser reports offline", async () => {
  const key = ["network-connection-options", networkChoiceScope(server, deviceId, userId)];
  client.setQueryData(key, { items: [{ ...choices().items[0], strictOnline: undefined }], bootstrapNetworks: [] });
  vi.mocked(getNetworkAdmissionChoices).mockResolvedValue({ items: [], bootstrapNetworks: [] });
  const until = new Date(Date.now() + 60_000).toISOString();
  vi.mocked(getAdmissionStatus).mockResolvedValue({ ...installed, validUntil: until, certificateUntil: until });
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    await startContinuity();
    expect(getNetworkAdmissionChoices).toHaveBeenCalledOnce();
    expect(client.getQueryData(key)).toMatchObject({ items: [] });
    expect(runAdmissionAction).not.toHaveBeenCalled();
  } finally {
    online.mockRestore();
  }
});
