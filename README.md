# Pixfree

Pixfree 是一个实验性的排队生图项目，用来验证一条完整的本地机器生图链路，并使用 Cloudflare 承担请求入口与队列层。

## 项目说明

这个仓库的核心目标，是先把一条完整的本地生图流程跑通：

- 前端提交生图请求
- Cloudflare Worker 接收请求并负责排队
- 本地推理服务完成图片生成
- 最终图片返回前端进行预览和下载

仓库里也保留了一条远程回退链路，这样在本地推理服务不可用时，仍然可以演示同一套队列流程。

## 技术栈

- 前端：`Svelte 5`、`Vite`、`TypeScript`
- API 与队列：`Cloudflare Workers`、`Durable Objects`、`Workers KV`
- 本地推理服务：`FastAPI`、`Uvicorn`、`Python 3.11`
- 生图模型：`Tongyi-MAI/Z-Image-Turbo`
- Python 模型依赖：`diffusers`、`transformers`、`accelerate`、`safetensors`
- 工具链：`Wrangler`、`npm workspaces`、跨平台启动脚本 `scripts/dev.js`

## 项目结构

- `apps/web`：前端页面
- `apps/worker`：Cloudflare Worker API、队列协调、配额逻辑
- `apps/local-api`：可选的本地 FastAPI 推理服务

## 当前定位

当前这个项目应当被理解为一次工程实验。

已经验证的内容：

- 前端、Worker 和队列链路可以在本地跑通
- Worker 可以提交任务并提供 job/result API
- 本地机器上的推理服务已经能够接入完整请求链路
- 远程回退链路可以用于演示部署场景

目前还不是：

- 经过充分加固的生产系统
- 完整的多环境发布体系
- 已完全稳定的远程回退集成

## 当前状态

当前更推荐的部署方式是远程回退版本：

- `apps/web` 部署到 Cloudflare Pages
- `apps/worker` 部署到 Cloudflare Workers
- 生图走 Hugging Face Space 回退

## 本地开发

可以使用仓库根目录的统一启动脚本，在 Windows、macOS、Linux 上启动或停止整套本地环境。

```bash
npm run dev:start
npm run dev:status
npm run dev:stop
```

会启动：

- `apps/local-api` on `http://127.0.0.1:8000`
- `apps/worker` on `http://127.0.0.1:8787`
- `apps/web` on `http://127.0.0.1:5173`

日志和进程状态会写入 `.pixfree-dev/`。

### 远程回退

Worker 会优先请求本地推理服务；当本地服务不可用或返回服务端错误时，会自动回退到公开的 Hugging Face Space API。

相关环境变量：

- `REMOTE_FALLBACK_ENABLED=true`
- `REMOTE_API_BASE_URL=https://mrfakename-z-image-turbo.hf.space`
- `REMOTE_API_NAME=generate_image`
- `REMOTE_API_BEARER_TOKEN=`：私有或限流接口可用

本地开发时，这些值可以写在 `apps/worker/.dev.vars` 中。

## 部署

完整中文部署文档见：[DEPLOY.md](./DEPLOY.md)
