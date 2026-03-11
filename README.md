# TikTok 热帖追踪器

搜集整理 TikTok 热门帖子的本地工具。支持关键词/话题标签搜索，卡片/表格视图切换，CSV 数据导出。

## 技术栈

- **前端**: Next.js 14 + React
- **后端**: Express.js
- **爬虫**: Playwright (Chromium)
- **数据库**: SQLite (sql.js)

## 快速开始

### 1. 安装依赖

```bash
# 后端
cd backend
npm install
npx playwright install chromium

# 前端
cd ../frontend
npm install
```

### 2. 启动后端 (端口 3001)

```bash
cd backend
npm run dev
```

### 3. 启动前端 (端口 3000)

```bash
cd frontend
npm run dev
```

### 4. 打开浏览器

访问 http://localhost:3000

## 功能

- 🔍 **关键词搜索** — 输入关键词搜索 TikTok 热门视频
- **#️⃣ 话题标签** — 按标签搜索热门内容
- 📋 **卡片/表格视图** — 两种展示方式自由切换
- 📊 **排序** — 按播放量/点赞/评论/分享/时间排序
- 📥 **CSV 导出** — 一键导出数据

## 注意事项

- 首次搜索需要启动 Chromium 浏览器，可能需要 15-30 秒
- TikTok 可能会进行反爬限制，如遇到空结果请稍后重试
- 数据存储在本地 `backend/data/tiktok.db`
