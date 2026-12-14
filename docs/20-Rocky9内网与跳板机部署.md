# Rocky 9 内网应用 + 外层 Nginx 部署

本方案对应 `https://www.jizhiai.net.cn`：外层跳板机提供 HTTPS，内部 Rocky 9 运行 Next.js standalone。应用需要 Node 和现有 Supabase 服务，不能导出纯静态 HTML 代替。

| 项目 | 配置 |
|---|---|
| 本次发布来源 | GitHub `origin/main`，`https://github.com/cuizhenjie/jzopc.git` |
| 备用来源 | GitLab `gitlab`，`https://gitlab.jimei.cn/jmtxl/jizhi-website.git`，使用前核对目标提交 |
| 应用机 | Rocky Linux 9，`192.168.10.179`，x86_64 |
| 应用监听 | IPv4 `0.0.0.0:4000`，不占用已有的 3000 端口 |
| 跳板机内网地址 | `192.168.10.230`；防火墙以应用机实际看到的代理来源为准 |
| 应用目录 | `/data/app-home/jizhi`，版本目录 `releases/`，当前链接 `current` |
| 发布 / 回滚 | `jimei`，手工与 Jenkins 共用同一流程 |
| 运行用户 / 服务 | `jizhi` / `jizhi.service` |
| 运行时配置 | `/etc/jizhi.env`，`root:jizhi`、`0600` |
| 独立 Node | `/data/app-home/toolchain/node22/bin/node`，Node 22.18+ |
| 防火墙 | `public` zone、`ens160`；只新增本站 4000/tcp 规则 |

