#!/usr/bin/env bash
# Rocky 9 应用机初始化；Nginx 和 TLS 在外层跳板机管理。
# 管理员仅在可信源码目录中执行一次。日常发布与回滚均由 jimei 执行。
# PROXY_IP=192.168.10.230 FIREWALL_ZONE=public \
#   NODE_BIN=/data/app-home/toolchain/node22/bin/node bash infra/bootstrap-rocky.sh
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

APP_DIR=/data/app-home/jizhi
APP_USER=jizhi
DEPLOY_USER=jimei
ENV_FILE=/etc/jizhi.env
POLKIT_RULE=40-jizhi-deploy.rules
NODE_BIN="${NODE_BIN:-/usr/bin/node}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { printf '错误：%s\n' "$*" >&2; exit 1; }
log() { printf '==> %s\n' "$*"; }

# 所有前置条件先检查，避免配置不完整时修改共享服务器。
[ "$(id -u)" -eq 0 ] || die '请由 root 执行一次性初始化'
[ -r /etc/os-release ] || die '无法识别操作系统'
. /etc/os-release
[ "$ID" = rocky ] && [[ "$VERSION_ID" == 9* ]] || die '仅支持 Rocky Linux 9'
for tool in runuser python3 getfacl setfacl; do
    command -v "$tool" >/dev/null || die "缺少命令：$tool"
done
[ -d /etc/polkit-1/rules.d ] || die '请先安装 polkit'
deploy_uid="$(id -u "$DEPLOY_USER" 2>/dev/null)" || die '请先准备发布账号 jimei'
[ "$deploy_uid" -gt 0 ] || die '发布账号 jimei 不得使用 root 身份'
if app_uid="$(id -u "$APP_USER" 2>/dev/null)"; then
    [ "$app_uid" -gt 0 ] && [ "$app_uid" != "$deploy_uid" ] || die '运行账号 jizhi 必须独立于 root 和 jimei'
fi
[[ "$NODE_BIN" =~ ^/[a-zA-Z0-9_./-]+$ ]] || die 'NODE_BIN 必须为不含空格的绝对路径'
# 独立 Node 的上级目录可由 jimei 改名，版本检查也必须先降权。
runuser -u "$DEPLOY_USER" -- env -i PATH=/usr/bin:/bin "$NODE_BIN" \
    -e 'const [major,minor]=process.versions.node.split(".").map(Number); process.exit((major===22 && minor>=18) || major===24 ? 0 : 1)' \
    || die '需要 Node 22.18+（22.x）或 Node 24.x；不会自动升级系统共享 Node'

