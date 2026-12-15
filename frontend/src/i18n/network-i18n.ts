import { useAppStore } from "@/store";

/**
 * Copy owned by the network surfaces: VPN, channel controls, admission and the
 * local proxy workbench. Keep every entry paired with its English counterpart
 * so `src/i18n.test.ts` can assert a complete, non-empty translation.
 */
export const networkZh = {
  // VPN panel
  vpnPreviousCleanupIncomplete: "旧连接尚未清理完成",
  vpnAutomatic: "自动",
  vpnTargetServer: "目标服务器",
  vpnCurrentServer: "当前服务器",
  vpnNotMeasured: "未测速",
  vpnStale: "已过期",
  vpnProbeFailed: "探测失败",
  vpnUnavailable: "不可用",
  vpnLatencyFirst: "延迟优先",
  vpnProviderFirst: "供应商优先",
  vpnPriority: "固定优先级",
  vpnNotCollected: "未采集",
  vpnMeasuring: "正在测速",
  vpnSelectingEntrance: "正在选择入口",
  vpnSwitching: "切换中",
  vpnConnectionProfile: "连接方案",
  vpnChooseServer: "选择服务器节点",
  vpnConfirmSwitch: "确认切换",
  vpnConfirmConnect: "确认连接",
  vpnAccessPoint: "接入点",
  vpnSimulatedLatency: "模拟延迟",
  vpnLatency: "延迟",
  vpnTunnelIP: "隧道 IP",
  vpnSessionDuration: "本次时长",
  vpnTransferRate: "上传 / 下载速率",
  vpnAutoSelectTitle: "自动选择",
  vpnAutoStrategyLabel: "自动策略",
  vpnActiveNodeBadge: "当前连接",
  vpnManualDisabledHint: "当前组织策略仅允许自动选择接入点",
  vpnProbeOnConnectHint: "连接时自动测速",
  vpnLastMeasuredAgo: "最近测速",
  vpnSecondsAgo: "秒前",
  vpnEmptyNodesTitle: "暂无可用接入点",
  vpnEmptyNodesHint: "设备完成入网并获取组织下发的 VPN 方案后，将在此展示自动选择与全部候选接入点延迟。",
  vpnAccessPointCount: "个接入点",
  vpnResetSelection: "取消变更",

  // Channel controls panel
  channelProtection: "端点通道保护",
  channelPlatformUnsupported:
    "此平台原生 USB、打印和剪贴板控制尚不支持",
  channelStatusUnavailable: "保护服务状态不可读",
  channelNoStatus: "尚未取得当前保护服务状态；不能视为已保护",
  channelPolicyVersion: "策略版本",
  channelPolicyDescription:
    "由受信任原生服务执行，关闭 VPN 不会解除。策略失联或过期时保留原限制；解除由管理员发布更高版本。",
  channelPolicyCurrent: "策略有效期内",
  channelPolicyUnconfirmed: "策略未确认或已过期",
  channelControlReachable: "控制面可达",
  channelControlUnreachable: "控制面不可达",
  channelControlledTargets: "控制数 / 目标数",
  channelCoverageNote:
    "覆盖当前可锁定 USB 卷、本机队列新任务和登记用户控制台的 Win32 剪贴板访问。忙碌/未知目标、既有打印句柄、热插拔间隙、远程打印、剪贴板历史/云同步和其他会话不作阻断承诺。不会读取或上传剪贴板正文。",
  channel_usb: "USB 存储卷",
  channel_print: "打印",
  channel_clipboard: "剪贴板",
  channel_current_usb_volumes: "当前 USB 卷",
  channel_local_new_print_jobs: "本机队列新任务",
  channel_enrolled_console_win32: "登记用户控制台 Win32 访问",
  channel_off: "限制已解除",
  channel_unconfigured: "尚未发布策略",
  channel_not_present: "当前无适用目标",
  channel_controlled: "已施加范围内控制",
  channel_partial: "部分目标未受控",
  channel_failed: "执行失败",
  channel_unsupported: "不支持",
  channel_conflict: "恢复冲突，需处理",
  channel_disabled: "该通道限制已关闭",
  channel_native_scope_only: "仅适用于声明的原生范围",
  channel_not_published: "管理员尚未发布策略",
  channel_volume_close_failed: "USB 卷锁释放未确认",
  channel_volume_inventory_failed: "无法枚举存储卷",
  channel_native_deadline: "本轮协调超时",
  channel_volume_readback_unknown: "现有卷锁身份读回不明",
  channel_volume_identity_unknown: "存储卷身份无法确认",
  channel_volume_access_denied: "无权锁定 USB 卷",
  channel_volume_busy_or_unsupported: "USB 卷忙碌或不支持锁定",
  channel_no_current_usb_volumes: "当前未发现 USB 卷",
  channel_printer_inventory_failed: "无法读取本机打印队列",
  channel_printer_restore_pending: "打印权限恢复尚未完成",
  channel_printer_acl_unconfirmed: "打印权限修改未确认",
  channel_no_local_print_queues: "当前无本机打印队列",
  channel_clipboard_cleanup_failed: "剪贴板守护进程退出未确认",
  channel_clipboard_guard_unavailable: "无法建立登记会话的剪贴板控制",
  channel_waiting_for_control: "等待控制面",
  channel_control_or_policy_unavailable: "控制面或策略不可用，保留原限制",
  channel_receipt_unconfirmed: "回执提交未确认",

  // Admission panel
  admissionDemoConnectNote: "模拟连接已发起，等待 NAS 观测。",
  admissionDemoPasswordSimulated: "演示环境会模拟密码认证。",

  // Proxy workbench
  proxyLocalProxy: "本机代理",
  proxyStatusReadFailed: "无法读取本机代理状态。",
  proxyRetry: "重试",
  proxyNetworkTakeover: "网络接管",
  proxyObservationStale: "观测已过期",
  proxyRunning: "运行中",
  proxyStopped: "已停止",
  proxyAwaitingState: "等待状态确认",
  proxyProcessChanged: "进程已变化，请重新核对连接状态。",
  proxyConnectionStillObserved: "请求已返回，连接仍在观察列表中。",
  proxyConnectionGone: "最新观察中已无此连接；也可能已自然结束。",
  proxyOperationFailed: "操作未完成，请刷新状态后重试。",
  proxyDisabledSuffix: "（已禁用）",
  proxySimulated: "模拟进程与流量",
  proxySohaManaged: "Soha 管理的本机进程",
  proxyExternallyManaged: "外部管理的进程",
  proxyStart: "开启",
  proxyStopConfirmTitle: "停止 Mihomo？",
  proxyStopConfirmBody: "当前代理连接可能中断。",
  proxyStop: "关闭",
  proxyTraffic: "Mihomo 流量",
  proxyUploadRate: "上传速率",
  proxyTotalUpload: "累计上传",
  proxyDownloadRate: "下载速率",
  proxyTotalDownload: "累计下载",
  proxyActiveConnections: "活动连接",
  proxyCurrentProcessSample: "本次进程观测",
  proxyNoSample: "暂无可用采样",
  proxyDirectWarning:
    "直接连接：本机会接收必要上游信息。发布方式不会自动切换。",
  proxyNodeSelection: "节点选择",
  proxyChooseNode: "选择此策略组使用的节点。",
  proxyStartToSwitchNodes: "开启 Mihomo 后可切换节点。",
  proxyNoNodes: "暂无可选节点",
  proxyProcessDetails: "进程详情、规则与诊断",
  proxyService: "服务",
  proxyConfiguration: "配置版本",
  proxyDelivery: "发布方式",
  proxyMappedNodes: "内网逐节点映射",
  proxyGateway: "聚合网关",
  proxyDirectSubscription: "直接连接",
  proxyUnknown: "未知",
  proxyRestart: "重启",
  proxyRepair: "恢复",
  proxyUpdateSubscription: "主动更新订阅",
  proxyNodeProbes: "节点测速",
  proxyProbeProfileLabel: "管理员批准的测速方案编号",
  proxyProbeProfilePlaceholder: "管理员批准的测速方案编号",
  proxyProbe: "测速",
  proxyMyRules: "我的规则",
  proxyOrganizationRules: "组织与生效规则",
  proxyRuleOrder:
    "平台保护 / 组织强制 → 我的规则 → 组织默认 → 兜底。组织规则只读。",
  proxyMaskedRules: "被屏蔽规则",
  proxyConnectionDetails: "连接详情",
  proxyTruncatedSuffix: "（已截断）",
  proxyConnectionFallback: "连接",
  proxyCloseConnectionConfirm: "关闭此连接？将影响当前传输。",
  proxyCloseConnection: "关闭此连接",
  proxyDnsLogs: "DNS、日志与诊断",
  proxyAdvanced: "高级诊断 / 可用功能",

  // Personal rules
  rulesSaved: "已保存，请核对实际生效规则。",
  rulesSaveFailed: "保存失败或版本冲突；草稿仍保留。",
  rulesOrganizationRevision: "组织版本",
  rulesPersonalRevision: "个人版本",
  rulesRevisionsChanged: "版本已更新，草稿保留。",
  rulesAcknowledgeRevisions: "确认新版本，保留草稿",
  rulesEnable: "启用规则",
  rulesMatcherType: "匹配类型",
  rulesMatcherValue: "匹配值",
  rulesRuleAction: "规则动作",
  rulesTarget: "目标",
  rulesMoveUp: "上移",
  rulesMoveDown: "下移",
  rulesDelete: "删除",
  rulesAddPersonal: "新增个人规则",
  rulesSaveAndValidate: "保存并验证",
  rulesPriorityHelp:
    "强制保护优先；直连不能绕过组织策略。失败保留草稿。",

  // Proxy interception
  interceptionNetworkTakeover: "网络接管",
  interceptionRequestReturned: "请求已返回，请核对下方实际状态。",
  interceptionRequestUnconfirmed:
    "请求未确认（可能超时或状态冲突）。已尝试刷新，请核对后再操作；不会自动重试。",
  interceptionStateInactive: "未接管",
  interceptionStatePreparing: "正在准备，尚未确认接管",
  interceptionStateActive: "已接管",
  interceptionStateStopping: "正在恢复原设置",
  interceptionStateSuspended: "已暂停",
  interceptionStateCleanupPending: "等待恢复原设置",
  interceptionStateFailed: "操作失败",
  interceptionScope:
    "系统代理影响遵循系统 HTTP(S) 代理的应用；TUN 接管本机路由及受管 DNS。启用或恢复可能中断本机连接。",
  interceptionUnknown: "未知",
  interceptionSystemProxyScope: "系统代理作用域",
  interceptionNetworkService: "网络服务",
  interceptionIncluded: "接管",
  interceptionExcluded: "不接管",
  interceptionManaged: "受管",
  interceptionUnknownState: "状态未知",
  interceptionRefresh: "刷新接管状态",
  interceptionReadFailed:
    "读取失败，保留上次观察；刷新成功前无法更改。",
  interceptionReviewLocalState:
    "本机状态需要核对。请检查服务与系统授权，刷新后重试；仍不可用时联系管理员。",
  interceptionSystemProxyTarget: "系统代理目标",
  interceptionObservedPrefix: "实际：",
  interceptionTunTarget: "TUN 目标",
  interceptionBackendImpact: "后端确认的影响范围",
  interceptionLastObserved: "最近观察",
  interceptionCapabilitiesUnavailable:
    "部分能力不可用。请检查本机服务、系统授权和活动网络后刷新；已有接管仍可请求恢复。",
  interceptionRestoreFirst:
    "需先恢复原设置。外部冲突时先核对系统网络设置，再重试恢复。",
  interceptionDisableConfirm: "停用接管并恢复原设置？",
  interceptionDisableAndRestore: "停用并恢复",
  interceptionRetryConfirm: "重试当前目标？",
  interceptionRetryTarget: "重试目标",
  interceptionChangeConfirm: "确认更改本机网络接管？",
  interceptionOn: "开启",
  interceptionOff: "关闭",
  interceptionConfirmChange: "确认更改",
  interceptionCancel: "取消",
  interceptionReasonTrustedNativeUiUnavailable:
    "请管理员核对可信 App 与已登记的用户会话。",
  interceptionReasonNativeInterceptionNotConfigured:
    "本机服务尚未配置代理，请管理员配置后刷新。",
  interceptionReasonNativeJournalUnreadable:
    "恢复记录无法验证，请保留现场并联系管理员。",
  interceptionReasonNativeApplyFailed:
    "启用未完成，请核对实际状态，先停用恢复再重试。",
  interceptionReasonNativeRestoreConflict:
    "系统设置被外部修改或无法验证，请管理员核对后重试恢复。",
  interceptionReasonNativeSessionOrNetworkChanged:
    "会话或网络已切换。请先恢复，再显式重新启用。",
  interceptionReasonNativeUiScopeRequired:
    "请先登录，并确认本机服务已绑定当前账号与服务器；需要配置时联系管理员。",
  interceptionReasonNativeUiScopeMismatch:
    "当前账号或服务器与本机接管绑定不一致。请切回绑定身份，或联系管理员调整。",
  interceptionReasonNativeUiScopeExpired:
    "App 身份续验已过期，接管已暂停。请重新登录，核对恢复状态后显式启用。",
  interceptionReasonNativeUiScopeChanged:
    "App 账号或服务器已切换，接管已暂停。请先恢复原设置，再按绑定身份显式启用。",
} as const;

