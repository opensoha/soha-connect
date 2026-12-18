import { useMemo, useState } from "react";
import {
  CheckCircleFilled,
  CloseCircleFilled,
  CopyOutlined,
  DownloadOutlined,
  ExclamationCircleFilled,
  ReloadOutlined,
  ToolOutlined,
} from "@ant-design/icons";
import { Alert, Button, Space, Tag } from "antd";
import { type Text, useText } from "@/i18n";
import {
  exportNetworkDoctor,
  healNetworkDoctor,
  runNetworkDoctor,
} from "@/native/host";
import { useAppStore } from "@/store";
import type {
  NetworkDoctorCheck,
  NetworkDoctorExportResult,
  NetworkDoctorHealReport,
  NetworkDoctorReport,
  NetworkDoctorStatus,
} from "@/types";

const remediationZh: Record<string, string> = {
  nic_enumeration_failed: "重启 Soha Connect，若仍无法读取网卡，请联系管理员。",
  nic_no_active_interface: "连接 Wi-Fi 或有线网络，并确认网卡已启用。",
  nic_no_active_address: "续租 DHCP 地址或重新连接网卡后再检查。",
  nic_mtu_low: "请将网卡 MTU 调整至至少 1280 字节，或联系管理员。",
  nic_tunnel_down: "重启 Soha 网络服务或重新连接内网 VPN。",
  dns_invalid_server: "请设置有效的 HTTPS 服务器地址。",
  dns_resolution_failed: "检查 DNS 服务器和域名配置，重新连接网络后再试。",
  dns_no_addresses: "清理 DNS 缓存并检查 DNS 服务器。",
  dns_fake_ip_detected: "将 Soha 服务器域名加入 DNS 直连列表，绕过 Fake-IP。",
  wintun_service_unavailable: "启动或重新安装 Soha 网络服务后再检查。",
  wintun_components_missing: "请用官方签名安装包修复缺失的隧道组件。",
  wintun_hash_unverified: "请使用官方签名安装包修复组件并重新校验。",
  wintun_tunnel_missing: "重新连接内网 VPN 或重启 Soha 网络服务。",
  wintun_runtime_degraded: "运行一键自愈，再重新连接内网。",
  wintun_mihomo_unavailable: "请在代理页面配置或刷新 Mihomo 订阅。",
  certificates_tls_failed: "检查服务器证书、证书信任链与系统时间。",
  certificates_tls_not_used: "请使用 HTTPS 服务器地址。",
  certificates_expired: "请联系管理员更新已过期的服务器证书。",
  certificates_expiring: "请联系管理员在证书过期前完成续期。",
  certificates_weak_tls: "请管理员停用 TLS 1.0 和 1.1，启用 TLS 1.2 或更高版本。",
  certificates_admission_unavailable: "请检查本机网络服务与企业认证状态。",
  certificates_admission_expired: "请在网络连接页更新企业认证证书。",
  certificates_admission_requires_action: "请在网络连接页完成企业认证配置。",
  certificates_enrollment_unavailable: "请检查网络服务与设备登记状态。",
  certificates_enrollment_revoked: "设备登记已撤销，请联系管理员。",
  certificates_enrollment_incomplete: "请先完成设备登记。",
  gateway_invalid_server: "请检查 Soha 服务器地址。",
  gateway_probe_failed: "检查网络、DNS 与网关可达性后重试。",
  gateway_unhealthy: "请联系管理员检查网关服务状态。",
  gateway_not_found: "请检查服务器地址和网关路径。",
  gateway_runtime_degraded: "请检查本机网络服务并重新连接。",
  gateway_session_incomplete: "请重新连接内网 VPN。",
  coexistence_status_unavailable: "请检查网络服务和代理接管状态。",
  coexistence_cleanup_pending: "请先完成代理停用和系统设置恢复。",
  coexistence_failed: "请检查代理接管状态并运行一键自愈。",
  coexistence_suspended: "请检查网络和授权状态，再重新启用代理接管。",
  coexistence_state_pending: "请等待接管状态稳定后再检查。",
  coexistence_tunnel_and_proxy: "请检查 VPN 和代理的路由及 DNS 分流规则。",
  coexistence_runtime_degraded: "请检查网络服务并运行一键自愈。",
  coexistence_mihomo_unavailable: "请检查代理内核和订阅状态。",
};

