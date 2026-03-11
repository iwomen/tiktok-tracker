import express from 'express';
import cors from 'cors';
import { initDatabase } from './db/database.js';
import searchRoutes from './routes/search.js';
import { closeBrowser } from './crawler/tiktok.js';

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors({
  origin: ['http://localhost:3000', 'http://127.0.0.1:3000'],
}));
app.use(express.json());

// Routes
app.use('/api', searchRoutes);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Startup
async function start() {
  await initDatabase();

  app.listen(PORT, () => {
    console.log(`\n🚀 TikTok Tracker API running at http://localhost:${PORT}`);
    console.log(`   Health check: http://localhost:${PORT}/health\n`);
  });
}

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Shutting down...');
  await closeBrowser();
  process.exit(0);
});

start().catch(console.error);