PROXY_IP="${PROXY_IP:-}"
FIREWALL_ZONE="${FIREWALL_ZONE:-}"
[[ "$PROXY_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || die '必须显式指定跳板机实际来源 PROXY_IP（IPv4）'
IFS=. read -r -a octets <<< "$PROXY_IP"
for octet in "${octets[@]}"; do
    (( 10#$octet <= 255 )) || die 'PROXY_IP 不是有效 IPv4'
    [ "$octet" = "$((10#$octet))" ] || die 'PROXY_IP 不允许前导零'
done
(( octets[0] > 0 && octets[0] < 224 && octets[0] != 127 )) || die 'PROXY_IP 必须是有效的非回环单播地址'
[[ "$FIREWALL_ZONE" =~ ^[a-zA-Z0-9_-]+$ ]] || die '必须指定应用网卡所在 FIREWALL_ZONE'
command -v firewall-cmd >/dev/null || die '需要已配置并运行的 firewalld'
systemctl is-active --quiet firewalld || die 'firewalld 未运行；请先确认 SSH 等现有服务规则，再启动防火墙'
firewall-cmd --state >/dev/null || die 'firewalld 不可用'
active_zones="$(firewall-cmd --get-active-zones | awk '/^[^[:space:]]/{print $1}')"
grep -Fx -- "$FIREWALL_ZONE" <<< "$active_zones" >/dev/null || die "zone $FIREWALL_ZONE 未启用；请查看 firewall-cmd --get-active-zones"
[ -f "$REPO_ROOT/infra/jizhi.env.example" ] || die '缺少 infra/jizhi.env.example'
[ -f "$REPO_ROOT/infra/systemd/jizhi.service" ] || die '缺少 systemd 服务模板'
[ -f "$REPO_ROOT/infra/polkit/$POLKIT_RULE" ] || die '缺少 polkit 发布授权规则'
[ ! -L "$ENV_FILE" ] || die "$ENV_FILE 不得为符号链接"
if [ -e "$ENV_FILE" ]; then
    [ -f "$ENV_FILE" ] || die "$ENV_FILE 必须为普通文件"
    # 不 source 含密钥的文件；只读取网络配置，最后一个同名值生效。
    for setting in HOSTNAME PORT; do
        value="$(awk -F= -v key="$setting" '$1 == key {value=substr($0,length(key)+2)} END {print value}' "$ENV_FILE")"
        value="${value%\"}"; value="${value#\"}"
        value="${value%\'}"; value="${value#\'}"
        expected=0.0.0.0
        [ "$setting" != PORT ] || expected=4000
        [ -z "$value" ] || [ "$value" = "$expected" ] || die "$ENV_FILE 的 $setting 会覆盖 systemd；请先手工设为 $expected，再重试（保留其他密钥）"
    done
fi

log "Node：$NODE_BIN，应用目录：$APP_DIR"
# 逐层拒绝符号链接。只对已核验的 inode 设 ACL，避免可写父目录中的路径被替换。
python3 -I - "$APP_DIR" "$deploy_uid" <<'PY'
import os, re, stat, subprocess, sys

app, uid = sys.argv[1:]
os.umask(0o022)
directory = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY

def ensure_directory(parent, name):
    try:
        os.mkdir(name, 0o755, dir_fd=parent)
    except FileExistsError:
        pass
    fd = os.open(name, directory, dir_fd=parent)
    if os.fstat(fd).st_uid != 0:
        raise SystemExit(f'{name} 必须是 root 所有的目录')
    return fd

parent = os.open('/', directory)
for part in os.path.dirname(app).strip('/').split('/'):
    parent = os.open(part, directory, dir_fd=parent)
root = ensure_directory(parent, os.path.basename(app))
releases = ensure_directory(root, 'releases')
try:
    lock = os.open('.deploy.lock', os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=root)
except FileExistsError:
    lock = os.open('.deploy.lock', os.O_PATH | os.O_NOFOLLOW, dir_fd=root)
info = os.fstat(lock)
if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_nlink != 1
        or info.st_size != 0 or info.st_mode & 0o7111):
    raise SystemExit('.deploy.lock 必须是 root 所有、无硬链接且不可执行的普通空文件')

# setfacl 会重算 mask。先检查三处原始权限和默认 ACL，不能只看 #effective。
targets = ((lock, '.deploy.lock', 'rw-'), (releases, 'releases', 'rwx'), (root, app, 'rwx'))
for fd, name, _ in targets:
    acl = subprocess.check_output(['getfacl', '-cpn', f'/proc/self/fd/{fd}'],
                                  pass_fds=(fd,), text=True, env={'LC_ALL': 'C', 'PATH': os.environ['PATH']})
    if not acl.strip():
        raise SystemExit(f'{name} 未返回 ACL')
    for line in acl.strip().splitlines():
        entry = line.partition('#')[0].strip()
        match = re.fullmatch(r'(?:default:)?(user|group|other|mask):([0-9]*):([r-][w-][x-])', entry)
        if not match:
            raise SystemExit(f'{name} 无法识别 ACL：{line}')
        kind, principal, rights = match.groups()
        if kind == 'mask' or (kind == 'user' and principal in ('', uid)):
            continue
        if 'w' in rights:
            raise SystemExit(f'{name} 存在额外写权限：{entry}')

for fd, _, rights in targets:
    subprocess.run(['setfacl', '-m', f'u:{uid}:{rights}', f'/proc/self/fd/{fd}'],
                   check=True, pass_fds=(fd,))
PY

if ! id -u "$APP_USER" >/dev/null 2>&1; then
    useradd --system --no-create-home --home-dir "$APP_DIR" --shell /sbin/nologin "$APP_USER"
fi
if [ ! -e "$ENV_FILE" ]; then
    install -o root -g "$APP_USER" -m 0600 "$REPO_ROOT/infra/jizhi.env.example" "$ENV_FILE"
fi
chown root:"$APP_USER" "$ENV_FILE"
chmod 0600 "$ENV_FILE"

# 只操作指定 zone 的应用端口。分别写运行时和持久规则，不 reload 其他业务规则。
allow_rule="rule priority=\"-20\" family=\"ipv4\" source address=\"$PROXY_IP/32\" port port=\"4000\" protocol=\"tcp\" accept"
drop_rule='rule priority="-10" family="ipv4" port port="4000" protocol="tcp" drop'
for scope in runtime permanent; do
    flags=()
    [ "$scope" != permanent ] || flags=(--permanent)
    firewall-cmd "${flags[@]}" --zone="$FIREWALL_ZONE" --add-rich-rule="$allow_rule" >/dev/null
    firewall-cmd "${flags[@]}" --zone="$FIREWALL_ZONE" --add-rich-rule="$drop_rule" >/dev/null
done

unit_tmp="$(mktemp)"
trap 'rm -f "$unit_tmp"' EXIT
sed "s|^ExecStart=/usr/bin/node |ExecStart=$NODE_BIN |" "$REPO_ROOT/infra/systemd/jizhi.service" > "$unit_tmp"
install -o root -g root -m 0644 "$unit_tmp" /etc/systemd/system/jizhi.service
install -o root -g root -m 0644 "$REPO_ROOT/infra/polkit/$POLKIT_RULE" "/etc/polkit-1/rules.d/$POLKIT_RULE"
systemctl daemon-reload
systemctl enable jizhi
log "初始化完成。请填写 $ENV_FILE 后构建并发布；本脚本不会启动或重启应用。"
log "请核验 $FIREWALL_ZONE 规则及实际连通性：仅跳板机 $PROXY_IP 应能访问 192.168.10.179:4000。"
