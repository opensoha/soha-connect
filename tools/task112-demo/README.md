# Soha Connect Task112 演示

本机模拟后台绑定 `127.0.0.1:18112`。桌面包由 Task122 App 候选 `09f2fddb` 分出的专用工作树构建，使用 `task112-demo` 命名配置和独立 macOS bundle ID。后台不占用现有 Soha 端口或数据库，演示状态保存在进程内。

登录账号 `demo`，密码 `task112-demo-only`，服务地址由启动器设为 `http://127.0.0.1:18112`。

| 页面 | 可以体验 |
| --- | --- |
| 应用门户 | SQL 平台、盘古系统、商城管理后台。可收藏，点击卡片进入对应的本机登录演示 |
| 软件库 | 24 项软件，包含 5 项已是目录最新版和 4 项可更新的软件。安装与更新约 2.5 秒后完成，列表随之更新 |
| 网络连接 | 切换 Wi-Fi／有线，查看本机链路信息 |
| VPN | 自动或手动选择模拟接入点，查看延迟与连接状态 |
| 安全 | 查看设备信息，预览病毒扫描与安全体检，不读取设备文件或系统配置 |
| 代理 | 模拟启停、同步订阅、切换节点、测速、保存个人规则和查看流量，系统代理和 TUN 保持禁用 |

门户跳转为一次性本机演示回执。网络和代理调用通过带专用构建标签的 App 转到本机模拟后台，系统网卡、代理、TUN 和原生网络服务维持原状态。
软件库同样使用本机模拟后台。版本与包大小为演示数据，安装和更新只修改内存中的状态。

桌面构建需要与候选版本匹配的前端依赖和干净的 Task122 Contracts checkout（`8f2c35e8`）。在本目录设置 `TASK112_CONTRACTS_DIR` 指向该 checkout，再运行 `opensoha-verify run -- bash build.sh`。运行 `python3 launch.py` 启动后台及桌面包，运行 `python3 launch.py --stop` 停止。

在 App 仓库根目录构建浏览器预览，然后启动独立的 `127.0.0.1:18113` 服务。

```sh
cd frontend
opensoha-verify run -- npm run build -- --outDir ../tools/task112-demo/runtime/browser-dist
cd ../tools/task112-demo
python3 -B browser.py
```

进程状态、日志和产物位于 `runtime/`。后台重启后演示连接、流量、收藏、软件安装状态和登录令牌重置，命名 App 配置保留。
