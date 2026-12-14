// 集智 AI OPC 官网 · Jenkins 声明式流水线
//
// 完整说明见 docs/16-部署与CI指南.md §5。
//
// ── Jenkins 侧需要先准备的东西 ───────────────────────────────────────────
// 凭据（Credentials）：
//   jizhi-deploy-ssh        SSH 私钥（用户名固定为 jimei，构建机须预置已核验的 known_hosts）
//   jizhi-supabase-url      Secret text：Supabase 项目 URL
//   jizhi-supabase-anon-key Secret text：Supabase anon key
//
// 构建参数（首次运行后会自动出现在「Build with Parameters」里）：
//   NEXT_PUBLIC_SITE_URL    站点对外地址（生产发布前校验正式域名）
//   DEPLOY_HOST             Rocky 服务器地址
//   SKIP_TESTS              跳过测试（仅用于应急发布，别常用）
//   SKIP_DEPLOY              只构建不发布（用于验证构建机环境）
//
// ── 构建机要求 ───────────────────────────────────────────────────────────
//   Linux x86_64，Node.js 22.18+（22.x）或 24.x
//   pnpm 12（由 package.json 的 packageManager 字段锁定，corepack 自动对齐）
//   内存 ≥ 2GB（next build 会吃内存；3D/Shader 依赖多，4GB 更稳）
//
// ── 为什么构建期变量和运行时变量要分开 ─────────────────────────────────
//   NEXT_PUBLIC_*  → 构建期内联进产物 → 必须在**构建机**上注入
//   SUPABASE_SERVICE_ROLE_KEY / OPS_TOKEN / RESEND_API_KEY 等
//                  → 运行时读取 → 只放服务器 /etc/jizhi.env
//   搞混的后果：改域名只改服务器变量 → 线上 canonical 还是旧域名；
//              或者把 service_role 塞进构建环境 → 密钥进 CI 日志。

