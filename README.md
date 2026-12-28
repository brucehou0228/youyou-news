# Youdian — 愿我们与AI共同进步

AI 新闻中心、主流 AI 公司产品与发展图谱、大佬语录（同步 Thinker Vault `/yulu`）及个人 Skill 能力中心（同步 `content-vault` `/youyou`），暗黑情报站风，PC + 移动端双端适配。

- **GitHub 仓库**：https://github.com/brucehou0228/youyou-news
- **GitHub Pages 在线预览**：https://brucehou0228.github.io/youyou-news/
- **本地预览端口**：`3102`

## 快速开始（本地）

```bash
# 1. 启动本地防缓存预览服务器
python3 serve.py --port 3102

# 2. 同步本机 content-vault Skill 资产与 thinker-vault 大佬语录（自动脱敏路径）
python3 scripts/sync_content_vault.py
python3 scripts/sync_yulu_vault.py

# 3. 交互式配置 Firebase（自动生成 .env.local 与 .firebaserc）
python3 scripts/setup_firebase_env.py
```

## 部署到 Firebase Hosting 并绑定自定义域名

1. **登录并一键部署网站 + Firestore 规则与索引**：
   ```bash
   npx -y firebase-tools@latest login
   npx -y firebase-tools@latest deploy
   ```
2. **开启 GitHub 自动部署（可选）**：
   在 GitHub 仓库 `Settings -> Secrets and variables -> Actions` 添加：
   - `FIREBASE_PROJECT_ID`：你的 Firebase 项目 ID
   - `FIREBASE_SERVICE_ACCOUNT`：Firebase 控制台生成（或 `firebase init hosting:github` 自动写入）的服务账号 JSON
3. **绑定自定义域名**：
   进入 Firebase 控制台 → **Hosting** → **添加自定义域名（Add custom domain）** → 输入你的域名（如 `news.yourdomain.com`）→ 按提示在域名服务商后台添加 DNS 记录，系统会自动签发免费 HTTPS 证书。

## 文档导航
- [01 前期：PRD 与核心流程](./docs/01-前期-PRD与核心流程.md)
- [02 前期：数据契约与权限](./docs/02-前期-数据契约与权限.md)
- [03 中期：UI 设计基准](./docs/03-中期-UI设计基准.md)
- [04 后期：双端验收与毕业清单](./docs/04-后期-双端验收与毕业清单.md)