export type NetworkText = typeof networkZh;

export const networkEn: Record<keyof typeof networkZh, string> = {
  // VPN panel
  vpnPreviousCleanupIncomplete: "Previous connection cleanup is incomplete",
  vpnAutomatic: "Automatic",
  vpnTargetServer: "Target server",
  vpnCurrentServer: "Current server",
  vpnNotMeasured: "Not measured",
  vpnStale: "Stale",
  vpnProbeFailed: "Probe failed",
  vpnUnavailable: "Unavailable",
  vpnLatencyFirst: "Latency first",
  vpnProviderFirst: "Provider first",
  vpnPriority: "Priority",
  vpnNotCollected: "Not collected",
  vpnMeasuring: "Measuring",
  vpnSelectingEntrance: "Selecting entrance",
  vpnSwitching: "Switching",
  vpnConnectionProfile: "Connection profile",
  vpnChooseServer: "Choose a VPN server",
  vpnConfirmSwitch: "Confirm switch",
  vpnConfirmConnect: "Connect",
  vpnAccessPoint: "Access point",
  vpnSimulatedLatency: "Simulated latency",
  vpnLatency: "Latency",
  vpnTunnelIP: "Tunnel IP",
  vpnSessionDuration: "Duration",
  vpnTransferRate: "Upload / download rate",
  vpnAutoSelectTitle: "Auto select",
  vpnAutoStrategyLabel: "Auto strategy",
  vpnActiveNodeBadge: "Connected",
  vpnManualDisabledHint: "Organization policy requires automatic access point selection",
  vpnProbeOnConnectHint: "Measured when connecting",
  vpnLastMeasuredAgo: "Measured",
  vpnSecondsAgo: "s ago",
  vpnEmptyNodesTitle: "No access points available yet",
  vpnEmptyNodesHint: "Once enrolled with an organization VPN profile, automatic selection and all candidate access points with latency will appear here.",
  vpnAccessPointCount: "access points",
  vpnResetSelection: "Cancel",

  // Channel controls panel
  channelProtection: "Endpoint channel protection",
  channelPlatformUnsupported:
    "Native USB, print and clipboard controls are unsupported on this platform",
  channelStatusUnavailable: "Protection service status unavailable",
  channelNoStatus:
    "No current protection service status; protection is not established",
  channelPolicyVersion: "Policy version",
  channelPolicyDescription:
    "Enforced by the trusted native service, independently of VPN. Controls remain on control loss or expiry. An administrator publishes a higher version to release them.",
  channelPolicyCurrent: "Policy is current",
  channelPolicyUnconfirmed: "Policy unconfirmed or expired",
  channelControlReachable: "Control plane reachable",
  channelControlUnreachable: "Control plane unreachable",
  channelControlledTargets: "Controlled / targets",
  channelCoverageNote:
    "Covers currently lockable USB volumes, new jobs on local queues and Win32 clipboard access in the enrolled console. Busy/unknown targets, existing print handles, hotplug gaps, remote printing, clipboard history/cloud sync and other sessions have no blocking claim. Clipboard bodies are not read or uploaded.",
  channel_usb: "USB storage volumes",
  channel_print: "Printing",
  channel_clipboard: "Clipboard",
  channel_current_usb_volumes: "Current USB volumes",
  channel_local_new_print_jobs: "New jobs on local queues",
  channel_enrolled_console_win32: "Enrolled console Win32 access",
  channel_off: "Restrictions released",
  channel_unconfigured: "No policy published",
  channel_not_present: "No current applicable targets",
  channel_controlled: "Scoped controls applied",
  channel_partial: "Some targets uncontrolled",
  channel_failed: "Execution failed",
  channel_unsupported: "Unsupported",
  channel_conflict: "Restoration conflict",
  channel_disabled: "Channel restriction disabled",
  channel_native_scope_only: "Applies only to the declared native scope",
  channel_not_published: "No administrator policy published",
  channel_volume_close_failed: "USB volume unlock unconfirmed",
  channel_volume_inventory_failed: "Volume inventory unavailable",
  channel_native_deadline: "Reconciliation deadline reached",
  channel_volume_readback_unknown: "Locked volume identity unconfirmed",
  channel_volume_identity_unknown: "Volume identity unconfirmed",
  channel_volume_access_denied: "USB volume lock access denied",
  channel_volume_busy_or_unsupported: "USB volume busy or lock unsupported",
  channel_no_current_usb_volumes: "No current USB volumes",
  channel_printer_inventory_failed: "Local print queue inventory unavailable",
  channel_printer_restore_pending: "Printer permissions need restoration",
  channel_printer_acl_unconfirmed: "Printer permission change unconfirmed",
  channel_no_local_print_queues: "No local print queues",
  channel_clipboard_cleanup_failed: "Clipboard guard exit unconfirmed",
  channel_clipboard_guard_unavailable:
    "Enrolled-session clipboard guard unavailable",
  channel_waiting_for_control: "Waiting for control plane",
  channel_control_or_policy_unavailable:
    "Control or policy unavailable; prior controls retained",
  channel_receipt_unconfirmed: "Receipt submission unconfirmed",

  // Admission panel
  admissionDemoConnectNote:
    "Simulated connection requested. Waiting for NAS observation.",
  admissionDemoPasswordSimulated:
    "Password authentication is simulated in this demo.",

  // Proxy workbench
  proxyLocalProxy: "Local proxy",
  proxyStatusReadFailed: "Unable to read local proxy status.",
  proxyRetry: "Retry",
  proxyNetworkTakeover: "Network takeover",
  proxyObservationStale: "Observation stale",
  proxyRunning: "Running",
  proxyStopped: "Stopped",
  proxyAwaitingState: "Awaiting state",
  proxyProcessChanged: "Process changed. Review the latest connections.",
  proxyConnectionStillObserved:
    "Request returned; the connection is still observed.",
  proxyConnectionGone:
    "Connection is absent from the latest observation; it may also have ended naturally.",
  proxyOperationFailed: "Operation failed. Refresh and retry.",
  proxyDisabledSuffix: " (disabled)",
  proxySimulated: "Simulated process and traffic",
  proxySohaManaged: "Soha-managed local process",
  proxyExternallyManaged: "Externally managed process",
  proxyStart: "Start",
  proxyStopConfirmTitle: "Stop Mihomo?",
  proxyStopConfirmBody: "Active proxy connections may be interrupted.",
  proxyStop: "Stop",
  proxyTraffic: "Mihomo traffic",
  proxyUploadRate: "Upload rate",
  proxyTotalUpload: "Total upload",
  proxyDownloadRate: "Download rate",
  proxyTotalDownload: "Total download",
  proxyActiveConnections: "Active connections",
  proxyCurrentProcessSample: "Current process sample",
  proxyNoSample: "No sample available",
  proxyDirectWarning:
    "Direct connection: this device receives necessary upstream information. Delivery mode never changes automatically.",
  proxyNodeSelection: "Node selection",
  proxyChooseNode: "Choose a node for this policy group.",
  proxyStartToSwitchNodes: "Start Mihomo to switch nodes.",
  proxyNoNodes: "No nodes available",
  proxyProcessDetails: "Process details, rules and diagnostics",
  proxyService: "Service",
  proxyConfiguration: "Configuration",
  proxyDelivery: "Delivery",
  proxyMappedNodes: "Mapped internal nodes",
  proxyGateway: "Gateway",
  proxyDirectSubscription: "Direct subscription",
  proxyUnknown: "Unknown",
  proxyRestart: "Restart",
  proxyRepair: "Repair",
  proxyUpdateSubscription: "Update subscription",
  proxyNodeProbes: "Node probes",
  proxyProbeProfileLabel: "Approved probe profile",
  proxyProbeProfilePlaceholder: "Administrator-approved probe profile",
  proxyProbe: "Probe",
  proxyMyRules: "My rules",
  proxyOrganizationRules: "Organization & effective rules",
  proxyRuleOrder:
    "Protection / required organization → personal → organization default → fallback. Organization rules are read-only.",
  proxyMaskedRules: "Masked rules",
  proxyConnectionDetails: "Connection details",
  proxyTruncatedSuffix: " (truncated)",
  proxyConnectionFallback: "Connection",
  proxyCloseConnectionConfirm:
    "Close this connection and interrupt its transfer?",
  proxyCloseConnection: "Close connection",
  proxyDnsLogs: "DNS, logs & diagnostics",
  proxyAdvanced: "Advanced / capabilities",

  // Personal rules
  rulesSaved: "Saved. Review effective rules.",
  rulesSaveFailed:
    "Save failed or revisions conflicted. Your draft is retained.",
  rulesOrganizationRevision: "Organization revision",
  rulesPersonalRevision: "Personal revision",
  rulesRevisionsChanged: "Revisions changed. Draft retained.",
  rulesAcknowledgeRevisions: "Acknowledge revisions, keep draft",
  rulesEnable: "Enable rule",
  rulesMatcherType: "Matcher type",
  rulesMatcherValue: "Matcher value",
  rulesRuleAction: "Rule action",
  rulesTarget: "Target",
  rulesMoveUp: "Up",
  rulesMoveDown: "Down",
  rulesDelete: "Delete",
  rulesAddPersonal: "Add personal rule",
  rulesSaveAndValidate: "Save and validate",
  rulesPriorityHelp:
    "Mandatory protection takes priority. Direct cannot bypass organization policy. Failed saves preserve drafts.",

  // Proxy interception
  interceptionNetworkTakeover: "Network takeover",
  interceptionRequestReturned:
    "Request returned. Review the observed state below.",
  interceptionRequestUnconfirmed:
    "Request unconfirmed (possibly timeout or conflict). Refresh requested; review before trying again. No automatic retry.",
  interceptionStateInactive: "Inactive",
  interceptionStatePreparing: "Preparing; takeover unconfirmed",
  interceptionStateActive: "Active",
  interceptionStateStopping: "Restoring settings",
  interceptionStateSuspended: "Suspended",
  interceptionStateCleanupPending: "Restoration pending",
  interceptionStateFailed: "Failed",
  interceptionScope:
    "System proxy affects apps following system HTTP(S) proxy settings. TUN takes over local routes and managed DNS. Enabling or restoring may interrupt local connections.",
  interceptionUnknown: "Unknown",
  interceptionSystemProxyScope: "System proxy scope",
  interceptionNetworkService: "Network service",
  interceptionIncluded: "Included",
  interceptionExcluded: "Excluded",
  interceptionManaged: "Managed",
  interceptionUnknownState: "Unknown state",
  interceptionRefresh: "Refresh takeover status",
  interceptionReadFailed:
    "Read failed. Last observation retained; refresh successfully before changing settings.",
  interceptionReviewLocalState:
    "Review the local service and system authorization, then refresh. Contact an administrator if unavailable.",
  interceptionSystemProxyTarget: "System proxy target",
  interceptionObservedPrefix: "Observed: ",
  interceptionTunTarget: "TUN target",
  interceptionBackendImpact: "Backend-confirmed impact",
  interceptionLastObserved: "Last observed",
  interceptionCapabilitiesUnavailable:
    "Some capabilities are unavailable. Check local service, system authorization and active network, then refresh. Existing takeover can still be restored.",
  interceptionRestoreFirst:
    "Restore original settings first. For external conflicts, review system network settings before retrying restoration.",
  interceptionDisableConfirm: "Disable takeover and restore original settings?",
  interceptionDisableAndRestore: "Disable and restore",
  interceptionRetryConfirm: "Retry current target?",
  interceptionRetryTarget: "Retry target",
  interceptionChangeConfirm: "Change local network takeover?",
  interceptionOn: "On",
  interceptionOff: "Off",
  interceptionConfirmChange: "Confirm change",
  interceptionCancel: "Cancel",
  interceptionReasonTrustedNativeUiUnavailable:
    "Ask an administrator to review the trusted app and enrolled user session.",
  interceptionReasonNativeInterceptionNotConfigured:
    "Local proxy is not configured. Ask an administrator to configure it, then refresh.",
  interceptionReasonNativeJournalUnreadable:
    "Recovery records cannot be verified. Preserve the current state and contact an administrator.",
  interceptionReasonNativeApplyFailed:
    "Activation did not complete. Review observed state; disable and restore before retrying.",
  interceptionReasonNativeRestoreConflict:
    "System settings changed externally or cannot be verified. Ask an administrator to review them before retrying restoration.",
  interceptionReasonNativeSessionOrNetworkChanged:
    "Session or network changed. Restore first, then explicitly enable again.",
  interceptionReasonNativeUiScopeRequired:
    "Sign in and confirm the local service is bound to this account and server. Contact an administrator if configuration is needed.",
  interceptionReasonNativeUiScopeMismatch:
    "This account or server does not match the local takeover binding. Switch to the bound identity or contact an administrator.",
  interceptionReasonNativeUiScopeExpired:
    "App identity verification expired and takeover is suspended. Sign in again, review restoration, then explicitly enable.",
  interceptionReasonNativeUiScopeChanged:
    "The app account or server changed and takeover is suspended. Restore original settings, then explicitly enable with the bound identity.",
};

export function useNetworkText(): NetworkText {
  const locale = useAppStore((state) => state.locale);
  return (locale === "en_US" ? networkEn : networkZh) as NetworkText;
}

/**
 * Channel diagnostics are opaque native codes. Only known codes have copy;
 * unknown codes are shown unchanged so operators still see the raw signal.
 */
export function networkChannelLabel(text: NetworkText, code: string): string {
  const key = `channel_${code}`;
  if (!Object.prototype.hasOwnProperty.call(networkZh, key)) return code;
  return text[key as keyof NetworkText];
}