现有系统 Node 20 和其他 Docker 服务继续使用原来的环境。本站通过独立 Node 路径启动。以下命令区分应用机和跳板机；不能把 Nginx 配置安装到应用机代替跳板机配置。应用机第 1 节由管理员安装系统依赖、`jimei` 准备独立 Node，第 2、3 节由管理员以 root 一次性设置。日常更新与回滚登录 `jimei`，使用第 4、7 节。Jenkins 的密钥和构建配置见 [部署与 CI 指南](16-部署与CI指南.md#5-jenkins-ci-配置)。

## 1. 应用机：准备工具与独立 Node

管理员以 root 安装系统依赖，确认专用账号已就绪。

```bash
dnf install -y git curl tar xz gzip python3 util-linux acl polkit
id jimei
```

`/data/app-home` 由 `jimei` 控制。以下步骤另以 **`jimei` 登录**执行，包括下载、校验、解压和版本检查。管理员不要在该目录解压工具链，也不要以 root 执行其中的 Node。已有工具链只检查版本，安装失败或版本不符时停止，保留原目录。新安装使用 Node 官方 Linux x64 包，不能直接使用 Mac 的 `node_modules`、`.next` 或 `deploy/`。

```bash
bash <<'NODE_SETUP'
set -euo pipefail
[[ "$(id -un)" == jimei && "$(id -u)" != 0 ]]
umask 022
node_dir=/data/app-home/toolchain/node22
if [[ ! -e "$node_dir" && ! -L "$node_dir" ]]; then
    node_stage="$(mktemp -d)"
    trap 'rm -rf -- "$node_stage"' EXIT
    cd "$node_stage"
    curl -fSLO https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt
    node_archive="$(awk '$2 ~ /^node-v22\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz$/ {print $2}' SHASUMS256.txt)"
    test -n "$node_archive"
    curl -fSLO "https://nodejs.org/dist/latest-v22.x/$node_archive"
    awk -v file="$node_archive" '$2 == file' SHASUMS256.txt > node.sha256
    sha256sum -c node.sha256
    mkdir -p /data/app-home/toolchain
    mkdir "$node_dir"
    tar --no-same-owner -xJf "$node_archive" --strip-components=1 -C "$node_dir"
fi
"$node_dir/bin/node" --version
"$node_dir/bin/node" -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major === 22 && minor >= 18 ? 0 : 1)'
NODE_SETUP
```

## 2. 应用机一次性初始化与授权

管理员先核实专用发布账号 `jimei` 已存在且不具备系统管理权限。只从管理员控制的可信目录运行已审查的初始化脚本，不能从发布账号可写的工作区执行。应用机已上线时先核对原有配置，保留历史版本与 `current`，避免与发布并发。

```bash
id jimei
firewall-cmd --get-active-zones
firewall-cmd --zone=public --list-all
# 确认实际代理来源、网卡与活动 zone 后，在可信源码目录执行。
PROXY_IP=192.168.10.230 FIREWALL_ZONE=public \
  NODE_BIN=/data/app-home/toolchain/node22/bin/node \
  bash infra/bootstrap-rocky.sh
```

初始化负责服务账号、目录、环境模板、systemd 单元、ACL、polkit 和指定 zone 的 4000/tcp 规则。它不会重启应用、升级共享 Node 或修改跳板机。管理员核对以下授权。

- 应用根目录 `/data/app-home/jizhi` 和 `releases` 必须为真实目录，仅对这两处添加 `u:jimei:rwx`。根目录内的普通锁文件 `.deploy.lock` 添加 `u:jimei:rw-`。不要递归修改已有发布目录的权限。
- `infra/polkit/40-jizhi-deploy.rules` 由管理员安装到 `/etc/polkit-1/rules.d/`，只向 `jimei` 授予对 `jizhi.service` 的 `restart`。发布与回滚均调用 `systemctl --no-ask-password restart jizhi.service`。若触发启动频率限制，检查原因并等限制窗口结束，不能扩大授权。
- 新版本由 `jimei` 解包，运行身份仍为 `jizhi`。发布脚本只对 `.next/cache` 和 `.next/server/route-cache` 两处缓存目录授予服务写入权限。发布账号能更换应用代码，应按生产代码发布权限管理其登录凭据和仓库写入权限。

```bash
app=/data/app-home/jizhi
getfacl -p "$app" "$app/releases" "$app/.deploy.lock"
systemctl show jizhi.service -p User -p Group -p ExecStart
stat -c '%U:%G %a %n' /etc/jizhi.env /etc/polkit-1/rules.d/40-jizhi-deploy.rules
```

防火墙规则优先级为 `-20` 接受代理 IPv4 来源、`-10` 丢弃其他 IPv4 来源；应用只绑定 IPv4。仍需核验既有 direct/policy/更高优先级规则及其他网卡没有额外开放路径。不要额外执行 `--add-port=4000/tcp`。未来更换代理 IP 时应人工核对并移除旧白名单，脚本不会删除已有规则。

如果 `/etc/jizhi.env` 已存在，脚本保留原内容；若其中 `HOSTNAME` 或 `PORT` 与本方案不符，会要求先手工调整。该文件的变量会覆盖 systemd 中的默认值。

## 3. 应用机：配置数据库及运行时密钥

```bash
vi /etc/jizhi.env
chown root:jizhi /etc/jizhi.env
chmod 0600 /etc/jizhi.env
```

由管理员按 `infra/jizhi.env.example` 填写。保持 `root:jizhi`、`0600`，不给 `jimei` 读取或写入该文件的权限。systemd 读取后向服务进程注入运行时配置。

- `HOSTNAME=0.0.0.0`、`PORT=4000`、`NEXT_PUBLIC_SITE_URL=https://www.jizhiai.net.cn`。
- 现有生产 Supabase 的 URL、anon key 和 `SUPABASE_SERVICE_ROLE_KEY`。后台、动态内容和留资依赖该数据库；仅安装 Node 不会自动创建或迁移数据库。
- `OPS_TOKEN` 为可选后台恢复口令；留空则使用已有管理员账号。
- 启用后台上传时填写全部 `S3_*`，S3 endpoint 需能从用户浏览器访问，CORS 需允许 `https://www.jizhiai.net.cn`。
- 需要通知时填写 `LEAD_NOTIFY_*` / `RESEND_API_KEY`。

配置格式是 `KEY=value`，不要加 `export`。不要 `source /etc/jizhi.env` 来构建，也不要把服务端密钥放到 `NEXT_PUBLIC_*` 变量中。数据库使用既有实例时先确认迁移版本和管理员账号，不能为部署而重新灌种子或覆盖线上数据。

## 4. 应用机：构建并发布

以下命令只以 `jimei` 运行。每次进入新的 Bash 会话先设置独立工具链。在该账号自己的源码目录工作，已有干净的主分支检出可直接更新。首次检出时使用已配置的凭据，勿将令牌写入 Git URL。

```bash
set -euo pipefail
test "$(id -un)" = jimei
export PATH="/data/app-home/toolchain/node22/bin:$HOME/.local/bin:$PATH"
node --version
# 首次在 jimei 家目录安装项目指定的 pnpm 并检出代码
umask 022
npm install --global --prefix "$HOME/.local" pnpm@12.11.2
mkdir -p "$HOME/src"
git clone --branch main https://github.com/cuizhenjie/jzopc.git "$HOME/src/jizhi-website"
```

本次从 GitHub 的 `origin/main` 发布。保留既有远端名称和地址，若现有检出的 `origin` 指向其他仓库，另用干净目录检出。备用 `gitlab` 可能未同步，使用前必须确认提交号与审核的目标一致。三个公开变量应与线上配置一致，Supabase 公开值由构建配置提供，勿从服务端密钥文件提取。

```bash
set -euo pipefail
test "$(id -un)" = jimei
export PATH="/data/app-home/toolchain/node22/bin:$HOME/.local/bin:$PATH"
cd "$HOME/src/jizhi-website"
changes="$(git status --porcelain=v1 --untracked-files=all)"
if [[ -n "$changes" ]]; then
    echo '工作区有改动或未跟踪文件，请使用干净检出发布' >&2
    exit 1
fi
git fetch origin main
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
git rev-parse HEAD
export NEXT_PUBLIC_SITE_URL=https://www.jizhiai.net.cn
export NEXT_PUBLIC_SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:?请设置生产 Supabase URL}"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:?请设置生产 anon key}"

umask 022
pnpm install --frozen-lockfile
RELEASE_ID="$(git rev-parse --short=12 HEAD)-$(date -u +%Y%m%dT%H%M%SZ)"
export RELEASE_ID
bash scripts/build-release.sh
pnpm typecheck
pnpm verify
pnpm test

# 同名 .sha256 必须和发布包在同一目录
bash scripts/deploy-release.sh \
  "$PWD/release/jizhi-$RELEASE_ID.tar.gz" "$RELEASE_ID" /data/app-home/jizhi

test "$(readlink -f /data/app-home/jizhi/current)" = "/data/app-home/jizhi/releases/$RELEASE_ID"
cat /data/app-home/jizhi/current/RELEASE-METADATA.json
systemctl is-active jizhi.service
curl -fsS http://127.0.0.1:4000/robots.txt
```

干净克隆时先构建，再运行独立类型检查和测试：`next-env.d.ts` 引用的 `.next/types/routes.d.ts` 需要由构建生成，构建本身也执行类型校验。全部检查通过后才发布。

检出、安装依赖和构建前建议设置 `umask 022`。发布脚本检查包内的其他用户权限位，目录必须可读且可遍历，普通文件必须可读，否则会拒绝发布。`umask` 只影响新建文件，已有文件权限异常时请修正构建来源并重新打包。

发布失败不要反复覆盖同名目录，使用新的唯一 `RELEASE_ID`。脚本会在服务启动或基础 HTTP 探活失败时尝试回滚；首次发布没有旧版本可恢复。

`NEXT_PUBLIC_*` 会在构建时内联，修改域名或数据库地址后必须重新构建，不能只改 `/etc/jizhi.env`。组装与打包会排除 `.env*`，运行时配置不会随发布包传输。

## 5. 跳板机：确认内网连接和证书

第 5、6 节涉及证书、配置和 reload 的操作由跳板机管理员维护，日常应用发布无需执行。在运行现有 Nginx 的跳板机检查连通性。

```bash
curl -fsS -H 'Host: www.jizhiai.net.cn' http://192.168.10.179:4000/robots.txt
curl -s -o /dev/null -w '%{http_code}\n' http://192.168.10.179:4000/api/leads
# GET /api/leads 应为 405；这是只接受 POST 的业务接口。
```

域名 DNS 的 A/AAAA 记录应指向外层 Nginx 的公网入口；仅在 IPv6 公网路径已配置时设置 AAAA。TLS 证书覆盖 `www.jizhiai.net.cn` 和 `jizhiai.net.cn`，证书和私钥只放跳板机。本次核验的证书有效期为 2026-11-10 至 2027-02-07；后续发布应重新检查到期时间。

本次使用跳板机已有证书，正式模板已对应以下路径：

- 证书链：`/usr/local/nginx/conf/ssl/www.jizhiai.net.cn.pem`
- 私钥：`/usr/local/nginx/conf/ssl/www.jizhiai.net.cn.key`

在跳板机核对证书域名、有效期以及公钥匹配；两条摘要应一致，不输出私钥内容：

```bash
sudo openssl x509 -in /usr/local/nginx/conf/ssl/www.jizhiai.net.cn.pem -noout -dates -subject
sudo openssl x509 -in /usr/local/nginx/conf/ssl/www.jizhiai.net.cn.pem -text -noout | sed -n '/X509v3 Subject Alternative Name/{n;p;}'
sudo openssl x509 -in /usr/local/nginx/conf/ssl/www.jizhiai.net.cn.pem -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum
sudo openssl pkey -in /usr/local/nginx/conf/ssl/www.jizhiai.net.cn.key -pubout -outform DER | sha256sum
```

核验通过后直接执行第 6 节，沿用现有证书续期流程。**本次不需要执行下面的 ACME 首次签发步骤，也不需要替换成 HTTP 临时站点。**

### 附加说明：仅供未来无证书的新环境

只有尚无可用证书并决定使用 Let's Encrypt 时，才先安装 HTTP 引导配置，不能提前加载引用不存在证书的 HTTPS 配置：

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name www.jizhiai.net.cn;
    location ^~ /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 503; }
}
```

该域名已有配置时先按第 6 节备份到 `conf.d` 外；仅在确需首次签发且无可用证书时，将 HTTP 引导内容写入现有 `/usr/local/nginx/conf/conf.d/www.jizhiai.net.cn.conf`。配置检查通过后 reload，再使用跳板机已有的 Certbot/ACME 工具签发。例如已安装 Certbot 的环境：

```bash
sudo mkdir -p /var/www/html
sudo /usr/local/nginx/sbin/nginx -t && sudo /usr/local/nginx/sbin/nginx -s reload
sudo certbot certonly --webroot -w /var/www/html -d www.jizhiai.net.cn
```

确保公网 80 可达。证书签发成功后，用正式 `infra/nginx/jizhi.conf` **替换该临时站点文件**，不要同时保留两个同名 `server_name`。DNS-01 或公司证书按原有证书管理流程办理。

## 6. 跳板机：安装正式 Nginx 配置

跳板机的 Nginx 二进制为 `/usr/local/nginx/sbin/nginx`，本域名已有配置 `/usr/local/nginx/conf/conf.d/www.jizhiai.net.cn.conf`。仓库 `infra/nginx/jizhi.conf` 已使用本机现有 `.pem` / `.key` 证书路径；完成第 5 节证书核验后，替换现有文件，不能另建重复域名配置。

```bash
# 在存放仓库正式 jizhi.conf 的目录执行；证书须已通过核验。
# 备份必须放 conf.d 外，避免备份文件也被 Nginx include。
nginx_site=/usr/local/nginx/conf/conf.d/www.jizhiai.net.cn.conf
nginx_backup="/usr/local/nginx/conf/backups/www.jizhiai.net.cn.$(date +%Y%m%dT%H%M%S).conf"
sudo install -d -m 0755 /usr/local/nginx/conf/backups
sudo cp -p "$nginx_site" "$nginx_backup"
sudo install -m 0644 jizhi.conf "$nginx_site"
if sudo /usr/local/nginx/sbin/nginx -t; then
    sudo /usr/local/nginx/sbin/nginx -s reload
