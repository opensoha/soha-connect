import { Alert, Descriptions, Space, Tag, Typography } from "antd";
import { useQuery } from "@tanstack/react-query";
import { getNetworkStatus } from "@/native/host";
import { useAppStore } from "@/store";
import { networkChannelLabel, useNetworkText } from "@/i18n/network-i18n";

export function ChannelControlsPanel() {
  const net = useNetworkText();
  const host = useAppStore((s) => s.host);
  const user = useAppStore((s) => s.session?.user.userId);
  const supported = host?.app.platform === "windows";
  const query = useQuery({
    queryKey: ["native-channel-controls", host?.serverUrl, user],
    queryFn: getNetworkStatus,
    enabled: supported && Boolean(user),
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
  });
  const status = query.isSuccess ? query.data.channelControls : undefined;
  return (
    <Space orientation="vertical" size={12} style={{ width: "100%" }}>
      <Typography.Text strong>
        {net.channelProtection}
      </Typography.Text>
      {!supported ? (
        <Alert
          type="info"
          title={net.channelPlatformUnsupported}
        />
      ) : null}
      {query.isError ? (
        <Alert
          type="warning"
          title={net.channelStatusUnavailable}
          description={query.error.message}
        />
      ) : null}
      {supported && !status ? (
        <Typography.Text>
          {net.channelNoStatus}
        </Typography.Text>
      ) : null}
      {status ? (
        <>
          <Alert
            type={
              status.policyFresh && status.controlReachable ? "info" : "warning"
            }
            title={`${net.channelPolicyVersion} ${status.policyVersion}`}
            description={net.channelPolicyDescription}
          />
          <Typography.Text type="secondary">
            {status.policyFresh
              ? net.channelPolicyCurrent
              : net.channelPolicyUnconfirmed}{" "}
            ·{" "}
            {status.controlReachable
              ? net.channelControlReachable
              : net.channelControlUnreachable}{" "}
            · {networkChannelLabel(net, status.diagnostic)} · {status.lastObservedAt}
          </Typography.Text>
          <Descriptions
            size="small"
            column={1}
            items={status.channels.map((c) => ({
              key: c.name,
              label: networkChannelLabel(net, c.name),
              children: (
                <Space orientation="vertical" size={4}>
                  <Tag
                    color={
                      c.state === "failed" || c.state === "conflict"
                        ? "error"
                        : c.state === "partial" || c.state === "unsupported"
                          ? "warning"
                          : "default"
                    }
                  >
                    {networkChannelLabel(net, c.state)}
                  </Tag>
                  <span>
                    {networkChannelLabel(net, c.scope)} ·{" "}
                    {net.channelControlledTargets}:{" "}
                    {c.controlled}/{c.targets}
                  </span>
                  <span title={c.reasonCode}>{networkChannelLabel(net, c.reasonCode)}</span>
                </Space>
              ),
            }))}
          />
        </>
      ) : null}
      <Typography.Paragraph type="secondary">
        {net.channelCoverageNote}
      </Typography.Paragraph>
    </Space>
  );
}
