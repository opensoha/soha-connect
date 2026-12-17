import { useQuery } from '@tanstack/react-query'
import { getNetworkAdmissionChoices } from '@/api'
import { getAdmissionStatus, getNetworkLinkStatus } from '@/native/host'
import type { AdmissionStatus, NetworkConnectionOption, NetworkLinkStatus } from '@/types'

const maxNasReceiptAge = 120_000

type NetworkEnvironment = 'enterprise' | 'external' | 'offline' | 'unknown'

function observedEnterpriseLink(link: NetworkLinkStatus, admission: AdmissionStatus, options: NetworkConnectionOption[]): boolean {
  const now = Date.now()
  if (!admission.supported || admission.demo || !(Date.parse(admission.validUntil ?? '') > now)) return false

  return admission.profiles.some(profile => {
    if (profile.accessMedium !== link.medium || profile.state !== 'installed' ||
        profile.eapMethod !== 'tls' || profile.supported === false || !profile.adapterId) return false
    const adapter = admission.adapters.find(item => item.id === profile.adapterId)
    if (!adapter?.enabled || !adapter.linkUp || adapter.medium !== link.medium || adapter.name !== link.interfaceName) return false

    return options.some(option => {
      if (option.accessNetworkId !== profile.id || option.siteId !== profile.siteId ||
          option.accessMedium !== link.medium || option.ssid !== profile.ssid || option.nasSession?.state !== 'observed') return false
      const age = now - Date.parse(option.nasSession.lastReceivedAt ?? '')
      return age >= 0 && age <= maxNasReceiptAge
    })
  })
}

export function useVPNNetworkEnvironment(scope: string, deviceId: string, supported: boolean): NetworkEnvironment {
  const uplink = useQuery({
    queryKey: ['native-network-link'],
    queryFn: getNetworkLinkStatus,
    enabled: supported,
    refetchInterval: 10_000,
    refetchOnWindowFocus: 'always',
    retry: false,
  })
  const link = uplink.isSuccess && uplink.data.known && !uplink.data.demo ? uplink.data : undefined
  const evidence = useQuery({
    queryKey: ['vpn-network-environment', scope, link?.medium, link?.interfaceName, link?.openWifiSsid, link?.ipAddress, link?.gateway],
    queryFn: async () => {
      const [options, admission] = await Promise.all([
        getNetworkAdmissionChoices(deviceId),
        link?.openWifiSsid ? null : getAdmissionStatus(),
      ])
      return { options, admission }
    },
    enabled: Boolean(supported && scope && deviceId && link?.connected && (link.openWifiSsid || link.interfaceName)),
    refetchInterval: 10_000,
    refetchOnWindowFocus: 'always',
    retry: false,
    gcTime: 0,
  })

  if (!link) return 'unknown'
  if (!link.connected) return 'offline'
  if (!evidence.isSuccess || !evidence.data.options) return 'unknown'

  const { options, admission } = evidence.data
  if (link.medium === 'wifi' && link.openWifiSsid) {
    return options.items.some(item => item.ssid === link.openWifiSsid) ||
      options.bootstrapNetworks.some(item => item.ssid === link.openWifiSsid) ? 'unknown' : 'external'
  }
  return admission && observedEnterpriseLink(link, admission, options.items) ? 'enterprise' : 'unknown'
}
