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
  --bg: #f4f7fb;
  --wash-a: rgba(22, 119, 255, 0.14);
  --wash-b: rgba(56, 189, 248, 0.12);
  --paper: #ffffff;
  --border: #e4e7ec;
  --hairline: rgba(15, 23, 42, 0.08);
  --text: #0f172a;
  --muted: #52525b;
  --subtle: #71717a;
  --primary: #1677ff;
  --primary-hover: #4096ff;
  --badge-bg: rgba(22, 119, 255, 0.08);
  --badge-border: rgba(22, 119, 255, 0.18);
  --shadow-float: 0 18px 42px -18px rgba(15, 23, 42, 0.14), 0 4px 12px -4px rgba(15, 23, 42, 0.06);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0c1118;
    --wash-a: rgba(22, 119, 255, 0.22);
    --wash-b: rgba(56, 189, 248, 0.14);
    --paper: #141922;
    --border: rgba(255, 255, 255, 0.1);
    --hairline: rgba(255, 255, 255, 0.08);
    --text: #f1f5f9;
    --muted: #a1a1aa;
    --subtle: #71717a;
    --primary: #1668dc;
    --primary-hover: #3c89e8;
    --badge-bg: rgba(22, 119, 255, 0.16);
    --badge-border: rgba(64, 150, 255, 0.28);
    --shadow-float: 0 22px 48px -18px rgba(0, 0, 0, 0.6), 0 4px 14px -4px rgba(0, 0, 0, 0.35);
  }
}
* { box-sizing: border-box; }
html, body { height: 100%%; margin: 0; }
body {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(24px, 1fr) auto minmax(24px, 1fr);
  justify-items: center;
  row-gap: 12px;
  min-height: 100dvh;
  padding: 20px clamp(16px, 4vw, 36px);
  background:
    radial-gradient(64%% 52%% at 18%% 16%%, var(--wash-a), transparent 60%%),
    radial-gradient(56%% 48%% at 84%% 82%%, var(--wash-b), transparent 62%%),
    var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}
main {
  grid-row: 2;
  width: min(100%%, 448px);
}
.card {
  display: grid;
  gap: 18px;
  padding: 32px;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--paper);
  box-shadow: var(--shadow-float);
  text-align: center;
}
.brand-row {
  display: flex;
  justify-content: center;
}
.brand-tile {
  position: relative;
  width: 48px;
  height: 48px;
  border-radius: 12px;
  background: var(--badge-bg);
  border: 1px solid var(--badge-border);
  box-shadow: 0 2px 8px rgba(22, 119, 255, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
}
.brand-mark {
  width: 30px;
  height: 30px;
  display: block;
}
.status-badge {
  position: absolute;
  right: -6px;
  bottom: -6px;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: %s;
  border: 2px solid var(--paper);
  display: flex;
  align-items: center;
  justify-content: center;
}
.status-badge svg {
  width: 11px;
  height: 11px;
  display: block;
}
.heading h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: -0.02em;
}
.subtitle {
  margin: 8px 0 0;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--muted);
}
.cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%%;
  height: 44px;
  padding: 0 20px;
  border-radius: 8px;
  background: var(--primary);
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.01em;
  text-decoration: none;
  transition: background-color 0.18s ease, transform 0.18s ease;
}
.cta:hover { background: var(--primary-hover); transform: translateY(-1px); }
.cta:active { transform: translateY(0); }
.tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--subtle);
}
.card-footer {
  margin: 0;
  padding-top: 12px;
  border-top: 1px solid var(--hairline);
  font-size: 12px;
  color: var(--subtle);
}
.copyright {
  grid-row: 3;
  align-self: end;
  width: 100%%;
  font-size: 12px;
  line-height: 1.5;
  color: var(--muted);
  text-align: center;
}
</style>
</head>
<body>
<main>
  <section class="card" aria-labelledby="callback-title">
    <div class="brand-row">
      <div class="brand-tile">
        <svg class="brand-mark" viewBox="0 0 400 400" aria-hidden="true"><g fill="#1677ff">%s</g></svg>
        <span class="status-badge" aria-hidden="true">%s</span>
      </div>
    </div>
    <header class="heading">
      <h1 id="callback-title">%s</h1>
      <p class="subtitle">%s</p>
    </header>
    <a class="cta" href="%s">%s</a>
    <p class="tip">%s</p>
    <footer class="card-footer">Soha Connect · 登录授权</footer>
  </section>
</main>
<div class="copyright">© 2026 Soha 版权所有，由项目贡献者设计与开发。</div>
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
