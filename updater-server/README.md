# AIO DataCenter 更新后台（VPS Python 服务）

基于 **FastAPI + SQLite (WAL) + Nginx `X-Accel-Redirect`** 搭建的轻量级在线更新服务，专为 AIO DataCenter 的「全员直连 VPS + 主从版本强一致 + 强制升级 + 主机退出自动升级」流程设计。

## 功能特性

- **双角色精准分发**：
  - 主机调用 `GET /api/v1/releases/latest` 检查最新可用版本；
  - 远程客户端调用 `GET /api/v1/releases/{hostVersion}` 拉取与主机一致的精确版本，避免客户端抢跑导致被主机拦截。
- **强制升级策略**：支持按版本勾选「强制升级」或配置「最低兼容版本（`minSupportedVersion`）」，且会自动判断中间是否跨越了强制版本（不会因为后续发布小补丁而绕过强制升级）。
- **三重防篡改校验**：
  1. **Ed25519 离线数字签名**（私钥只留在开发者打包机，VPS 仅存公钥，防 VPS 被攻破后下发恶意包）；
  2. **SHA-512** 字节级完整性校验；
  3. **Windows PE 版本资源解析**（自动读取 `.exe` 内部的 `ProductName` 与 `ProductVersion`，不信任文件名）。
- **断点续传与零拷贝下载**：
  - VPS 生产环境通过 Nginx `X-Accel-Redirect` 零拷贝传输大文件并原生支持 HTTP `Range` 断点续传；
  - 本地调试模式直接由 FastAPI 流式支持 `206 Partial Content` 断点续传。
- **内置轻量 Web 管理后台 (`/admin`)**：支持拖拽上传（带进度条）、在线开关强制升级、修改更新说明、一键撤回（回滚到上一版本）、查看近 7 天终端版本分布与下载日志。

---

## 1. 在开发机生成密钥（只需做一次）

```bash
cd updater-server
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# Linux / macOS:      source .venv/bin/activate
pip install -r requirements.txt

python scripts/gen_keys.py
```

脚本会生成：
- `updater-server/keys/ed25519_private.pem`：**离线签名私钥，只留在开发机，绝不上传 VPS 或提交 Git**。
- 终端打印的 `UPDATE_CLIENT_KEY`、`ADMIN_TOKEN`、`ED25519_PUBLIC_KEY`：复制到 VPS 的 `.env` 中。

---

## 2. VPS 部署步骤（Ubuntu / Debian 示例）

### 2.1 上传代码与创建目录

```bash
# 代码放到 /opt/aio-updater，数据与安装包放到 /srv/aio-updater
sudo mkdir -p /opt/aio-updater /srv/aio-updater/data /srv/aio-updater/storage/releases
# 把本地 updater-server 目录内的文件上传到 /opt/aio-updater（不要上传 keys/ 目录！）

cd /opt/aio-updater
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
```

### 2.2 配置 `.env`

```bash
cp .env.example .env
nano .env
```

填入上一步生成的 `UPDATE_CLIENT_KEY`、`ADMIN_TOKEN`、`ED25519_PUBLIC_KEY`，确认 `USE_X_ACCEL_REDIRECT=true`。

设置目录权限（对应 `systemd` 里使用的 `www-data` 用户，如你的 Nginx 使用 `nginx` 用户请同步修改 `aio-updater.service`）：

```bash
sudo chown -R www-data:www-data /opt/aio-updater /srv/aio-updater
sudo chmod 600 /opt/aio-updater/.env
```

### 2.3 配置 `systemd` 开机自启

```bash
sudo cp /opt/aio-updater/deploy/aio-updater.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now aio-updater
sudo systemctl status aio-updater
```

验证本机监听：

```bash
curl http://127.0.0.1:8787/api/v1/health
# 预期返回：{"ok":true,"data":{"status":"ok","service":"aio-updater"}}
```

### 2.4 配置 Nginx 反向代理（复用已有域名和 HTTPS 证书）

参考 `deploy/nginx.conf`：
- 将 `server_name` 改为你的域名；
- 将 `ssl_certificate` / `ssl_certificate_key` 改为你现有的 HTTPS 证书路径；
- 如 Nginx 站点已有独立 `server {}`，可直接把 `location /internal-releases/`、`location = /api/admin/releases`、`location /` 整合进去。

```bash
sudo cp /opt/aio-updater/deploy/nginx.conf /etc/nginx/conf.d/aio-updater.conf
sudo nano /etc/nginx/conf.d/aio-updater.conf
sudo nginx -t && sudo systemctl reload nginx
```

