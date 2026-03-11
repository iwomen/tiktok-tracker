import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  attachVideosToSource,
  createTask,
  getTaskDetails,
  incrementTaskProgress,
  listTasks,
  listVideos,
  listVideosForExport,
  markTaskFinished,
  markTaskRunning,
  markTaskSourceFinished,
  markTaskSourceRunning,
  updateVideo,
} from '../db/database.js';
import { scrapeByAccount, scrapeByHashtag, scrapeByKeyword } from '../crawler/tiktok.js';
import { generateCSV } from '../utils/export.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXPORT_DIR = path.join(__dirname, '..', '..', 'data', 'exports');

let executionQueue = Promise.resolve();

function normalizeSourceType(sourceType) {
  const value = String(sourceType || '').trim().toLowerCase();
  if (value === 'keyword' || value === 'hashtag' || value === 'account') {
    return value;
  }
  return null;
}

function normalizeInputs(inputs) {
  if (!Array.isArray(inputs)) {
    return [];
  }

  return Array.from(
    new Set(
      inputs
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  );
}

function normalizeMode(mode, totalInputs) {
  if (mode === 'batch') {
    return 'batch';
  }
  return totalInputs > 1 ? 'batch' : 'single';
}

function getVideoFilters(query) {
  return {
    sourceType: normalizeSourceType(query.sourceType),
    favorited: query.favorited === 'true'
      ? true
      : query.favorited === 'false'
        ? false
        : undefined,
    sort: query.sort,
    order: query.order,
    keyword: query.keyword,
  };
}

function buildExportFileName(filters) {
  const parts = ['tiktok-library'];
  if (filters.sourceType) {
    parts.push(filters.sourceType);
  }
  if (filters.favorited === true) {
    parts.push('favorites');
  }
  if (filters.keyword) {
    parts.push(String(filters.keyword).trim().replace(/[^\w-]+/g, '-').slice(0, 24));
  }
  parts.push(new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'));
  return `${parts.filter(Boolean).join('-')}.csv`;
}

async function scrapeSource(sourceType, value, recentLimit) {
  if (sourceType === 'keyword') {
    return scrapeByKeyword(value, Math.max(recentLimit, 20));
  }
  if (sourceType === 'hashtag') {
    return scrapeByHashtag(value, Math.max(recentLimit, 20));
  }
  return scrapeByAccount(value, recentLimit);
}

function enqueueTask(taskId, taskSources, sourceType, minLikes, recentLimit) {
  executionQueue = executionQueue
    .then(async () => {
      markTaskRunning(taskId);

      let taskFailed = false;

      for (const source of taskSources) {
        markTaskSourceRunning(source.id);

        try {
          const scrapedVideos = await scrapeSource(sourceType, source.sourceValue, recentLimit);
          const matchedVideos = scrapedVideos.filter((video) => Number(video.likes || 0) >= minLikes);
          attachVideosToSource(taskId, source, matchedVideos);
          incrementTaskProgress(taskId, matchedVideos.length);
          markTaskSourceFinished(source.id, {
            status: 'completed',
            resultCount: matchedVideos.length,
          });
        } catch (error) {
          taskFailed = true;
          incrementTaskProgress(taskId, 0);
          markTaskSourceFinished(source.id, {
            status: 'failed',
            resultCount: 0,
            errorMessage: error.message,
          });
        }
      }

      markTaskFinished(taskId, taskFailed ? 'failed' : 'completed');
    })
    .catch(async (error) => {
      markTaskFinished(taskId, 'failed');
      console.error('Task queue error:', error);
    });
}

router.post('/tasks', (req, res) => {
  const sourceType = normalizeSourceType(req.body?.sourceType);
  const inputs = normalizeInputs(req.body?.inputs);
  const minLikes = Math.max(Number(req.body?.minLikes ?? 1000), 0);
  const recentLimit = Math.min(Math.max(Number(req.body?.recentLimit ?? 30), 1), 100);

  if (!sourceType) {
    return res.status(400).json({ error: 'Invalid sourceType. Use keyword, hashtag, or account.' });
  }

  if (!inputs.length) {
    return res.status(400).json({ error: 'At least one input is required.' });
  }

  const taskId = uuidv4();
  const taskSources = inputs.map((value) => ({
    id: uuidv4(),
    sourceType,
    sourceValue: value,
    value,
  }));

  const task = createTask(
    {
      id: taskId,
      mode: normalizeMode(req.body?.mode, inputs.length),
      sourceType,
      minLikes,
      recentLimit,
    },
    taskSources
  );

  enqueueTask(taskId, taskSources, sourceType, minLikes, recentLimit);

  return res.status(201).json({
    task,
    sources: taskSources.map((source) => ({
      id: source.id,
      sourceType: source.sourceType,
      sourceValue: source.sourceValue,
      status: 'queued',
      resultCount: 0,
    })),
  });
});

router.get('/tasks', (req, res) => {
  try {
    res.json({ tasks: listTasks() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/tasks/:taskId', (req, res) => {
  try {
    const details = getTaskDetails(req.params.taskId);
    if (!details.task) {
      return res.status(404).json({ error: 'Task not found.' });
    }
    return res.json(details);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.get('/videos', (req, res) => {
  try {
    const payload = listVideos({
      ...getVideoFilters(req.query),
      page: req.query.page,
      pageSize: req.query.pageSize,
    });

    return res.json(payload);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.patch('/videos/:videoId', (req, res) => {
  try {
    const updated = updateVideo(req.params.videoId, {
      isFavorited: req.body?.isFavorited,
      note: req.body?.note,
    });

    if (!updated) {
      return res.status(404).json({ error: 'Video not found.' });
    }

    return res.json({ item: updated });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.get('/videos/export', (req, res) => {
  try {
    const filters = getVideoFilters(req.query);
    const videos = listVideosForExport(filters);

    const csv = generateCSV(videos);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${buildExportFileName(filters)}"`);
    return res.send(`\ufeff${csv}`);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.post('/videos/export-file', (req, res) => {
  try {
    const filters = getVideoFilters(req.body || {});
    const videos = listVideosForExport(filters);
    const csv = `\ufeff${generateCSV(videos)}`;

    if (!fs.existsSync(EXPORT_DIR)) {
      fs.mkdirSync(EXPORT_DIR, { recursive: true });
    }

    const fileName = buildExportFileName(filters);
    const filePath = path.join(EXPORT_DIR, fileName);
    fs.writeFileSync(filePath, csv, 'utf8');

    return res.json({
      ok: true,
      fileName,
      filePath,
      count: videos.length,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

export default router;