else
    sudo cp -p "$nginx_backup" "$nginx_site"
    echo '配置检查失败，已恢复原配置；未 reload。' >&2
fi
```

正式模板匹配当前 Nginx 1.18.0 / OpenSSL 1.0.2k-fips：使用 `listen 443 ssl http2` 和 `ssl_protocols TLSv1.2`，升级支持 TLS 1.3 的 OpenSSL/Nginx 后再开启 TLS 1.3。HTTP 与 HTTPS 都保留 `www.jizhiai.net.cn`、`jizhiai.net.cn`，HTTP 统一跳转到 HTTPS 的 www 地址；保留原有 100m 请求体限制和一条一年期 `includeSubDomains` HSTS 响应头。

正式模板已设置 `192.168.10.179:4000`，所有页面、静态资源、API 和后台都转发给 Node；无需把静态文件复制到跳板机。入口覆盖转发头，保留真实客户端 IP，禁止缓存动态响应并关闭响应缓冲。若 Nginx 前面还有 CDN/LB，需要先配置仅信任该代理来源的 `real_ip`，否则限流会按 CDN 的 IP 聚合。

若跳板机启用 SELinux 且 Nginx 错误日志明确出现连接上游 `Permission denied`，在**跳板机**按现有安全策略允许 httpd 出站，例如 `sudo setsebool -P httpd_can_network_connect 1`。不要在应用机盲目关闭 SELinux。

## 7. 验收、更新与回滚

基础验收：

```bash
# 应用机
ss -lnt 'sport = :4000'
curl -fsS http://127.0.0.1:4000/ >/dev/null
# 跳板机
curl -fsS http://192.168.10.179:4000/robots.txt
# 任意公网客户端
curl -I http://www.jizhiai.net.cn/
curl -I https://www.jizhiai.net.cn/
curl -fsS https://www.jizhiai.net.cn/robots.txt
```

还必须通过浏览器验证首页/新闻等有真实内容、CSS/JS/图片可加载、分享图中文正常、canonical 和 sitemap 使用正式 HTTPS 域名；从正式域名测试后台登录、查询和一次经授权的留资/上传。后台 Cookie 使用 Secure，不能用内网 HTTP 登录成功与否代替 HTTPS 验收。另从非白名单内网客户端验证 4000 不可达。上述 HTTP 检查不会证明数据库写入、后台权限或上传功能已经通过。

更新时在干净的 `main` 工作区执行 `git pull --ff-only origin main`，核对目标提交后重做第 4 节的构建与发布。发布会保留历史版本，systemd restart 有短暂切换窗口；不承诺零停机。应用改动不自动迁移数据库。

手工回滚时，以 `jimei` 执行 `ls -1 /data/app-home/jizhi/releases`，核对目标的 `/data/app-home/jizhi/releases/<版本号>/RELEASE-METADATA.json`、代码与当前数据库的兼容性、缓存目录和服务访问权限。替换下方版本号后执行，脚本持有与发布相同的锁，原子切换到现有目录。数据库不随代码回滚。

```bash
bash <<'ROLLBACK'
set -euo pipefail
[[ "$(id -un)" == jimei && "$(id -u)" != 0 ]]
app=/data/app-home/jizhi
release_id='填写已有版本号'
[[ "$release_id" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]]
[[ -f "$app/.deploy.lock" && ! -L "$app/.deploy.lock" ]]
exec 9>>"$app/.deploy.lock"
flock -n 9 || { echo '已有发布或回滚正在运行' >&2; exit 1; }
target="$app/releases/$release_id"
[[ "$(realpath -e "$target")" == "$target" && -L "$app/current" ]]
test -f "$target/server.js"
test -f "$target/RELEASE-METADATA.json"
test -d "$target/.next/static"
test -d "$target/public"
echo "切换前版本 $(readlink -f "$app/current")"
link="$app/.rollback-$$"
ln -sT "$target" "$link"
trap 'rm -f -- "$link"' EXIT
mv -Tf "$link" "$app/current"
systemctl --no-ask-password restart jizhi.service
curl --retry 10 --retry-connrefused --retry-delay 2 --max-time 10 -fsS http://127.0.0.1:4000/ >/dev/null
curl -fsS --max-time 10 http://127.0.0.1:4000/robots.txt
test "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' http://127.0.0.1:4000/api/leads)" = 405
systemctl is-active jizhi.service
readlink -f "$app/current"
ROLLBACK
```

若手工回滚在切换后失败，链接可能已指向目标版本。核对 `current`、服务状态和切换前记录，必要时按同一流程恢复可用版本。随后从跳板机与公网复测，确认旧版本的业务数据和后台功能。

故障排查请有日志访问权限的运维人员核对 `journalctl -u jizhi.service`、跳板机 Nginx error log 和两段 `curl`：内网可达但公网 502 时检查上游地址、代理出站策略和证书配置；首页 200 但内容为空时检查 Supabase 连接和发布状态。

参考：[Next.js 自托管](https://nextjs.org/docs/app/guides/self-hosting)、[Nginx proxy 模块](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)、[Rocky firewalld 文档](https://docs.rockylinux.org/guides/security/firewalld-beginners/)。
