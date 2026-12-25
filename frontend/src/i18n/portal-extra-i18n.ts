import { useAppStore } from "@/store";

export const portalExtraZh = {
  // Personal account MFA
  mfaTitle: "账号安全",
  mfaSubtitle: "管理认证器、恢复码与 Passkey，保护个人账号",
  mfaStatusEnabled: "已开启多因素认证",
  mfaStatusDisabled: "尚未开启多因素认证",
  mfaLoadFailed: "账号安全信息读取失败",
  mfaNoPermission: "当前账号无权管理多因素认证",
  mfaCredentialsEmpty: "尚未绑定任何验证方式",
  mfaCredentialCreatedAt: "绑定时间",
  mfaTotpEnroll: "绑定认证器",
  mfaTotpEnrollFailed: "认证器绑定失败，请重新尝试",
  mfaTotpSecretHint: "请在认证器应用中手动输入以下密钥，密钥仅在此处显示一次",
  mfaTotpCodePlaceholder: "输入 6 位验证码",
  mfaTotpVerify: "验证并完成绑定",
  mfaTotpVerified: "认证器已绑定",
  mfaTotpVerifyFailed: "验证码校验失败，请检查后重试",
  mfaTotpRevoke: "解绑",
  mfaTotpRevoked: "验证方式已解绑",
  mfaTotpRevokeConfirm: "确认解绑该验证方式？解绑后需重新绑定才能使用",
  mfaRecoveryTitle: "一次性恢复码",
  mfaRecoveryGenerate: "生成新的恢复码",
  mfaRecoveryWarning: "新的恢复码会立即作废旧恢复码，请妥善保存在安全位置",
  mfaRecoveryOnceOnly: "恢复码仅显示一次，关闭后无法再次查看",
  mfaRecoveryCopy: "复制恢复码",
  mfaRecoveryCopied: "恢复码已复制",
  mfaRecoveryCopyFailed: "复制失败，请手动记录",
  mfaRecoveryGenerateFailed: "恢复码生成失败，请稍后重试",
  mfaRecoveryEmpty: "暂无可用恢复码",
  mfaPasskeyTitle: "Passkey",
  mfaPasskeyDescription: "使用系统生物识别或安全密钥免密登录",
  mfaPasskeySupported: "当前环境支持 Passkey",
  mfaPasskeyUnavailableApi: "当前环境不支持 Passkey，请升级浏览器或系统",
  mfaPasskeyWebviewLimit: "桌面 WebView 无法直接管理 Passkey，请在浏览器中完成绑定与管理",
  mfaPasskeyManageInBrowser: "在浏览器管理 Passkey",
  mfaPasskeyOpenFailed: "无法打开浏览器，请手动访问控制台",
  mfaServerUnsupported: "服务端暂未提供该能力，稍后会自动可用",
  mfaServerUnsupportedTitle: "该功能暂不可用",
  mfaActionFailed: "操作失败，请稍后重试",
  mfaRefresh: "刷新",
  mfaRetry: "重试",
  mfaCancel: "取消",
  mfaConfirm: "确认",
};

export const portalExtraEn = {
  // Personal account MFA
  mfaTitle: "Account security",
  mfaSubtitle: "Manage authenticators, recovery codes and passkeys",
  mfaStatusEnabled: "Multi-factor authentication is on",
  mfaStatusDisabled: "Multi-factor authentication is off",
  mfaLoadFailed: "Unable to load account security",
  mfaNoPermission: "This account cannot manage multi-factor authentication",
  mfaCredentialsEmpty: "No verification method linked yet",
  mfaCredentialCreatedAt: "Linked",
  mfaTotpEnroll: "Link authenticator",
  mfaTotpEnrollFailed: "Unable to start authenticator enrollment. Please retry.",
  mfaTotpSecretHint:
    "Enter this secret in your authenticator app. It is shown only once.",
  mfaTotpCodePlaceholder: "Enter the 6-digit code",
  mfaTotpVerify: "Verify and finish",
  mfaTotpVerified: "Authenticator linked",
  mfaTotpVerifyFailed: "Code verification failed. Check the code and retry.",
  mfaTotpRevoke: "Unlink",
  mfaTotpRevoked: "Verification method unlinked",
  mfaTotpRevokeConfirm:
    "Unlink this verification method? You must link it again to use it.",
  mfaRecoveryTitle: "One-time recovery codes",
  mfaRecoveryGenerate: "Generate new recovery codes",
  mfaRecoveryWarning:
    "New codes invalidate the previous set immediately. Store them somewhere safe.",
  mfaRecoveryOnceOnly: "Codes are shown only once and cannot be viewed again",
  mfaRecoveryCopy: "Copy recovery codes",
  mfaRecoveryCopied: "Recovery codes copied",
  mfaRecoveryCopyFailed: "Copy failed. Write the codes down manually.",
  mfaRecoveryGenerateFailed: "Unable to generate recovery codes. Please retry.",
  mfaRecoveryEmpty: "No recovery codes available",
  mfaPasskeyTitle: "Passkey",
  mfaPasskeyDescription: "Sign in passwordless with biometrics or a security key",
  mfaPasskeySupported: "Passkeys are supported in this environment",
  mfaPasskeyUnavailableApi:
    "Passkeys are unavailable here. Update your browser or operating system.",
  mfaPasskeyWebviewLimit:
    "The desktop WebView cannot manage passkeys directly. Link and manage them in a browser.",
  mfaPasskeyManageInBrowser: "Manage passkeys in browser",
  mfaPasskeyOpenFailed: "Unable to open the browser. Open the console manually.",
  mfaServerUnsupported:
    "The server does not offer this capability yet. It will become available automatically.",
  mfaServerUnsupportedTitle: "This feature is not available yet",
  mfaActionFailed: "Action failed. Please try again.",
  mfaRefresh: "Refresh",
  mfaRetry: "Retry",
  mfaCancel: "Cancel",
  mfaConfirm: "Confirm",
};

export type PortalExtraText = typeof portalExtraZh;

export function usePortalExtraText(): PortalExtraText {
  const locale = useAppStore((state) => state.locale);
  return (locale === "en_US" ? portalExtraEn : portalExtraZh) as PortalExtraText;
}