const checkTitleKeys: Record<string, keyof Text> = {
  nic: "networkDoctorCheckNic",
  dns: "networkDoctorCheckDns",
  wintun_runtime: "networkDoctorCheckWintun",
  certificates: "networkDoctorCheckCertificates",
  gateway: "networkDoctorCheckGateway",
  coexistence: "networkDoctorCheckCoexistence",
};

const stepTitleKeys: Record<string, keyof Text> = {
  reset_local_interception: "networkDoctorHealStepReset",
  flush_dns_cache: "networkDoctorHealStepFlushDNS",
  recover_vpn_proxy_session: "networkDoctorHealStepRecover",
  reverify_connectivity: "networkDoctorHealStepReverify",
};

function statusLabel(status: NetworkDoctorStatus, text: Text) {
  switch (status) {
    case "ok":
      return text.networkDoctorStatusOk;
    case "warning":
      return text.networkDoctorStatusWarning;
    default:
      return text.networkDoctorStatusError;
  }
}

function statusColor(status: NetworkDoctorStatus | undefined) {
  if (status === "ok") return "success";
  if (status === "warning") return "warning";
  if (status === "error") return "error";
  return "default";
}

function StatusIcon({ status }: { status: NetworkDoctorStatus }) {
  if (status === "ok") return <CheckCircleFilled aria-hidden />;
  if (status === "warning") return <ExclamationCircleFilled aria-hidden />;
  return <CloseCircleFilled aria-hidden />;
}

function checkTitle(check: NetworkDoctorCheck, text: Text) {
  const key = checkTitleKeys[check.id];
  return key ? text[key] : check.title;
}

function stepTitle(step: string, text: Text) {
  const key = stepTitleKeys[step];
  return key ? text[key] : step;
}

function stepStatusLabel(status: string, text: Text) {
  if (status === "completed") return text.networkDoctorStepCompleted;
  if (status === "skipped") return text.networkDoctorStepSkipped;
  return text.networkDoctorStepFailed;
}

function stepColor(status: string) {
  if (status === "completed") return "success";
  if (status === "skipped") return "default";
  return "error";
}

function checkedAtLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function NetworkDoctorPanel({ className }: { className?: string }) {
  const text = useText();
  const chinese = useAppStore(state => state.locale === "zh_CN");
  const [report, setReport] = useState<NetworkDoctorReport | null>(null);
  const [heal, setHeal] = useState<NetworkDoctorHealReport | null>(null);
  const [exportResult, setExportResult] = useState<NetworkDoctorExportResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [healing, setHealing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = checking || healing || exporting;

  const checkList = useMemo(() => report?.checks ?? [], [report]);

  const runCheck = async () => {
    setError(null);
    setChecking(true);
    try {
      const next = await runNetworkDoctor();
      setReport(next);
      setHeal(null);
    } catch {
      setError(text.networkDoctorError);
    } finally {
      setChecking(false);
    }
  };

  const runHeal = async () => {
    setError(null);
    setHealing(true);
    try {
      const next = await healNetworkDoctor();
      setHeal(next);
      setReport(next.postCheck);
    } catch {
      setError(text.networkDoctorHealError);
    } finally {
      setHealing(false);
    }
  };

  const runExport = async () => {
    setError(null);
    setCopied(false);
    setExporting(true);
    try {
      setExportResult(await exportNetworkDoctor(true));
    } catch {
      setError(text.networkDoctorExportError);
    } finally {
      setExporting(false);
    }
  };

  const copyJSON = async () => {
    if (!exportResult) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(exportResult.bundle, null, 2));
      setCopied(true);
      setError(null);
    } catch {
      setCopied(false);
      setError(text.networkDoctorCopyFailed);
    }
  };

  const overall = report?.overallStatus;
  const loadingLabel = checking
    ? text.networkDoctorLoading
    : healing
      ? text.networkDoctorHealing
      : exporting
        ? text.networkDoctorExporting
        : null;

  return (
    <section className={`network-doctor${className ? ` ${className}` : ""}`} aria-label={text.networkDoctorTitle}>
      <header className="network-doctor-header">
        <div className="network-doctor-heading">
          <div className="network-doctor-title-row">
            <h2>{text.networkDoctorTitle}</h2>
            <span role="status" aria-live="polite">
              <Tag
                color={statusColor(overall)}
                icon={overall ? <StatusIcon status={overall} /> : undefined}
                aria-label={`${text.networkDoctorOverallPrefix}: ${overall ? statusLabel(overall, text) : text.networkDoctorNotChecked}`}
              >
                {overall ? statusLabel(overall, text) : text.networkDoctorNotChecked}
              </Tag>
            </span>
          </div>
          <p className="network-doctor-subtitle">{text.networkDoctorSubtitle}</p>
        </div>
        <Space wrap className="network-doctor-actions">
          <Button
            type="primary"
            icon={<ReloadOutlined />}
            loading={checking}
            disabled={!checking && busy}
            onClick={runCheck}
            aria-label={text.networkDoctorRun}
          >
            {text.networkDoctorRun}
          </Button>
          <Button
            icon={<ToolOutlined />}
            loading={healing}
            disabled={!healing && busy}
            onClick={runHeal}
            aria-label={text.networkDoctorHeal}
          >
            {text.networkDoctorHeal}
          </Button>
          <Button
            icon={<DownloadOutlined />}
            loading={exporting}
            disabled={!exporting && busy}
            onClick={runExport}
            aria-label={text.networkDoctorExport}
          >
            {text.networkDoctorExport}
          </Button>
        </Space>
      </header>

      {error ? <Alert type="error" showIcon role="alert" title={error} /> : null}
      {loadingLabel ? (
        <p className="network-doctor-loading" role="status" aria-live="polite">
          {loadingLabel}
        </p>
      ) : null}

      {report ? (
        <div className="network-doctor-meta">
          <span>
            {text.networkDoctorCheckedAt}: {checkedAtLabel(report.checkedAt)}
          </span>
          <span>
            {text.networkDoctorPlatformMeta}: {report.platform}/{report.arch}
          </span>
          <span>
            {text.networkDoctorServerMeta}: {report.serverUrl || "-"}
          </span>
          <span>
            {text.networkDoctorAppVersionMeta}: {report.appVersion || "-"}
          </span>
        </div>
      ) : null}

      {checkList.length > 0 ? (
        <ul className="network-doctor-checks" aria-label={text.networkDoctorChecks}>
          {checkList.map((check) => (
            <li
              key={check.id}
              className={`network-doctor-check network-doctor-check-${check.status}`}
            >
              <div className="network-doctor-check-head">
                <span className="network-doctor-check-title">
                  <StatusIcon status={check.status} />
                  {checkTitle(check, text)}
                </span>
                <span className="network-doctor-check-tags">
                  {typeof check.latencyMs === "number" ? (
                    <span className="network-doctor-latency">
                      {text.networkDoctorLatency} {check.latencyMs} ms
                    </span>
                  ) : null}
                  <Tag color={statusColor(check.status)}>{statusLabel(check.status, text)}</Tag>
                </span>
              </div>
              <p className="network-doctor-summary">{check.summary}</p>
              {check.status !== "ok" && check.remediation ? (
                <p className="network-doctor-remediation" role="note">
                  <strong>{text.networkDoctorRemediation}:</strong> {chinese && Object.prototype.hasOwnProperty.call(remediationZh, check.code) ? remediationZh[check.code] : check.remediation}
                </p>
              ) : null}
              {check.code ? <span className="network-doctor-code">{check.code}</span> : null}
            </li>
          ))}
        </ul>
      ) : !busy ? (
        <p className="network-doctor-empty">{text.networkDoctorEmpty}</p>
      ) : null}

      {heal ? (
        <section className="network-doctor-heal" aria-label={text.networkDoctorHealReceipt}>
          <h3>
            {text.networkDoctorHealReceipt}
            <Tag color={statusColor(heal.overallStatus)}>{statusLabel(heal.overallStatus, text)}</Tag>
          </h3>
          <ol>
            {heal.steps.map((step, index) => (
              <li key={`${step.step}-${index}`} className="network-doctor-heal-step">
                <div className="network-doctor-heal-step-head">
                  <span>{stepTitle(step.step, text)}</span>
                  <span>{step.durationMs} ms</span>
                  <Tag color={stepColor(step.status)}>{stepStatusLabel(step.status, text)}</Tag>
                </div>
                <p>{step.summary}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {exportResult ? (
        <section className="network-doctor-export" aria-label={text.networkDoctorExportResult} role="status">
          <h3>{text.networkDoctorExportResult}</h3>
          <p>
            <span>{text.networkDoctorFilePath}: </span>
            <code>{exportResult.filePath || exportResult.fileName || "-"}</code>
          </p>
          <Space wrap>
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={copyJSON}
              aria-label={text.networkDoctorCopyJSON}
            >
              {copied ? text.networkDoctorCopied : text.networkDoctorCopyJSON}
            </Button>
          </Space>
        </section>
      ) : null}
    </section>
  );
}
