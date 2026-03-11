import './globals.css';

export const metadata = {
  title: 'TikTok 爆款素材工作台',
  description: '面向短视频运营的 TikTok 爆款采集、筛选、收藏和导出工具。',
};

export default function RootLayout({ children }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
