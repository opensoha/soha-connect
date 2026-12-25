package auth

import (
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"html"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
)

const (
	desktopReturnURL     = "soha-connect://auth/return"
	callbackLaunchScript = `setTimeout(function(){window.location.href="soha-connect://auth/return";},150);`
	callbackSkyScript    = `(function(){var c=document.getElementById("soha-ambient-sky");if(!c)return;var x=c.getContext("2d");if(!x)return;function p(h,f){var s=(h||"").trim().replace("#","");if(s.length===3){s=s[0]+s[0]+s[1]+s[1]+s[2]+s[2];}if(/^[0-9a-fA-F]{6}$/.test(s)){var v=parseInt(s,16);return[(v>>16)&255,(v>>8)&255,v&255];}return f;}var st=getComputedStyle(document.documentElement);var stops=[p(st.getPropertyValue("--soha-sky-c1"),[22,119,255]),p(st.getPropertyValue("--soha-sky-c2"),[64,150,255]),p(st.getPropertyValue("--soha-sky-c3"),[56,189,248])];var px=null,ts=0,rm=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;function sz(){var tw=window.innerWidth||1280,th=window.innerHeight||720,sc=200/Math.max(1,tw,th),nw=Math.max(1,Math.round(tw*sc)),nh=Math.max(1,Math.round(th*sc));if(c.width!==nw||c.height!==nh||!px){c.width=nw;c.height=nh;px=x.createImageData(nw,nh);}}function dr(ph){if(!px)return;var w=px.width,h=px.height,d=px.data,un=5.6/Math.max(h,w*0.57),t=ph*0.48,c1=stops[0],c2=stops[1],c3=stops[2];for(var j=0,k=0;j<h;j+=1){var y=(j-h*0.38)*un+t*0.18;for(var i=0;i<w;i+=1,k+=4){var xx=(i-w*0.5)*un-t*0.36,u=xx+0.087*y,v=y-0.087*xx;for(var n=1;n<=5;n+=1){var f=1+0.48*n;u+=(0.53/n)*Math.sin(f*v+t+2*n);v+=(0.51/n)*Math.cos(f*u-0.78*t+n);}var wv=Math.sin(1.45*u+0.55*t)*Math.cos(1.38*v-0.42*t),al=Math.max(0,Math.min(1,0.24+1.05*wv+0.14*Math.sin(2.2*t+xx*1.3))),mx=0.5+0.5*Math.sin(u*0.9-v*0.7+t*0.65),r,g,b;if(mx<0.5){var s=mx*2;r=c1[0]+(c2[0]-c1[0])*s;g=c1[1]+(c2[1]-c1[1])*s;b=c1[2]+(c2[2]-c1[2])*s;}else{var s2=(mx-0.5)*2;r=c2[0]+(c3[0]-c2[0])*s2;g=c2[1]+(c3[1]-c2[1])*s2;b=c2[2]+(c3[2]-c2[2])*s2;}d[k]=r;d[k+1]=g;d[k+2]=b;d[k+3]=255*Math.pow(al,1.3);}}x.putImageData(px,0,0);}sz();dr(0);if(rm)return;var raf=0,ld=0;function tk(now){if(document.hidden){raf=0;ld=0;return;}if(ld===0){ld=now;}else if(now-ld>=28){ts+=Math.min(now-ld,100)/1000;ld=now;dr(ts);}raf=window.requestAnimationFrame(tk);}raf=window.requestAnimationFrame(tk);window.addEventListener("resize",function(){sz();dr(ts);},{passive:true});document.addEventListener("visibilitychange",function(){if(document.hidden){if(raf){window.cancelAnimationFrame(raf);raf=0;}ld=0;}else if(!raf){raf=window.requestAnimationFrame(tk);}});})();`

	sohaMarkSVGPaths = `<path d="M52.00 114.55 L200.00 29.10 L348.00 114.55 L264.00 163.05 L264.00 200.00 L230.00 180.37 L230.00 143.42 L280.00 114.55 L200.00 68.36 L120.00 114.55 L170.00 143.42 L170.00 256.58 L120.00 285.45 L200.00 331.64 L280.00 285.45 L230.00 256.58 L264.00 236.95 L314.00 265.82 L314.00 171.13 L348.00 151.50 L348.00 285.45 L200.00 370.90 L52.00 285.45 L136.00 236.95 L136.00 163.05 L86.00 134.18 L86.00 228.87 L52.00 248.50 Z"/><path d="M200.00 180.00 L217.32 190.00 L217.32 210.00 L200.00 220.00 L182.68 210.00 L182.68 190.00 Z"/>`

	sohaFaviconDataURI = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 400'%3E%3Cg fill='%231677ff'%3E%3Cpath d='M52 114.55L200 29.1L348 114.55L264 163.05V200L230 180.37V143.42L280 114.55L200 68.36L120 114.55L170 143.42V256.58L120 285.45L200 331.64L280 285.45L230 256.58L264 236.95L314 265.82V171.13L348 151.5V285.45L200 370.9L52 285.45L136 236.95V163.05L86 134.18V228.87L52 248.5Z'/%3E%3Cpath d='M200 180L217.32 190V210L200 220L182.68 210V190Z'/%3E%3C/g%3E%3C/svg%3E"
)