打开浏览器访问 `https://你的域名/admin`，使用 `ADMIN_TOKEN` 登录即可看到管理后台。

---

## 3. 日常发版方式（二选一）

### 方式一：开发机一键签名并上传（推荐）

打包完安装包后（`npm run build`），执行：

```bash
python updater-server/scripts/publish_release.py \
  --file "release/0.4.39/AIO DataCenter-Windows-0.4.39-Setup.exe" \
  --server https://update.yourdomain.com \
  --token "你的ADMIN_TOKEN" \
  --notes-file release/update.txt
```

可选常用参数：
- `--force-update`：标记为强制升级
- `--min-version 0.4.38`：低于此版本的终端自动强制升级
- `--channel beta`：发到测试通道
- `--draft`：先传草稿，进 `/admin` 后台核对后再点发布

### 方式二：在浏览器 `/admin` 后台拖拽上传

1. 先在开发机生成安装包签名：
   ```bash
   python updater-server/scripts/sign_release.py "release/0.4.39/AIO DataCenter-Windows-0.4.39-Setup.exe"
   ```
2. 打开 `https://你的域名/admin` → 点击「上传新版本」→ 拖入 `.exe` 并粘贴签名即可。

---

## 4. 客户端对接接口速查（供 Electron 端使用）

所有 `/api/v1/*` 接口（除 `/api/v1/health`）均需在请求头携带：`X-Update-Key: <UPDATE_CLIENT_KEY>`。

| 接口 | 说明 |
|---|---|
| `GET /api/v1/health` | 存活探测（无需密钥） |
| `GET /api/v1/releases/latest?channel=stable&current=0.4.38&role=host&clientId=...` | 主机检查最新版本，返回 `hasUpdate`、`forceUpdate`、`installOnExit` 与 `latest` 元数据 |
| `GET /api/v1/releases/{version}?current=0.4.38&role=remote&clientId=...` | 远程客户端按主机精确版本号查询元数据（已撤回返回 `410 RELEASE_YANKED`） |
| `GET / HEAD /api/v1/releases/{version}/download` | 下载安装包（支持 `Range: bytes=offset-` 断点续传，返回 `X-Update-Version`、`X-Update-Sha512`、`X-Update-Signature`） |

**Ed25519 验签原文（UTF-8）**：
```text
AIO-UPDATE-V1\n{version}\n{size}\n{sha512}
```

## 5. 更换服务器步骤
情况 A：换新 VPS，但继续沿用同一个域名（最省事，老客户端零改动）

  直接把 updater-server/ 重新部署到新 VPS 即可，注意带上 3 样东西：

  1. 新 VPS 的 .env 沿用相同的 UPDATE_CLIENT_KEY 和 ED25519_PUBLIC_KEY（否则老客户端不认新公钥或密钥不匹配）。
  2. 把旧 VPS 的 /srv/aio-updater/（数据库与最新一两个正式版安装包）拷到新
  VPS（可选，但建议带走最新一版供远程客户端同步）。
  3. 配置好新 VPS 的 HTTPS 与 /updater 反代后，把 evoxt.tilemaster.buzz 的 DNS A 记录切到新 VPS IP
  即可，所有老电脑完全无感。

  情况 B：换新 VPS，同时换了新域名（例如 https://new.example.com/updater）

  1. 在新域名部署好 updater-server（同样保持 UPDATE_CLIENT_KEY 和 ED25519_PUBLIC_KEY 不变）。
  2. 修改 electron/clientUpdater.ts:48 中的 DEFAULT_UPDATE_SERVER_URL
  为新域名，打一个过渡版本先发布到旧服务器，让所有门店升上去后再下线旧服务器。
  3. 同时改一下本地 updater-server/keys/publish.env 里的 UPDATER_SERVER_URL。

  │ 额外留的应急后门：我顺手在 electron/main.ts:224-240 加了读取 client-config.json 中可选字段 "updateServerUrl"
  │ 的支持。万一将来旧域名突然失效没来得及发过渡包，直接在门店电脑的 client-config.json 里加一行 "updateServerUrl":
  │ "https://新域名/updater" 重启即可切到新服务器救急。

  │ Important
  │ 唯一不能丢的文件：本机的 updater-server/keys/ed25519_private.pem（建议加密备份到 U
  │ 盘或网盘）。只要私钥还在，以后不管换多少次 VPS，都可以继续给现有客户端正常签名发版。