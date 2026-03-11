import initSqlJs from 'sql.js';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', '..', 'data', 'tiktok.db');

let db = null;

function now() {
  return new Date().toISOString();
}

function mapRows(result) {
  if (!result.length) {
    return [];
  }

  const [{ columns, values }] = result;
  return values.map((row) => {
    const item = {};
    columns.forEach((column, index) => {
      item[column] = row[index];
    });
    return item;
  });
}

function getOne(sql, params = []) {
  return mapRows(db.exec(sql, params))[0] || null;
}

function getMany(sql, params = []) {
  return mapRows(db.exec(sql, params));
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function normalizeTask(task) {
  if (!task) {
    return null;
  }

  return {
    id: task.id,
    mode: task.mode,
    sourceType: task.source_type,
    status: task.status,
    minLikes: Number(task.min_likes || 0),
    recentLimit: Number(task.recent_limit || 0),
    totalInputs: Number(task.total_inputs || 0),
    processedInputs: Number(task.processed_inputs || 0),
    matchedVideos: Number(task.matched_videos || 0),
    createdAt: task.created_at,
    startedAt: task.started_at,
    finishedAt: task.finished_at,
  };
}

function normalizeTaskSource(source) {
  return {
    id: source.id,
    taskId: source.task_id,
    sourceType: source.source_type,
    sourceValue: source.source_value,
    status: source.status,
    resultCount: Number(source.result_count || 0),
    errorMessage: source.error_message,
    createdAt: source.created_at,
    startedAt: source.started_at,
    finishedAt: source.finished_at,
  };
}

function normalizeVideo(video, sources = []) {
  return {
    id: video.id,
    videoId: video.video_id,
    url: video.url,
    description: video.description || '',
    authorUsername: video.author_username || '',
    publishedAt: video.published_at,
    likes: Number(video.likes || 0),
    hashtags: JSON.parse(video.hashtags_json || '[]'),
    isFavorited: Number(video.is_favorited || 0) === 1,
    note: video.note || '',
    firstCollectedAt: video.first_collected_at,
    lastCollectedAt: video.last_collected_at,
    sources,
  };
}

function saveDatabase() {
  if (!db) {
    return;
  }

  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function ensureDatabase() {
  if (!db) {
    throw new Error('Database not initialized');
  }
}

function tableColumns(tableName) {
  return getMany(`PRAGMA table_info(${tableName})`).map((row) => row.name);
}

function ensureFreshTable(tableName, requiredColumns, cleanupSql = []) {
  const tables = getMany(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [tableName]
  );

  if (!tables.length) {
    return;
  }

  const columns = tableColumns(tableName);
  const hasAllColumns = requiredColumns.every((column) => columns.includes(column));

  if (hasAllColumns) {
    return;
  }

  db.run(`DROP TABLE IF EXISTS ${tableName}`);
  cleanupSql.forEach((statement) => db.run(statement));
}

function buildVideoFilters(filters = {}) {
  const clauses = [
    "videos.url LIKE '%/video/%'",
    "videos.url NOT LIKE '%/video/'",
  ];
  const params = [];

  if (filters.sourceType) {
    clauses.push(`
      EXISTS (
        SELECT 1
        FROM video_sources vs
        WHERE vs.video_ref_id = videos.id
          AND vs.source_type = ?
      )
    `);
    params.push(filters.sourceType);
  }

  if (filters.favorited === true) {
    clauses.push('videos.is_favorited = 1');
  }

  if (filters.keyword) {
    const escaped = `%${escapeLike(filters.keyword.trim())}%`;
    clauses.push(`
      (
        videos.description LIKE ? ESCAPE '\\'
        OR videos.author_username LIKE ? ESCAPE '\\'
        OR videos.hashtags_json LIKE ? ESCAPE '\\'
      )
    `);
    params.push(escaped, escaped, escaped);
  }

  return { clauses, params };
}

function getVideoSources(videoIds) {
  if (!videoIds.length) {
    return new Map();
  }

  const placeholders = videoIds.map(() => '?').join(', ');
  const rows = getMany(
    `
      SELECT DISTINCT video_ref_id, source_type, source_value
      FROM video_sources
      WHERE video_ref_id IN (${placeholders})
      ORDER BY collected_at DESC
    `,
    videoIds
  );

  const sourceMap = new Map();
  rows.forEach((row) => {
    const list = sourceMap.get(row.video_ref_id) || [];
    list.push({
      sourceType: row.source_type,
      sourceValue: row.source_value,
    });
    sourceMap.set(row.video_ref_id, list);
  });

  return sourceMap;
}

function getVideoByUrl(url) {
  return getOne('SELECT * FROM videos WHERE url = ?', [url]);
}

function upsertVideo(video) {
  const existing = getVideoByUrl(video.url);
  const collectedAt = now();

  if (existing) {
    db.run(
      `
        UPDATE videos
        SET video_id = ?,
            description = ?,
            author_username = ?,
            published_at = ?,
            likes = ?,
            hashtags_json = ?,
            last_collected_at = ?
        WHERE id = ?
      `,
      [
        video.videoId || existing.video_id,
        video.description,
        video.authorUsername,
        video.publishedAt,
        video.likes,
        JSON.stringify(video.hashtags || []),
        collectedAt,
        existing.id,
      ]
    );

    return getOne('SELECT * FROM videos WHERE id = ?', [existing.id]);
  }

  db.run(
    `
      INSERT INTO videos (
        id, video_id, url, description, author_username, published_at,
        likes, hashtags_json, is_favorited, note, first_collected_at, last_collected_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?)
    `,
    [
      video.id,
      video.videoId,
      video.url,
      video.description,
      video.authorUsername,
      video.publishedAt,
      video.likes,
      JSON.stringify(video.hashtags || []),
      collectedAt,
      collectedAt,
    ]
  );

  return getOne('SELECT * FROM videos WHERE id = ?', [video.id]);
}

export async function initDatabase() {
  const SQL = await initSqlJs();
  const dir = path.dirname(DB_PATH);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  ensureFreshTable('videos', ['published_at', 'note', 'first_collected_at', 'last_collected_at']);
  ensureFreshTable('tasks', ['source_type', 'matched_videos']);
  ensureFreshTable('task_sources', ['source_type', 'source_value']);
  ensureFreshTable('video_sources', ['video_ref_id', 'task_source_id'], [
    'DROP INDEX IF EXISTS idx_video_sources_unique',
    'DROP INDEX IF EXISTS idx_video_sources_video_ref_id',
  ]);
  db.run('DROP TABLE IF EXISTS searches');

  db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      source_type TEXT NOT NULL,
      status TEXT NOT NULL,
      min_likes INTEGER NOT NULL DEFAULT 1000,
      recent_limit INTEGER DEFAULT 30,
      total_inputs INTEGER NOT NULL DEFAULT 0,
      processed_inputs INTEGER NOT NULL DEFAULT 0,
      matched_videos INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS task_sources (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_value TEXT NOT NULL,
      status TEXT NOT NULL,
      result_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT,
      FOREIGN KEY (task_id) REFERENCES tasks(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      video_id TEXT,
      url TEXT NOT NULL UNIQUE,
      description TEXT,
      author_username TEXT,
      published_at TEXT,
      likes INTEGER NOT NULL DEFAULT 0,
      hashtags_json TEXT NOT NULL DEFAULT '[]',
      is_favorited INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      first_collected_at TEXT NOT NULL,
      last_collected_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS video_sources (
      id TEXT PRIMARY KEY,
      video_ref_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      task_source_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_value TEXT NOT NULL,
      collected_at TEXT NOT NULL,
      FOREIGN KEY (video_ref_id) REFERENCES videos(id),
      FOREIGN KEY (task_id) REFERENCES tasks(id),
      FOREIGN KEY (task_source_id) REFERENCES task_sources(id)
    )
  `);

  db.run('CREATE INDEX IF NOT EXISTS idx_videos_likes ON videos(likes DESC)');
  db.run('CREATE INDEX IF NOT EXISTS idx_videos_published_at ON videos(published_at DESC)');
  db.run('CREATE INDEX IF NOT EXISTS idx_videos_favorited ON videos(is_favorited)');
  db.run('CREATE INDEX IF NOT EXISTS idx_video_sources_video_ref_id ON video_sources(video_ref_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_task_sources_task_id ON task_sources(task_id)');
  db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_video_sources_unique ON video_sources(video_ref_id, task_source_id)');

  saveDatabase();
  return db;
}

export function createTask(task, sources) {
  ensureDatabase();
  const createdAt = now();

  db.run(
    `
      INSERT INTO tasks (
        id, mode, source_type, status, min_likes, recent_limit, total_inputs,
        processed_inputs, matched_videos, created_at
      ) VALUES (?, ?, ?, 'queued', ?, ?, ?, 0, 0, ?)
    `,
    [
      task.id,
      task.mode,
      task.sourceType,
      task.minLikes,
      task.recentLimit,
      sources.length,
      createdAt,
    ]
  );

  const stmt = db.prepare(
    `
      INSERT INTO task_sources (
        id, task_id, source_type, source_value, status, result_count, error_message, created_at
      ) VALUES (?, ?, ?, ?, 'queued', 0, NULL, ?)
    `
  );

  for (const source of sources) {
    stmt.run([source.id, task.id, task.sourceType, source.value, createdAt]);
  }

  stmt.free();
  saveDatabase();
  return getTask(task.id);
}

export function markTaskRunning(taskId) {
  ensureDatabase();
  db.run(
    'UPDATE tasks SET status = ?, started_at = COALESCE(started_at, ?) WHERE id = ?',
    ['running', now(), taskId]
  );
  saveDatabase();
}

export function markTaskFinished(taskId, status = 'completed') {
  ensureDatabase();
  db.run(
    'UPDATE tasks SET status = ?, finished_at = ? WHERE id = ?',
    [status, now(), taskId]
  );
  saveDatabase();
}

export function markTaskSourceRunning(taskSourceId) {
  ensureDatabase();
  db.run(
    'UPDATE task_sources SET status = ?, started_at = COALESCE(started_at, ?) WHERE id = ?',
    ['running', now(), taskSourceId]
  );
  saveDatabase();
}

export function markTaskSourceFinished(taskSourceId, payload) {
  ensureDatabase();
  db.run(
    `
      UPDATE task_sources
      SET status = ?, result_count = ?, error_message = ?, finished_at = ?
      WHERE id = ?
    `,
    [
      payload.status,
      payload.resultCount || 0,
      payload.errorMessage || null,
      now(),
      taskSourceId,
    ]
  );
  saveDatabase();
}

export function incrementTaskProgress(taskId, matchedVideos) {
  ensureDatabase();
  db.run(
    `
      UPDATE tasks
      SET processed_inputs = processed_inputs + 1,
          matched_videos = matched_videos + ?
      WHERE id = ?
    `,
    [matchedVideos, taskId]
  );
  saveDatabase();
}

export function attachVideosToSource(taskId, taskSource, videos) {
  ensureDatabase();
  const attachedIds = [];

  for (const video of videos) {
    const storedVideo = upsertVideo(video);
    attachedIds.push(storedVideo.id);

    const exists = getOne(
      `
        SELECT id
        FROM video_sources
        WHERE video_ref_id = ? AND task_source_id = ?
      `,
      [storedVideo.id, taskSource.id]
    );

    if (!exists) {
      db.run(
        `
          INSERT INTO video_sources (
            id, video_ref_id, task_id, task_source_id,
            source_type, source_value, collected_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        [
          `${taskSource.id}:${storedVideo.id}`,
          storedVideo.id,
          taskId,
          taskSource.id,
          taskSource.sourceType,
          taskSource.sourceValue,
          now(),
        ]
      );
    }
  }

  saveDatabase();
  return attachedIds;
}

export function listTasks() {
  ensureDatabase();
  return getMany('SELECT * FROM tasks ORDER BY created_at DESC').map(normalizeTask);
}

export function getTask(taskId) {
  ensureDatabase();
  return normalizeTask(getOne('SELECT * FROM tasks WHERE id = ?', [taskId]));
}

export function getTaskSources(taskId) {
  ensureDatabase();
  return getMany(
    'SELECT * FROM task_sources WHERE task_id = ? ORDER BY created_at ASC',
    [taskId]
  ).map(normalizeTaskSource);
}

export function getTaskDetails(taskId) {
  return {
    task: getTask(taskId),
    sources: getTaskSources(taskId),
  };
}

export function listVideos(filters = {}) {
  ensureDatabase();
  const page = Math.max(Number(filters.page || 1), 1);
  const pageSize = Math.min(Math.max(Number(filters.pageSize || 20), 1), 100);
  const sortMap = {
    likes: 'videos.likes',
    published_at: 'videos.published_at',
    last_collected_at: 'videos.last_collected_at',
  };
  const sortColumn = sortMap[filters.sort] || 'videos.last_collected_at';
  const sortOrder = filters.order === 'asc' ? 'ASC' : 'DESC';
  const { clauses, params } = buildVideoFilters(filters);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalRow = getOne(`SELECT COUNT(*) AS total FROM videos ${where}`, params);
  const items = getMany(
    `
      SELECT *
      FROM videos
      ${where}
      ORDER BY ${sortColumn} ${sortOrder}, videos.id DESC
      LIMIT ? OFFSET ?
    `,
    [...params, pageSize, (page - 1) * pageSize]
  );

  const sourceMap = getVideoSources(items.map((video) => video.id));

  return {
    items: items.map((video) => normalizeVideo(video, sourceMap.get(video.id) || [])),
    pagination: {
      page,
      pageSize,
      total: Number(totalRow?.total || 0),
    },
  };
}

export function listVideosForExport(filters = {}) {
  ensureDatabase();
  const sortMap = {
    likes: 'videos.likes',
    published_at: 'videos.published_at',
    last_collected_at: 'videos.last_collected_at',
  };
  const sortColumn = sortMap[filters.sort] || 'videos.last_collected_at';
  const sortOrder = filters.order === 'asc' ? 'ASC' : 'DESC';
  const { clauses, params } = buildVideoFilters(filters);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const items = getMany(
    `
      SELECT *
      FROM videos
      ${where}
      ORDER BY ${sortColumn} ${sortOrder}, videos.id DESC
    `,
    params
  );
  const sourceMap = getVideoSources(items.map((video) => video.id));

  return items.map((video) => normalizeVideo(video, sourceMap.get(video.id) || []));
}

export function updateVideo(videoId, changes) {
  ensureDatabase();
  const current = getOne('SELECT * FROM videos WHERE id = ?', [videoId]);

  if (!current) {
    return null;
  }

  const isFavorited = typeof changes.isFavorited === 'boolean'
    ? (changes.isFavorited ? 1 : 0)
    : Number(current.is_favorited || 0);
  const note = typeof changes.note === 'string' ? changes.note : current.note;

  db.run(
    'UPDATE videos SET is_favorited = ?, note = ? WHERE id = ?',
    [isFavorited, note, videoId]
  );
  saveDatabase();

  const updated = getOne('SELECT * FROM videos WHERE id = ?', [videoId]);
  const sources = getVideoSources([videoId]).get(videoId) || [];
  return normalizeVideo(updated, sources);
}