var (
	callbackLaunchScriptHash string
	callbackSkyScriptHash    string
)

func init() {
	launchSum := sha256.Sum256([]byte(callbackLaunchScript))
	callbackLaunchScriptHash = base64.StdEncoding.EncodeToString(launchSum[:])
	skySum := sha256.Sum256([]byte(callbackSkyScript))
	callbackSkyScriptHash = base64.StdEncoding.EncodeToString(skySum[:])
}

type callbackPageVariant string

const (
	callbackVariantSuccess   callbackPageVariant = "success"
	callbackVariantCancelled callbackPageVariant = "cancelled"
	callbackVariantAlready   callbackPageVariant = "already"
	callbackVariantInvalid   callbackPageVariant = "invalid"
)

type callbackPagePrefs struct {
	theme        string
	lang         string
	bg           string
	paper        string
	primary      string
	primaryHover string
	border       string
	ink          string
	text         string
	muted        string
	sky          [3]string
	hasSky       bool
	radius       int
}

func isSixHex(s string) bool {
	if len(s) != 6 {
		return false
	}
	for i := 0; i < 6; i++ {
		c := s[i]
		switch {
		case c >= '0' && c <= '9', c >= 'a' && c <= 'f', c >= 'A' && c <= 'F':
		default:
			return false
		}
	}
	return true
}

func parseCallbackPagePrefs(r *http.Request) callbackPagePrefs {
	prefs := callbackPagePrefs{lang: "zh-CN"}
	if r == nil {
		return prefs
	}
	q := r.URL.Query()
	switch strings.ToLower(strings.TrimSpace(q.Get("theme"))) {
	case "light":
		prefs.theme = "light"
	case "dark":
		prefs.theme = "dark"
	}
	langParam := strings.ToLower(strings.TrimSpace(q.Get("lang")))
	switch {
	case strings.HasPrefix(langParam, "en"):
		prefs.lang = "en-US"
	case strings.HasPrefix(langParam, "zh"):
		prefs.lang = "zh-CN"
	default:
		accept := strings.ToLower(strings.TrimSpace(r.Header.Get("Accept-Language")))
		if first, _, _ := strings.Cut(accept, ","); strings.HasPrefix(strings.TrimSpace(first), "en") {
			prefs.lang = "en-US"
		}
	}
	pickHex := func(key string) string {
		if v := strings.ToLower(strings.TrimSpace(q.Get(key))); isSixHex(v) {
			return v
		}
		return ""
	}
	prefs.bg = pickHex("bg")
	prefs.paper = pickHex("paper")
	prefs.primary = pickHex("primary")
	prefs.primaryHover = pickHex("ph")
	prefs.border = pickHex("border")
	prefs.ink = pickHex("ink")
	prefs.text = pickHex("text")
	prefs.muted = pickHex("muted")
	if rawSky := strings.TrimSpace(q.Get("sky")); rawSky != "" {
		parts := strings.Split(rawSky, ",")
		if len(parts) == 3 {
			c1, c2, c3 := strings.ToLower(strings.TrimSpace(parts[0])), strings.ToLower(strings.TrimSpace(parts[1])), strings.ToLower(strings.TrimSpace(parts[2]))
			if isSixHex(c1) && isSixHex(c2) && isSixHex(c3) {
				prefs.sky = [3]string{c1, c2, c3}
				prefs.hasSky = true
			}
		}
	}
	if rawRadius := strings.TrimSpace(q.Get("radius")); rawRadius != "" {
		if n, err := strconv.Atoi(rawRadius); err == nil && n >= 4 && n <= 20 {
			prefs.radius = n
		}
	}
	return prefs
}

