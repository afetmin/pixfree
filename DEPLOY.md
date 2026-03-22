# Pixfree 部署文档

这份文档对应当前推荐的部署方式：`远程回退版`。

部署后的结构是：

- `apps/web` 部署到 Cloudflare Pages
- `apps/worker` 部署到 Cloudflare Workers
- 图片生成走公开的 Hugging Face Space 回退接口

这一版不要求你部署 `apps/local-api`。

## 当前已知问题

当前公开的 Hugging Face Space 回退链路可以成功创建任务，但仍存在兼容性问题：

- 某些请求会在结果文件下载阶段失败
- 这个问题和 Hugging Face Gradio 代理层的会话/副本粘性有关
- 因此，这一版更适合演示或临时验证，不适合当作稳定生产方案

如果你要做长期稳定部署，建议后续切回：

- 自建 `apps/local-api` 作为主推理服务
- Hugging Face Space 只作为兜底回退

## 1. 部署前准备

需要先具备以下条件：

- 一个 Cloudflare 账号
- 本机已安装 Node.js 和 npm
- 项目依赖已安装

在仓库根目录执行：

```bash
npm install
```

## 2. 登录 Cloudflare

执行：

```bash
npx wrangler login
```

浏览器会弹出 Cloudflare 授权页，登录并授权即可。

登录完成后可以检查：

```bash
npx wrangler whoami
```

## 3. 创建 KV 命名空间

这个项目的配额统计依赖 Cloudflare KV。

进入 Worker 目录：

```bash
cd apps/worker
```

执行：

```bash
npx wrangler kv namespace create QUOTA_KV
```

命令会返回一个 KV ID，把它填到 [apps/worker/wrangler.jsonc](./apps/worker/wrangler.jsonc) 里：

```json
"kv_namespaces": [
  {
    "binding": "QUOTA_KV",
    "id": "你的真实KV_ID"
  }
]
```

## 4. 检查 Worker 配置

当前仓库默认已经是远程回退配置，重点看这几项：

```json
"name": "pixfree-api"
```

```json
"LOCAL_API_BASE_URL": ""
```

```json
"REMOTE_FALLBACK_ENABLED": "true"
```

```json
"REMOTE_API_BASE_URL": "https://mrfakename-z-image-turbo.hf.space"
```

```json
"REMOTE_API_NAME": "generate_image"
```

说明：

- `LOCAL_API_BASE_URL=""` 表示不走你自己的本地推理服务
- `REMOTE_FALLBACK_ENABLED="true"` 表示直接启用远程回退

## 5. 部署 Worker

在 `apps/worker` 目录执行：

```bash
npx wrangler deploy
```

部署成功后会得到一个 Worker 地址，例如：

```text
https://pixfree-api.<你的子域>.workers.dev
```

记住这个地址，后面前端构建会用到。

## 6. 验证 Worker 是否可用

先访问：

```text
https://pixfree-api.<你的子域>.workers.dev/api/config
```

如果返回 `200` 和一段 JSON，就说明 Worker 基本正常。

你也可以直接命令行验证：

```bash
curl https://pixfree-api.<你的子域>.workers.dev/api/config
```

## 7. 用 Worker 地址构建前端

回到仓库根目录，把前端的 API 地址指向刚刚部署好的 Worker。

PowerShell：

```powershell
$env:VITE_API_BASE_URL="https://pixfree-api.<你的子域>.workers.dev"
npm run build --workspace apps/web
```

构建完成后，产物会在：

```text
apps/web/dist
```

## 8. 创建 Pages 项目

在仓库根目录执行：

```bash
npx wrangler pages project create pixfree-web
```

你也可以把 `pixfree-web` 换成自己的项目名。

## 9. 部署前端到 Pages

继续在仓库根目录执行：

```bash
npx wrangler pages deploy apps/web/dist --project-name pixfree-web
```

部署成功后会返回一个预览地址，另外稳定地址通常是：

```text
https://pixfree-web.pages.dev
```

## 10. 上线后验证

建议按这个顺序检查：

1. 打开 Pages 地址，确认页面能正常加载。
2. 输入提示词，点击生成。
3. 确认前端能成功创建任务。
4. 等待任务从 `queued` 或 `running` 变成 `done`。
5. 确认图片能显示，且可以下载 PNG。

如果页面能打开但生成失败，优先检查：

- Worker 是否部署到了最新版本
- `VITE_API_BASE_URL` 是否指向正确的 Worker 地址
- Hugging Face Space 当时是否可用

## 11. 可选：绑定自定义域名

如果你有自己的域名，建议这样分：

- 前端：`app.your-domain.com`
- API：`api.your-domain.com`

配置顺序：

1. 在 Cloudflare Pages 里给前端项目绑定自定义域名
2. 在 Cloudflare Worker 里给 API 绑定自定义域名
3. 重新构建前端，把 `VITE_API_BASE_URL` 改成正式 API 域名
4. 重新部署 Pages

示例：

```powershell
$env:VITE_API_BASE_URL="https://api.your-domain.com"
npm run build --workspace apps/web
npx wrangler pages deploy apps/web/dist --project-name pixfree-web
```

## 12. 后续如果要切回本地推理版

等你以后准备好自己的 GPU 推理服务，再把 [apps/worker/wrangler.jsonc](./apps/worker/wrangler.jsonc) 调整为：

- `LOCAL_API_BASE_URL=https://你的推理服务地址`
- `REMOTE_FALLBACK_ENABLED=true`

这样就会变成：

- 本地推理优先
- Hugging Face Space 作为兜底回退
