import { useLayoutEffect } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { canSwitchToStrictWifi } from "@/admission-continuity-policy";
import { getNetworkAdmissionChoices } from "@/api";
import { getAdmissionStatus, getNetworkLinkStatus, runAdmissionAction } from "@/native/host";
import { networkChoiceScope, readNetworkChoicePreferences } from "@/network-choice-preferences";
import { useAppStore } from "@/store";
import type { AdmissionStatus, NetworkConnectionOption, NetworkConnectionOptions, NetworkLinkStatus } from "@/types";

const probeInterval = 5_000;
const resumeGap = 25_000;
const maxAttempts = 2;
const offlineWindow = 60_000;

function networkUnavailable(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "network_error";
}

function locallyAuthorized(state: AdmissionStatus, updatedAt: number) {
  const now = Date.now();
  return now >= updatedAt && now - updatedAt < offlineWindow &&
    Date.parse(state.validUntil ?? "") > now && Date.parse(state.certificateUntil ?? "") > now;
}

function canAutoConnect(option: NetworkConnectionOption, link: NetworkLinkStatus) {
  return option.accessMedium === "wifi" && Boolean(option.ssid?.trim()) &&
    option.autoConnect === true && option.accessProfile !== "deny" && option.accessProfile !== "quarantine" &&
    link.known === true && !link.connected && !link.demo &&
    (!option.strictOnline || canSwitchToStrictWifi(option, link, Date.now()));
}

function installedTLS(option: NetworkConnectionOption, state: AdmissionStatus) {
  return state.supported && !state.demo && state.profiles.some((profile) =>
    profile.id === option.accessNetworkId && profile.siteId === option.siteId && profile.ssid === option.ssid &&
    profile.accessMedium === "wifi" && profile.state === "installed" && profile.supported !== false &&
    (profile.eapMethod === "tls" || profile.eapMethod === undefined) && profile.credentialInteraction === undefined &&
    state.adapters.some((adapter) => adapter.id === profile.adapterId && adapter.medium === "wifi" && adapter.enabled),
  );
}

