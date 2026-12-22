package auth

import (
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"html"
	"io"
	"net/http"
)

const (
	desktopReturnURL     = "soha-connect://auth/return"
	callbackLaunchScript = `setTimeout(function(){window.location.href="soha-connect://auth/return";},150);`

	sohaMarkSVGPaths = `<path d="M52.00 114.55 L200.00 29.10 L348.00 114.55 L264.00 163.05 L264.00 200.00 L230.00 180.37 L230.00 143.42 L280.00 114.55 L200.00 68.36 L120.00 114.55 L170.00 143.42 L170.00 256.58 L120.00 285.45 L200.00 331.64 L280.00 285.45 L230.00 256.58 L264.00 236.95 L314.00 265.82 L314.00 171.13 L348.00 151.50 L348.00 285.45 L200.00 370.90 L52.00 285.45 L136.00 236.95 L136.00 163.05 L86.00 134.18 L86.00 228.87 L52.00 248.50 Z"/><path d="M200.00 180.00 L217.32 190.00 L217.32 210.00 L200.00 220.00 L182.68 210.00 L182.68 190.00 Z"/>`

	sohaFaviconDataURI = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 400'%3E%3Cg fill='%231677ff'%3E%3Cpath d='M52 114.55L200 29.1L348 114.55L264 163.05V200L230 180.37V143.42L280 114.55L200 68.36L120 114.55L170 143.42V256.58L120 285.45L200 331.64L280 285.45L230 256.58L264 236.95L314 265.82V171.13L348 151.5V285.45L200 370.9L52 285.45L136 236.95V163.05L86 134.18V228.87L52 248.5Z'/%3E%3Cpath d='M200 180L217.32 190V210L200 220L182.68 210V190Z'/%3E%3C/g%3E%3C/svg%3E"
)

var callbackLaunchScriptHash string

func init() {
	sum := sha256.Sum256([]byte(callbackLaunchScript))
	callbackLaunchScriptHash = base64.StdEncoding.EncodeToString(sum[:])
}

type callbackPageVariant string

const (
	callbackVariantSuccess   callbackPageVariant = "success"
	callbackVariantCancelled callbackPageVariant = "cancelled"
	callbackVariantAlready   callbackPageVariant = "already"
	callbackVariantInvalid   callbackPageVariant = "invalid"
)

type callbackPageCopy struct {
	title    string
	subtitle string
	enNote   string
	ctaLabel string
	tip      string
	badgeSVG string
	badgeBg  string
	autoOpen bool
}

func resolveCallbackPageCopy(variant callbackPageVariant) callbackPageCopy {
	const checkSVG = `<svg viewBox="0 0 16 16" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>`
	const warnSVG = `<svg viewBox="0 0 16 16" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4.2v4.3M8 11.4h.01"/></svg>`

	switch variant {
	case callbackVariantSuccess:
		return callbackPageCopy{
			title:    "登录成功",
			subtitle: "已完成 Soha Connect 安全认证，正在返回应用。若浏览器未自动弹出提示，请点击下方按钮。",
			enNote:   "Authentication complete. You may return to Soha Connect.",
			ctaLabel: "打开 Soha Connect",
			tip:      "浏览器弹窗中可勾选「始终允许」，之后可关闭此标签页。",
			badgeSVG: checkSVG,
			badgeBg:  "#16805a",
			autoOpen: true,
		}
	case callbackVariantCancelled:
		return callbackPageCopy{
			title:    "已取消登录",
			subtitle: "你已取消本次登录授权，可返回 Soha Connect 重新发起登录。",
			enNote:   "Authentication cancelled. You may return to Soha Connect.",
			ctaLabel: "返回 Soha Connect",
			tip:      "完成返回后可关闭此标签页。",
			badgeSVG: warnSVG,
			badgeBg:  "#ad6400",
			autoOpen: false,
		}
	case callbackVariantAlready:
		return callbackPageCopy{
			title:    "授权链接已使用",
			subtitle: "此次登录回调已完成处理，请直接返回 Soha Connect。",
			enNote:   "This callback has already been processed.",
			ctaLabel: "打开 Soha Connect",
			tip:      "无需重复刷新此页面，可直接关闭此标签页。",
			badgeSVG: warnSVG,
			badgeBg:  "#ad6400",
			autoOpen: false,
		}
	default:
		return callbackPageCopy{
			title:    "无效的登录回调",
			subtitle: "回调参数无效或已过期，请返回 Soha Connect 重新发起登录。",
			enNote:   "Invalid desktop login callback.",
			ctaLabel: "返回 Soha Connect",
			tip:      "如持续出现，请检查客户端是否保持打开状态。",
			badgeSVG: warnSVG,
			badgeBg:  "#cf304a",
			autoOpen: false,
		}
	}
}