pipeline {
    agent any

    options {
        timestamps()
        disableConcurrentBuilds()          // 并发发布会互相切 symlink
        timeout(time: 60, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }

    parameters {
        string(
            name: 'NEXT_PUBLIC_SITE_URL',
            defaultValue: 'https://www.jizhiai.net.cn',
            description: '构建时内联。生产发布仅接受 https://www.jizhiai.net.cn。'
        )
        string(
            name: 'DEPLOY_HOST',
            defaultValue: '',
            description: 'Rocky 应用机地址或已配置的 SSH 别名，目标必须有内网地址 192.168.10.179'
        )
        booleanParam(
            name: 'SKIP_TESTS',
            defaultValue: false,
            description: '跳过 typecheck / test / verify（仅应急发布）'
        )
        booleanParam(
            name: 'SKIP_DEPLOY',
            defaultValue: false,
            description: '只构建打包，不发布到服务器'
        )
    }

    environment {
        PNPM_VERSION = '12.11.2'
    }

    stages {

        stage('Checkout') {
            steps {
                checkout scm
                // 私有仓库需要在 job 的 SCM 配置里填 GitHub 凭据；
                // 公开仓库留空即可。
                script {
                    env.RELEASE_ID = sh(
                        script: 'sha=$(git rev-parse --short=12 HEAD) && echo "$sha-$(date -u +%Y%m%dT%H%M%SZ)"',
                        returnStdout: true
                    ).trim()
                }
            }
        }

        stage('Toolchain') {
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    [[ "$(uname -sm)" == "Linux x86_64" ]] || { echo '需要 Linux x86_64 构建机'; exit 1; }
                    node -e '
                        const [major, minor] = process.versions.node.split(".").map(Number)
                        if (!(major === 22 && minor >= 18 || major === 24)) {
                            throw Error("需要 Node 22.18+（22.x）或 24.x")
                        }
                    '
                    node -v

                    # pnpm 版本由 package.json 的 packageManager 锁定，这里只负责启用 corepack
                    command -v corepack >/dev/null 2>&1 && corepack enable || true
                    if ! command -v pnpm >/dev/null 2>&1; then
                        npm install -g "pnpm@${PNPM_VERSION}"
                    fi
                    pnpm -v
                '''
            }
        }

        stage('Install') {
            steps {
                sh 'umask 022 && pnpm install --frozen-lockfile'
            }
        }

        stage('Build & Package') {
            steps {
                // 由同一次脚本调用完成构建与打包，两个步骤使用相同的公开配置。
                withCredentials([
                    string(credentialsId: 'jizhi-supabase-url', variable: 'NEXT_PUBLIC_SUPABASE_URL'),
                    string(credentialsId: 'jizhi-supabase-anon-key', variable: 'NEXT_PUBLIC_SUPABASE_ANON_KEY'),
                ]) {
                    sh '''#!/usr/bin/env bash
                        set -euo pipefail
                        if [[ "$SKIP_DEPLOY" != true && -n "$DEPLOY_HOST" && "$NEXT_PUBLIC_SITE_URL" != https://www.jizhiai.net.cn ]]; then
                            echo '生产发布必须使用 https://www.jizhiai.net.cn' >&2
                            exit 1
                        fi
                        umask 022
                        bash scripts/build-release.sh
                    '''
                }
            }
        }

        // 干净工作区需要先由 Next 构建生成 .next/types/routes.d.ts。
        stage('Verify') {
            when { expression { !params.SKIP_TESTS } }
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    pnpm typecheck
                    pnpm verify
                    pnpm test
                '''
            }
        }

        stage('Archive') {
            steps {
                archiveArtifacts artifacts: "release/*${env.RELEASE_ID}.*", fingerprint: true, onlyIfSuccessful: true
            }
        }

        stage('Deploy') {
            when {
                expression { !params.SKIP_DEPLOY && params.DEPLOY_HOST?.trim() }
            }
            steps {
                withCredentials([
                    sshUserPrivateKey(
                        credentialsId: 'jizhi-deploy-ssh',
                        keyFileVariable: 'SSH_KEY',
                        usernameVariable: 'SSH_USER',
                    ),
                ]) {
                    sh '''#!/usr/bin/env bash
                        set -euo pipefail
                        [[ "$SSH_USER" == jimei ]] || { echo '部署凭据必须属于 jimei' >&2; exit 1; }
                        [[ "$DEPLOY_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]] || { echo '部署主机名无效' >&2; exit 1; }
                        [[ "$RELEASE_ID" =~ ^[0-9a-f]{12,40}-[0-9]{8}T[0-9]{6}Z$ ]] || exit 1
                        archive="jizhi-$RELEASE_ID.tar.gz"
                        test -f "release/$archive"
                        test -f "release/$archive.sha256"

                        remote="jimei@$DEPLOY_HOST"
                        opts=(-i "$SSH_KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes)
                        upload="$(ssh "${opts[@]}" "$remote" '
                            set -efu
                            [ "$(id -un)" = jimei ] || { echo "远端账号必须是 jimei" >&2; exit 1; }
                            addresses="$(hostname -I)"
                            matched=no
                            for address in $addresses; do
                                if [ "$address" = 192.168.10.179 ]; then matched=yes; break; fi
                            done
                            [ "$matched" = yes ] || { echo "目标机缺少地址 192.168.10.179" >&2; exit 1; }
                            umask 077
                            mktemp -d /tmp/jizhi-release.XXXXXXXXXX
                        ')"
                        [[ "$upload" =~ ^/tmp/jizhi-release[.][a-zA-Z0-9]{10}$ ]] || { echo '远端临时目录无效' >&2; exit 1; }
                        cleanup_upload() {
                            ssh "${opts[@]}" "$remote" "rm -rf -- '$upload'" || echo "请检查未清理的上传目录 $upload" >&2
                        }
                        trap cleanup_upload EXIT
                        scp "${opts[@]}" "release/$archive" "release/$archive.sha256" scripts/deploy-release.sh "$remote:$upload/"
                        ssh "${opts[@]}" "$remote" "cd '$upload' && export PATH=/data/app-home/toolchain/node22/bin:/usr/local/bin:/usr/bin:/bin && bash deploy-release.sh '$upload/$archive' '$RELEASE_ID' /data/app-home/jizhi"
                    '''
                }
            }
        }

        stage('Smoke') {
            when {
                expression { !params.SKIP_DEPLOY && params.DEPLOY_HOST?.trim() }
            }
            steps {
                sh '''#!/usr/bin/env bash
                    set -euo pipefail
                    SITE="${NEXT_PUBLIC_SITE_URL%/}"
                    echo "外网冒烟：$SITE"
                    check_status() {
                        local code
                        code="$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$SITE$1")"
                        echo "$1 -> ${code}（预期 $2）"
                        [[ "$code" == "$2" ]]
                    }
                    check_status / 200
                    check_status /robots.txt 200
                    check_status /api/leads 405
                '''
            }
        }
    }

    post {
        success {
            script {
                if (params.SKIP_DEPLOY || !params.DEPLOY_HOST?.trim()) {
                    echo "构建完成，未发布（${env.RELEASE_ID}）"
                } else {
                    echo "发布成功：${params.NEXT_PUBLIC_SITE_URL}（${env.RELEASE_ID}）"
                }
            }
        }
        failure {
            echo """
流水线失败。请先确认失败阶段，再以 jimei 检查服务器。
  readlink -f /data/app-home/jizhi/current
  systemctl is-active jizhi.service
仅发布脚本在切换后重启或本机探活失败且有上一版时尝试回滚。
公网 Smoke 失败时请复核当前版本，按 docs/20 第 7 节处理。
"""
        }
        always {
            // 清理构建机上的临时发布包（已 archiveArtifacts 存档）
            sh 'rm -rf release || true'
        }
    }
}