export function AdmissionContinuity() {
  const server = useAppStore((state) => state.host?.serverUrl ?? "");
  const device = useAppStore((state) => state.host?.app.deviceId ?? "");
  const platform = useAppStore((state) => state.host?.app.platform);
  const user = useAppStore((state) => state.session?.user.userId ?? "");
  const scope = networkChoiceScope(server, device, user);
  const client = useQueryClient();

  useLayoutEffect(() => {
    if (!scope || !["darwin", "windows", "linux"].includes(platform ?? "")) return;
    let disposed = false;
    let running = false;
    let lastProbe = Date.now();
    let wasConnected: boolean | undefined;
    let attempts = 0;
    let lastAttempt = 0;
    let manualRevision = 0;
    const admissionKey = ["network-admission", scope];
    const operationKey = ["network-admission-operation", scope];
    const optionsKey = ["network-connection-options", scope];
    const isCurrent = () => {
      const state = useAppStore.getState();
      return !disposed && scope === networkChoiceScope(state.host?.serverUrl ?? "", state.host?.app.deviceId ?? "", state.session?.user.userId ?? "");
    };
    const probe = async () => {
      const now = Date.now();
      if (running || !isCurrent()) return;
      if (now - lastProbe >= resumeGap) attempts = 0;
      lastProbe = now;
      const preference = readNetworkChoicePreferences(scope);
      if (preference.autoConnect.length === 0 || client.isMutating({ mutationKey: operationKey })) return;
      const accessToken = useAppStore.getState().session?.accessToken;
      const revision = manualRevision;
      const initialAdmission = client.getQueryState<AdmissionStatus>(admissionKey);
      running = true;
      try {
        const link = await getNetworkLinkStatus();
        if (!isCurrent() || link.known !== true || link.demo) return;
        if (link.connected !== wasConnected) {
          wasConnected = link.connected;
          attempts = 0;
        }
        const cached = client.getQueryState<NetworkConnectionOptions>(optionsKey);
        const fetchOptions = (staleTime: number) => client.fetchQuery({
          queryKey: optionsKey,
          queryFn: () => getNetworkAdmissionChoices(device),
          staleTime,
          networkMode: "always",
          retry: false,
        });
        if (link.connected) {
          if (!link.openWifiSsid && onlineManager.isOnline()) await fetchOptions(offlineWindow / 2);
          return;
        }
        if (attempts >= maxAttempts || now - lastAttempt < 10_000) return;
        let offline = !onlineManager.isOnline() || !navigator.onLine;
        let transportFailure: unknown;
        let authorized = cached?.data;
        if (!offline) {
          try {
            authorized = await fetchOptions(0);
          } catch (error) {
            if (!networkUnavailable(error)) return;
            transportFailure = error;
            offline = true;
          }
        }
        if (!authorized || (offline && (cached?.status !== "success" || cached.isInvalidated))) return;
        if (!isCurrent()) return;
        const candidates = authorized.items.filter((option) =>
          option.accessNetworkId && preference.autoConnect.includes(option.accessNetworkId) &&
          (!offline || (!option.strictOnline && option.policyVersion > 0)) && canAutoConnect(option, link),
        );
        if (candidates.length === 0) return;
        const state = await getAdmissionStatus();
        if (!isCurrent() || !state.supported || state.demo) return;
        candidates.sort((left, right) => {
          const preferred = Number(right.accessNetworkId === preference.preferred) - Number(left.accessNetworkId === preference.preferred);
          return preferred || (left.recommendationPriority ?? Infinity) - (right.recommendationPriority ?? Infinity);
        });
        const target = candidates.find((option) => installedTLS(option, state));
        const profileId = target?.accessNetworkId;
        if (!target || !profileId) return;
        const current = await getNetworkLinkStatus();
        const currentAdmission = client.getQueryState<AdmissionStatus>(admissionKey);
        const currentAuthority = client.getQueryState<NetworkConnectionOptions>(optionsKey);
        if (offline && (!cached || !locallyAuthorized(state, cached.dataUpdatedAt) || !currentAuthority ||
          currentAuthority.data !== cached.data || currentAuthority.dataUpdatedAt !== cached.dataUpdatedAt ||
          currentAuthority.fetchStatus !== "idle" ||
          (transportFailure ? currentAuthority.error !== transportFailure : currentAuthority.status !== "success" || currentAuthority.isInvalidated))) return;
        const approved = (offline || currentAuthority?.status === "success") && currentAuthority?.data?.items.find((option) =>
          option.accessNetworkId === profileId && option.siteId === target.siteId && option.ssid === target.ssid,
        );
        if (!isCurrent() || accessToken !== useAppStore.getState().session?.accessToken ||
          manualRevision !== revision || client.isMutating({ mutationKey: operationKey }) ||
          (currentAdmission !== initialAdmission && currentAdmission &&
            (currentAdmission.status !== "success" || !currentAdmission.data || !installedTLS(target, currentAdmission.data))) ||
          !readNetworkChoicePreferences(scope).autoConnect.includes(profileId) ||
          !approved || approved.policyVersion !== target.policyVersion || (offline && approved.strictOnline) || !canAutoConnect(approved, current)) return;
        attempts++;
        lastAttempt = Date.now();
        const result = await runAdmissionAction("connect", { profileId });
        if (isCurrent() && manualRevision === revision) {
          client.setQueryData(admissionKey, result);
          void client.invalidateQueries({ queryKey: ["native-network-link"] });
        }
      } catch {
        // A later probe can retry once. The native network page renders connection errors and status.
      } finally {
        running = false;
      }
    };
    const wake = () => { void probe(); };
    const unwatchLink = client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success" || event.query.queryKey[0] !== "native-network-link") return;
      const link = event.query.state.data as NetworkLinkStatus | undefined;
      if (link?.known === true && !link.demo) wake();
    });
    const unwatchActions = client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "pending") return;
      const key = event.mutation.options.mutationKey;
      if (key?.[0] === operationKey[0] && key[1] === scope) manualRevision++;
    });
    const timer = window.setInterval(wake, probeInterval);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    wake();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      unwatchLink();
      unwatchActions();
    };
  }, [client, device, platform, scope]);
  return null;
}