func renderCallbackPage(variant callbackPageVariant) string {
	copy := resolveCallbackPageCopy(variant)
	scriptBlock := ""
	if copy.autoOpen {
		scriptBlock = "<script>" + callbackLaunchScript + "</script>"
	}
	return fmt.Sprintf(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>%s · Soha</title>
<link rel="icon" href="%s">
<style>
:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --tile-bg: #fafafa;
  --tile-border: #eaeaea;
  --text: #0f172a;
  --muted: #52525b;
  --subtle: #71717a;
  --primary: #1677ff;
  --primary-hover: #4096ff;
  --glow-opacity: 0.14;
  --shadow: 0 2px 10px rgba(0, 0, 0, 0.05);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0a0a0a;
    --tile-bg: #161616;
    --tile-border: #262626;
    --text: #ededed;
    --muted: #a1a1aa;
    --subtle: #71717a;
    --primary: #1668dc;
    --primary-hover: #3c89e8;
    --glow-opacity: 0.24;
    --shadow: 0 6px 24px rgba(0, 0, 0, 0.4);
  }
}
* { box-sizing: border-box; }
html, body { height: 100%%; margin: 0; }
body {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100dvh;
  padding: 24px;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}
body::before {
  content: "";
  position: fixed;
  top: -160px;
  left: 50%%;
  transform: translateX(-50%%);
  width: 640px;
  height: 320px;
  border-radius: 999px;
  background: radial-gradient(circle, var(--primary) 0%%, transparent 70%%);
  filter: blur(72px);
  opacity: var(--glow-opacity);
  pointer-events: none;
  z-index: 0;
}
main {
  position: relative;
  z-index: 1;
  width: 100%%;
  max-width: 420px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}
.brand-tile {
  position: relative;
  width: 68px;
  height: 68px;
  border-radius: 18px;
  background: var(--tile-bg);
  border: 1px solid var(--tile-border);
  box-shadow: var(--shadow);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 12px;
}
.brand-mark {
  width: 40px;
  height: 40px;
  display: block;
}
.status-badge {
  position: absolute;
  right: -5px;
  bottom: -5px;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: %s;
  border: 2px solid var(--bg);
  display: flex;
  align-items: center;
  justify-content: center;
}
.status-badge svg {
  width: 13px;
  height: 13px;
  display: block;
}
.brand-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  letter-spacing: -0.01em;
  margin-bottom: 20px;
}
h1 {
  margin: 0 0 10px;
  font-size: 24px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.025em;
}
.subtitle {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 1.65;
  color: var(--muted);
}
.en-note {
  margin: 0 0 24px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--subtle);
}
.cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 196px;
  height: 44px;
  padding: 0 24px;
  border-radius: 999px;
  background: var(--primary);
  color: #ffffff;
  font-size: 14px;
  font-weight: 500;
  text-decoration: none;
  transition: background-color 0.16s ease, transform 0.16s ease;
}
.cta:hover { background: var(--primary-hover); transform: translateY(-1px); }
.cta:active { transform: translateY(0); }
.tip {
  margin: 18px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--subtle);
}
</style>
</head>
<body>
<main>
  <div class="brand-tile">
    <svg class="brand-mark" viewBox="0 0 400 400" aria-hidden="true"><g fill="#1677ff">%s</g></svg>
    <span class="status-badge" aria-hidden="true">%s</span>
  </div>
  <div class="brand-name">Soha</div>
  <h1>%s</h1>
  <p class="subtitle">%s</p>
  <p class="en-note">%s</p>
  <a class="cta" href="%s">%s</a>
  <p class="tip">%s</p>
</main>
%s
</body>
</html>`,
		html.EscapeString(copy.title),
		sohaFaviconDataURI,
		copy.badgeBg,
		sohaMarkSVGPaths,
		copy.badgeSVG,
		html.EscapeString(copy.title),
		html.EscapeString(copy.subtitle),
		html.EscapeString(copy.enNote),
		desktopReturnURL,
		html.EscapeString(copy.ctaLabel),
		html.EscapeString(copy.tip),
		scriptBlock,
	)
}

func writeCallbackPage(writer http.ResponseWriter, status int, variant callbackPageVariant) {
	csp := "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'"
	if variant == callbackVariantSuccess {
		csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-" + callbackLaunchScriptHash + "'; frame-ancestors 'none'"
	}
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("Content-Security-Policy", csp)
	writer.Header().Set("Referrer-Policy", "no-referrer")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.Header().Set("Content-Type", "text/html; charset=utf-8")
	writer.WriteHeader(status)
	_, _ = io.WriteString(writer, renderCallbackPage(variant))
}