type callbackPageCopy struct {
	title     string
	subtitle  string
	ctaLabel  string
	tip       string
	footer    string
	copyright string
	badgeSVG  string
	badgeBg   string
	autoOpen  bool
}

func resolveCallbackPageCopy(variant callbackPageVariant, lang string) callbackPageCopy {
	const checkSVG = `<svg viewBox="0 0 16 16" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>`
	const warnSVG = `<svg viewBox="0 0 16 16" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4.2v4.3M8 11.4h.01"/></svg>`

	if lang == "en-US" {
		const footer = "Soha Connect · Sign-In Authorization"
		const copyright = "© 2026 Soha. Designed and built by project contributors."
		switch variant {
		case callbackVariantSuccess:
			return callbackPageCopy{
				title:     "Sign-In Complete",
				subtitle:  "Soha Connect authentication succeeded. Returning to the app—if your browser does not prompt automatically, click the button below.",
				ctaLabel:  "Open Soha Connect",
				tip:       "You can check \"Always allow\" in the browser prompt, then close this tab.",
				footer:    footer,
				copyright: copyright,
				badgeSVG:  checkSVG,
				badgeBg:   "#16805a",
				autoOpen:  true,
			}
		case callbackVariantCancelled:
			return callbackPageCopy{
				title:     "Sign-In Cancelled",
				subtitle:  "You cancelled this sign-in request. Return to Soha Connect to start again.",
				ctaLabel:  "Return to Soha Connect",
				tip:       "You can close this tab after returning to the app.",
				footer:    footer,
				copyright: copyright,
				badgeSVG:  warnSVG,
				badgeBg:   "#ad6400",
				autoOpen:  false,
			}
		case callbackVariantAlready:
			return callbackPageCopy{
				title:     "Authorization Link Used",
				subtitle:  "This sign-in callback has already been processed. Please return to Soha Connect.",
				ctaLabel:  "Open Soha Connect",
				tip:       "No need to refresh this page—you can close this tab now.",
				footer:    footer,
				copyright: copyright,
				badgeSVG:  warnSVG,
				badgeBg:   "#ad6400",
				autoOpen:  false,
			}
		default:
			return callbackPageCopy{
				title:     "Invalid Sign-In Callback",
				subtitle:  "The callback parameters are invalid or expired. Return to Soha Connect and try signing in again.",
				ctaLabel:  "Return to Soha Connect",
				tip:       "If this keeps happening, make sure Soha Connect is still running.",
				footer:    footer,
				copyright: copyright,
				badgeSVG:  warnSVG,
				badgeBg:   "#cf304a",
				autoOpen:  false,
			}
		}
	}

	const footer = "Soha Connect · 登录授权"
	const copyright = "© 2026 Soha 版权所有，由项目贡献者设计与开发。"
	switch variant {
	case callbackVariantSuccess:
		return callbackPageCopy{
			title:     "登录成功",
			subtitle:  "已完成 Soha Connect 安全认证，正在返回应用。若浏览器未自动弹出提示，请点击下方按钮。",
			ctaLabel:  "打开 Soha Connect",
			tip:       "浏览器弹窗中可勾选「始终允许」，之后可关闭此标签页。",
			footer:    footer,
			copyright: copyright,
			badgeSVG:  checkSVG,
			badgeBg:   "#16805a",
			autoOpen:  true,
		}
	case callbackVariantCancelled:
		return callbackPageCopy{
			title:     "已取消登录",
			subtitle:  "你已取消本次登录授权，可返回 Soha Connect 重新发起登录。",
			ctaLabel:  "返回 Soha Connect",
			tip:       "完成返回后可关闭此标签页。",
			footer:    footer,
			copyright: copyright,
			badgeSVG:  warnSVG,
			badgeBg:   "#ad6400",
			autoOpen:  false,
		}
	case callbackVariantAlready:
		return callbackPageCopy{
			title:     "授权链接已使用",
			subtitle:  "此次登录回调已完成处理，请直接返回 Soha Connect。",
			ctaLabel:  "打开 Soha Connect",
			tip:       "无需重复刷新此页面，可直接关闭此标签页。",
			footer:    footer,
			copyright: copyright,
			badgeSVG:  warnSVG,
			badgeBg:   "#ad6400",
			autoOpen:  false,
		}
	default:
		return callbackPageCopy{
			title:     "无效的登录回调",
			subtitle:  "回调参数无效或已过期，请返回 Soha Connect 重新发起登录。",
			ctaLabel:  "返回 Soha Connect",
			tip:       "如持续出现，请检查客户端是否保持打开状态。",
			footer:    footer,
			copyright: copyright,
			badgeSVG:  warnSVG,
			badgeBg:   "#cf304a",
			autoOpen:  false,
		}
	}
}

func renderCallbackPage(variant callbackPageVariant, prefs callbackPagePrefs) string {
	copy := resolveCallbackPageCopy(variant, prefs.lang)
	launchBlock := ""
	if copy.autoOpen {
		launchBlock = "\n<script>" + callbackLaunchScript + "</script>"
	}
	dataThemeAttr := ""
	if prefs.theme == "light" || prefs.theme == "dark" {
		dataThemeAttr = ` data-theme="` + prefs.theme + `"`
	}
	var overrideVars strings.Builder
	if prefs.bg != "" {
		overrideVars.WriteString("--soha-bg-wash:#" + prefs.bg + ";")
	}
	if prefs.paper != "" {
		overrideVars.WriteString("--soha-paper:#" + prefs.paper + ";")
	}
	if prefs.primary != "" {
		overrideVars.WriteString("--soha-primary:#" + prefs.primary + ";")
	}
	if prefs.primaryHover != "" {
		overrideVars.WriteString("--soha-primary-hover:#" + prefs.primaryHover + ";")
	}
	if prefs.border != "" {
		overrideVars.WriteString("--soha-border:#" + prefs.border + ";")
	}
	if prefs.ink != "" {
		overrideVars.WriteString("--soha-ink:#" + prefs.ink + ";")
	}
	if prefs.text != "" {
		overrideVars.WriteString("--soha-text:#" + prefs.text + ";")
	}
	if prefs.muted != "" {
		overrideVars.WriteString("--soha-muted:#" + prefs.muted + ";")
	}
	if prefs.hasSky {
		overrideVars.WriteString("--soha-sky-c1:#" + prefs.sky[0] + ";--soha-sky-c2:#" + prefs.sky[1] + ";--soha-sky-c3:#" + prefs.sky[2] + ";")
	}
	if prefs.radius >= 4 && prefs.radius <= 20 {
		cardRadius := int(math.Round(float64(prefs.radius) * 1.15))
		btnRadius := int(math.Round(float64(prefs.radius) * 0.8))
		if prefs.radius >= 18 {
			btnRadius = 999
		}
		_, _ = fmt.Fprintf(&overrideVars, "--soha-card-radius:%dpx;--soha-btn-radius:%dpx;", cardRadius, btnRadius)
	}
	overrideCSS := ""
	if overrideVars.Len() > 0 {
		overrideCSS = "\n:root:root { " + overrideVars.String() + " }"
	}
	return fmt.Sprintf(`<!doctype html>
<html lang="%s"%s>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>%s · Soha</title>
<link rel="icon" href="%s">
<style>
:root {
  color-scheme: light;
  --soha-bg-wash: #f4f4f4;
  --soha-paper: #ffffff;
  --soha-border: #e5e5e5;
  --soha-hairline: rgba(29, 29, 31, 0.065);
  --soha-ink: #000000;
  --soha-text: #444444;
  --soha-muted: #666666;
  --soha-subtle: #76767d;
  --soha-primary: #1677ff;
  --soha-primary-hover: #4096ff;
  --soha-badge-bg: rgba(22, 119, 255, 0.08);
  --soha-badge-border: rgba(22, 119, 255, 0.18);
  --soha-sky-c1: #1677ff;
  --soha-sky-c2: #4096ff;
  --soha-sky-c3: #38bdf8;
  --soha-login-sky-opacity: 0.56;
  --soha-shadow-float: 0 12px 42px rgba(15, 23, 42, 0.14), 0 1px 4px rgba(15, 23, 42, 0.06);
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --soha-bg-wash: #000000;
  --soha-paper: #0a0a0a;
  --soha-border: #2e2e2e;
  --soha-hairline: rgba(148, 163, 184, 0.10);
  --soha-ink: #ededed;
  --soha-text: #c2cad5;
  --soha-muted: #a0a9b6;
  --soha-subtle: #7c8594;
  --soha-primary: #1668dc;
  --soha-primary-hover: #3c89e8;
  --soha-badge-bg: rgba(22, 119, 255, 0.16);
  --soha-badge-border: rgba(64, 150, 255, 0.28);
  --soha-sky-c1: #1677ff;
  --soha-sky-c2: #4096ff;
  --soha-sky-c3: #38bdf8;
  --soha-login-sky-opacity: 0.48;
  --soha-shadow-float: 0 16px 48px rgba(0, 0, 0, 0.58);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --soha-bg-wash: #000000;
    --soha-paper: #0a0a0a;
    --soha-border: #2e2e2e;
    --soha-hairline: rgba(148, 163, 184, 0.10);
    --soha-ink: #ededed;
    --soha-text: #c2cad5;
    --soha-muted: #a0a9b6;
    --soha-subtle: #7c8594;
    --soha-primary: #1668dc;
    --soha-primary-hover: #3c89e8;
    --soha-badge-bg: rgba(22, 119, 255, 0.16);
    --soha-badge-border: rgba(64, 150, 255, 0.28);
    --soha-sky-c1: #1677ff;
    --soha-sky-c2: #4096ff;
    --soha-sky-c3: #38bdf8;
    --soha-login-sky-opacity: 0.48;
    --soha-shadow-float: 0 16px 48px rgba(0, 0, 0, 0.58);
  }
}%s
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
  overflow: clip;
  isolation: isolate;
  background: var(--soha-bg-wash);
  color: var(--soha-text);
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}
.soha-ambient-sky {
  position: fixed;
  inset: 0;
  width: 100%%;
  height: 100%%;
  pointer-events: none;
  z-index: 0;
  display: block;
  transform: scale(1.08);
  opacity: var(--soha-login-sky-opacity, 0.56);
  filter: blur(22px) saturate(1.25);
  -webkit-mask-image: radial-gradient(ellipse 92%% 84%% at 50%% 34%%, #000 0%%, rgba(0, 0, 0, 0.82) 56%%, rgba(0, 0, 0, 0.22) 100%%);
  mask-image: radial-gradient(ellipse 92%% 84%% at 50%% 34%%, #000 0%%, rgba(0, 0, 0, 0.82) 56%%, rgba(0, 0, 0, 0.22) 100%%);
}
main {
  position: relative;
  z-index: 1;
  grid-row: 2;
  width: min(100%%, 448px);
}
.card {
  display: grid;
  gap: 18px;
  padding: 32px;
  border-radius: var(--soha-card-radius, 14px);
  border: 1px solid var(--soha-border);
  background: var(--soha-paper);
  box-shadow: var(--soha-shadow-float);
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
  background: color-mix(in srgb, var(--soha-primary) 10%%, var(--soha-paper));
  border: 1px solid color-mix(in srgb, var(--soha-primary) 22%%, var(--soha-border));
  box-shadow: 0 2px 8px color-mix(in srgb, var(--soha-primary) 12%%, transparent);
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
  border: 2px solid var(--soha-paper);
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
  color: var(--soha-ink);
}
.subtitle {
  margin: 8px 0 0;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--soha-muted);
}
.cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%%;
  height: 44px;
  padding: 0 20px;
  border-radius: var(--soha-btn-radius, 8px);
  background: var(--soha-primary);
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.01em;
  text-decoration: none;
  transition: background-color 0.18s ease, transform 0.18s ease;
}
.cta:hover { background: var(--soha-primary-hover); transform: translateY(-1px); }
.cta:active { transform: translateY(0); }
.tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--soha-subtle);
}
.card-footer {
  margin: 0;
  padding-top: 12px;
  border-top: 1px solid var(--soha-hairline);
  font-size: 12px;
  color: var(--soha-subtle);
}
.copyright {
  position: relative;
  z-index: 1;
  grid-row: 3;
  align-self: end;
  width: 100%%;
  font-size: 12px;
  line-height: 1.5;
  color: var(--soha-text);
  text-align: center;
}
</style>
</head>
<body>
<canvas id="soha-ambient-sky" class="soha-ambient-sky is-login" aria-hidden="true"></canvas>
<main>
  <section class="card" aria-labelledby="callback-title">
    <div class="brand-row">
      <div class="brand-tile">
        <svg class="brand-mark" viewBox="0 0 400 400" aria-hidden="true"><g fill="var(--soha-primary, #1677ff)">%s</g></svg>
        <span class="status-badge" aria-hidden="true">%s</span>
      </div>
    </div>
    <header class="heading">
      <h1 id="callback-title">%s</h1>
      <p class="subtitle">%s</p>
    </header>
    <a class="cta" href="%s">%s</a>
    <p class="tip">%s</p>
    <footer class="card-footer">%s</footer>
  </section>
</main>
<div class="copyright">%s</div>
<script>%s</script>%s
</body>
</html>`,
		prefs.lang,
		dataThemeAttr,
		html.EscapeString(copy.title),
		sohaFaviconDataURI,
		overrideCSS,
		copy.badgeBg,
		sohaMarkSVGPaths,
		copy.badgeSVG,
		html.EscapeString(copy.title),
		html.EscapeString(copy.subtitle),
		desktopReturnURL,
		html.EscapeString(copy.ctaLabel),
		html.EscapeString(copy.tip),
		html.EscapeString(copy.footer),
		html.EscapeString(copy.copyright),
		callbackSkyScript,
		launchBlock,
	)
}

func writeCallbackPage(writer http.ResponseWriter, request *http.Request, status int, variant callbackPageVariant) {
	csp := "default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-" + callbackSkyScriptHash + "'; frame-ancestors 'none'"
	if variant == callbackVariantSuccess {
		csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-" + callbackSkyScriptHash + "' 'sha256-" + callbackLaunchScriptHash + "'; frame-ancestors 'none'"
	}
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("Content-Security-Policy", csp)
	writer.Header().Set("Referrer-Policy", "no-referrer")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.Header().Set("Content-Type", "text/html; charset=utf-8")
	writer.WriteHeader(status)
	_, _ = io.WriteString(writer, renderCallbackPage(variant, parseCallbackPagePrefs(request)))
}
