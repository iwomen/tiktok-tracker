'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './page.module.css';

const API_BASE = 'http://localhost:3001/api';
const SOURCE_OPTIONS = [
  { value: 'keyword', label: '关键词' },
  { value: 'hashtag', label: '标签' },
  { value: 'account', label: '账号' },
];
const SORT_OPTIONS = [
  { value: 'last_collected_at', label: '按最近采集' },
  { value: 'likes', label: '按点赞数' },
  { value: 'published_at', label: '按发布时间' },
];

function formatNumber(value) {
  const num = Number(value || 0);
  if (num >= 1000000) {
    return `${(num / 1000000).toFixed(1)}M`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1)}K`;
  }
  return String(num);
}

function formatDate(value) {
  if (!value) {
    return '—';
  }
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sourceLabel(value) {
  return SOURCE_OPTIONS.find((item) => item.value === value)?.label || value;
}

function buildExportParams(filters) {
  const params = new URLSearchParams();
  if (filters.sourceType) {
    params.set('sourceType', filters.sourceType);
  }
  if (filters.favorited === 'true') {
    params.set('favorited', 'true');
  }
  if (filters.keyword.trim()) {
    params.set('keyword', filters.keyword.trim());
  }
  params.set('sort', filters.sort);
  params.set('order', filters.order);
  return params;
}

export default function Home() {
  const [activeView, setActiveView] = useState('collect');
  const [collectForm, setCollectForm] = useState({
    sourceType: 'keyword',
    inputMode: 'single',
    singleInput: '',
    batchInput: '',
    minLikes: 1000,
    recentLimit: 30,
  });
  const [submittingTask, setSubmittingTask] = useState(false);
  const [collectError, setCollectError] = useState('');
  const [tasks, setTasks] = useState([]);
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [taskDetail, setTaskDetail] = useState(null);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [videosState, setVideosState] = useState({
    items: [],
    pagination: { page: 1, pageSize: 12, total: 0 },
  });
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState(null);
  const [libraryFilters, setLibraryFilters] = useState({
    sourceType: '',
    favorited: 'all',
    sort: 'last_collected_at',
    order: 'desc',
    keyword: '',
    page: 1,
    pageSize: 12,
  });
  const [viewMode, setViewMode] = useState('card');
  const [noteDrafts, setNoteDrafts] = useState({});
  const pollingRef = useRef(null);

  const hasRunningTask = useMemo(
    () => tasks.some((task) => task.status === 'queued' || task.status === 'running'),
    [tasks]
  );

  const loadTasks = useCallback(async (targetTaskId) => {
    setTasksLoading(true);
    try {
      const response = await fetch(`${API_BASE}/tasks`);
      const data = await response.json();
      const nextTasks = data.tasks || [];
      setTasks(nextTasks);

      const fallbackTaskId = targetTaskId || selectedTaskId || nextTasks[0]?.id || null;
      if (fallbackTaskId) {
        const detailResponse = await fetch(`${API_BASE}/tasks/${fallbackTaskId}`);
        const detailData = await detailResponse.json();
        if (!detailResponse.ok) {
          throw new Error(detailData.error || '加载任务详情失败');
        }
        setSelectedTaskId(fallbackTaskId);
        setTaskDetail(detailData);
      } else {
        setTaskDetail(null);
      }
    } catch (error) {
      setCollectError(error.message);
    } finally {
      setTasksLoading(false);
    }
  }, [selectedTaskId]);

  const loadVideos = useCallback(async (nextFilters = libraryFilters) => {
    setLibraryLoading(true);
    setLibraryError('');
    try {
      const params = new URLSearchParams();
      if (nextFilters.sourceType) {
        params.set('sourceType', nextFilters.sourceType);
      }
      if (nextFilters.favorited === 'true') {
        params.set('favorited', 'true');
      }
      if (nextFilters.keyword.trim()) {
        params.set('keyword', nextFilters.keyword.trim());
      }
      params.set('sort', nextFilters.sort);
      params.set('order', nextFilters.order);
      params.set('page', String(nextFilters.page));
      params.set('pageSize', String(nextFilters.pageSize));

      const response = await fetch(`${API_BASE}/videos?${params.toString()}`);
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || '加载素材库失败');
      }
      setVideosState(data);
      setNoteDrafts((current) => {
        const next = { ...current };
        for (const item of data.items || []) {
          if (next[item.id] == null) {
            next[item.id] = item.note || '';
          }
        }
        return next;
      });
    } catch (error) {
      setLibraryError(error.message);
    } finally {
      setLibraryLoading(false);
    }
  }, [libraryFilters]);

  useEffect(() => {
    loadTasks();
    loadVideos();
  }, [loadTasks, loadVideos]);

  useEffect(() => {
    loadVideos(libraryFilters);
  }, [libraryFilters, loadVideos]);

  useEffect(() => {
    if (!hasRunningTask) {
      if (pollingRef.current) {
        window.clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      return;
    }

    pollingRef.current = window.setInterval(() => {
      loadTasks();
      loadVideos();
    }, 3000);

    return () => {
      if (pollingRef.current) {
        window.clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [hasRunningTask, selectedTaskId, loadTasks, loadVideos]);

  async function handleCreateTask(event) {
    event.preventDefault();
    setCollectError('');

    const inputs = (collectForm.inputMode === 'single'
      ? [collectForm.singleInput]
      : collectForm.batchInput.split('\n')
    )
      .map((item) => item.trim())
      .filter(Boolean);

    if (!inputs.length) {
      setCollectError('请先输入至少一个采集项。');
      return;
    }

    setSubmittingTask(true);

    try {
      const response = await fetch(`${API_BASE}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: collectForm.inputMode === 'single' ? 'single' : 'batch',
          sourceType: collectForm.sourceType,
          inputs,
          minLikes: Number(collectForm.minLikes),
          recentLimit: Number(collectForm.recentLimit),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || '创建任务失败');
      }

      setSelectedTaskId(data.task.id);
      setTaskDetail({ task: data.task, sources: data.sources || [] });
      setActiveView('collect');
      await loadTasks(data.task.id);
      await loadVideos();
    } catch (error) {
      setCollectError(error.message);
    } finally {
      setSubmittingTask(false);
    }
  }

  async function handleSelectTask(taskId) {
    try {
      const response = await fetch(`${API_BASE}/tasks/${taskId}`);
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || '加载任务详情失败');
      }
      setSelectedTaskId(taskId);
      setTaskDetail(data);
    } catch (error) {
      setCollectError(error.message);
    }
  }

  async function handleVideoPatch(videoId, patch) {
    const response = await fetch(`${API_BASE}/videos/${videoId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || '更新失败');
    }

    setVideosState((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === videoId ? data.item : item)),
    }));
    setNoteDrafts((current) => ({ ...current, [videoId]: data.item.note || '' }));
  }

  async function handleToggleFavorite(video) {
    try {
      await handleVideoPatch(video.id, { isFavorited: !video.isFavorited });
    } catch (error) {
      setLibraryError(error.message);
    }
  }

  async function handleSaveNote(videoId) {
    try {
      await handleVideoPatch(videoId, { note: noteDrafts[videoId] || '' });
    } catch (error) {
      setLibraryError(error.message);
    }
  }

  async function handleExportCsv() {
    setLibraryError('');
    setExportResult(null);
    setExporting(true);

    try {
      const response = await fetch(`${API_BASE}/videos/export-file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: libraryFilters.sourceType,
          favorited: libraryFilters.favorited === 'all' ? undefined : libraryFilters.favorited,
          sort: libraryFilters.sort,
          order: libraryFilters.order,
          keyword: libraryFilters.keyword,
        }),
      });

      if (!response.ok) {
        let message = '导出 CSV 失败';
        try {
          const data = await response.json();
          message = data.error || message;
        } catch {
          // Keep generic error if body is not JSON.
        }
        throw new Error(message);
      }

      const data = await response.json();
      setExportResult(data);
    } catch (error) {
      setLibraryError(error.message || '导出 CSV 失败');
    } finally {
      setExporting(false);
    }
  }

  const selectedTask = taskDetail?.task;
  const selectedSources = taskDetail?.sources || [];

  return (
    <main className={styles.page}>
      <section className={styles.shell}>
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>TikTok Ops Workbench</p>
            <h1 className={styles.title}>爆款素材采集工作台</h1>
            <p className={styles.subtitle}>
              面向短视频运营的素材库。先抓关键词、标签、账号，再按点赞、时间、收藏和备注做人工筛选。
            </p>
          </div>
          <div className={styles.metrics}>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>素材总数</span>
              <strong>{videosState.pagination.total}</strong>
            </div>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>任务数</span>
              <strong>{tasks.length}</strong>
            </div>
            <div className={styles.metricCard}>
              <span className={styles.metricLabel}>运行中</span>
              <strong>{tasks.filter((task) => task.status === 'running').length}</strong>
            </div>
          </div>
        </header>

        <nav className={styles.tabs}>
          {[
            ['collect', '采集页'],
            ['library', '结果库'],
            ['tasks', '任务记录'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`${styles.tab} ${activeView === key ? styles.tabActive : ''}`}
              onClick={() => setActiveView(key)}
            >
              {label}
            </button>
          ))}
        </nav>

        {activeView === 'collect' && (
          <section className={styles.grid}>
            <form className={styles.panel} onSubmit={handleCreateTask}>
              <div className={styles.panelHeader}>
                <h2>创建采集任务</h2>
                <p>串行执行，结果自动入库并去重。</p>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.label}>采集来源</label>
                <div className={styles.segmented}>
                  {SOURCE_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`${styles.segment} ${collectForm.sourceType === option.value ? styles.segmentActive : ''}`}
                      onClick={() => setCollectForm((current) => ({ ...current, sourceType: option.value }))}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.label}>输入模式</label>
                <div className={styles.segmented}>
                  {[
                    ['single', '手动单次'],
                    ['batch', '文本批量'],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`${styles.segment} ${collectForm.inputMode === value ? styles.segmentActive : ''}`}
                      onClick={() => setCollectForm((current) => ({ ...current, inputMode: value }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {collectForm.inputMode === 'single' ? (
                <div className={styles.fieldGroup}>
                  <label className={styles.label}>输入内容</label>
                  <input
                    className={styles.input}
                    value={collectForm.singleInput}
                    onChange={(event) => setCollectForm((current) => ({ ...current, singleInput: event.target.value }))}
                    placeholder={
                      collectForm.sourceType === 'account'
                        ? '例如: skincarecreator'
                        : collectForm.sourceType === 'hashtag'
                          ? '例如: skincaretips'
                          : '例如: skincare hooks'
                    }
                  />
                </div>
              ) : (
                <div className={styles.fieldGroup}>
                  <label className={styles.label}>批量文本</label>
                  <textarea
                    className={styles.textarea}
                    value={collectForm.batchInput}
                    onChange={(event) => setCollectForm((current) => ({ ...current, batchInput: event.target.value }))}
                    placeholder={'每行一个输入项，例如:\nskincare hooks\nbeauty creator\nugc skincare'}
                  />
                </div>
              )}

              <div className={styles.inlineFields}>
                <div className={styles.fieldGroup}>
                  <label className={styles.label}>最低点赞数</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    className={styles.input}
                    value={collectForm.minLikes}
                    onChange={(event) => {
                      const value = event.target.value.replace(/\D/g, '');
                      setCollectForm((current) => ({ ...current, minLikes: value }));
                    }}
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.label}>最近抓取条数</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    className={styles.input}
                    value={collectForm.recentLimit}
                    onChange={(event) => {
                      const value = event.target.value.replace(/\D/g, '');
                      setCollectForm((current) => ({ ...current, recentLimit: value }));
                    }}
                  />
                </div>
              </div>

              {collectError && <div className={styles.error}>{collectError}</div>}

              <button type="submit" className={styles.primaryButton} disabled={submittingTask}>
                {submittingTask ? '正在创建任务...' : '开始采集'}
              </button>
            </form>

            <aside className={styles.panel}>
              <div className={styles.panelHeader}>
                <h2>当前任务</h2>
                <p>{selectedTask ? '查看任务进度和每个输入项状态。' : '创建任务后会在这里显示。'}</p>
              </div>

              {selectedTask ? (
                <>
                  <div className={styles.taskHero}>
                    <div>
                      <span className={styles.statusPill} data-status={selectedTask.status}>
                        {selectedTask.status}
                      </span>
                      <h3>{sourceLabel(selectedTask.sourceType)}采集任务</h3>
                    </div>
                    <div className={styles.taskStats}>
                      <span>{selectedTask.processedInputs}/{selectedTask.totalInputs} 已处理</span>
                      <span>{selectedTask.matchedVideos} 条命中</span>
                    </div>
                  </div>
                  <div className={styles.taskSourceList}>
                    {selectedSources.map((source) => (
                      <div key={source.id} className={styles.taskSourceCard}>
                        <div>
                          <strong>{source.sourceValue}</strong>
                          <p>{sourceLabel(source.sourceType)}</p>
                        </div>
                        <div className={styles.taskSourceMeta}>
                          <span className={styles.statusPill} data-status={source.status}>{source.status}</span>
                          <span>{source.resultCount} 条</span>
                        </div>
                        {source.errorMessage && <p className={styles.inlineError}>{source.errorMessage}</p>}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className={styles.emptyBox}>还没有选中的任务。</div>
              )}
            </aside>
          </section>
        )}

        {activeView === 'library' && (
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h2>结果库</h2>
              <p>筛选、收藏、写备注，并导出当前结果。</p>
            </div>

            <div className={styles.toolbar}>
              <select
                className={styles.select}
                value={libraryFilters.sourceType}
                onChange={(event) => setLibraryFilters((current) => ({ ...current, sourceType: event.target.value, page: 1 }))}
              >
                <option value="">全部来源</option>
                {SOURCE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>

              <select
                className={styles.select}
                value={libraryFilters.favorited}
                onChange={(event) => setLibraryFilters((current) => ({ ...current, favorited: event.target.value, page: 1 }))}
              >
                <option value="all">全部状态</option>
                <option value="true">只看收藏</option>
              </select>

              <select
                className={styles.select}
                value={libraryFilters.sort}
                onChange={(event) => setLibraryFilters((current) => ({ ...current, sort: event.target.value, page: 1 }))}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>

              <button
                type="button"
                className={styles.ghostButton}
                onClick={() => setLibraryFilters((current) => ({ ...current, order: current.order === 'desc' ? 'asc' : 'desc', page: 1 }))}
              >
                {libraryFilters.order === 'desc' ? '倒序' : '正序'}
              </button>

              <input
                className={styles.searchInput}
                value={libraryFilters.keyword}
                onChange={(event) => setLibraryFilters((current) => ({ ...current, keyword: event.target.value }))}
                placeholder="搜索文案、作者、标签"
              />

              <button
                type="button"
                className={styles.ghostButton}
                onClick={() => setLibraryFilters((current) => ({ ...current, page: 1 }))}
              >
                应用筛选
              </button>

              <div className={styles.viewSwitch}>
                <button
                  type="button"
                  className={`${styles.switchButton} ${viewMode === 'card' ? styles.switchButtonActive : ''}`}
                  onClick={() => setViewMode('card')}
                >
                  卡片
                </button>
                <button
                  type="button"
                  className={`${styles.switchButton} ${viewMode === 'table' ? styles.switchButtonActive : ''}`}
                  onClick={() => setViewMode('table')}
                >
                  表格
                </button>
              </div>

              <button
                type="button"
                className={styles.primaryButton}
                onClick={handleExportCsv}
                disabled={exporting}
              >
                {exporting ? '导出中...' : '导出 CSV'}
              </button>
            </div>

            {libraryError && <div className={styles.error}>{libraryError}</div>}
            {exportResult && (
              <div className={styles.success}>
                已导出 {exportResult.count} 条到：
                <br />
                {exportResult.filePath}
              </div>
            )}

            {libraryLoading ? (
              <div className={styles.emptyBox}>正在加载素材库...</div>
            ) : videosState.items.length === 0 ? (
              <div className={styles.emptyBox}>当前筛选条件下没有结果。</div>
            ) : viewMode === 'card' ? (
              <div className={styles.cardGrid}>
                {videosState.items.map((video) => (
                  <article key={video.id} className={styles.videoCard}>
                    <div className={styles.cardTop}>
                      <div>
                        <span className={styles.likesPill}>{formatNumber(video.likes)} likes</span>
                        <h3>{video.authorUsername ? `@${video.authorUsername}` : '未知作者'}</h3>
                      </div>
                      <button
                        type="button"
                        className={`${styles.favoriteButton} ${video.isFavorited ? styles.favoriteActive : ''}`}
                        onClick={() => handleToggleFavorite(video)}
                      >
                        {video.isFavorited ? '已收藏' : '收藏'}
                      </button>
                    </div>

                    <p className={styles.description}>{video.description || '无文案'}</p>

                    <div className={styles.metaList}>
                      <span>发布时间 {formatDate(video.publishedAt)}</span>
                      <span>最近采集 {formatDate(video.lastCollectedAt)}</span>
                    </div>

                    <div className={styles.tagRow}>
                      {video.hashtags.length ? video.hashtags.map((tag) => (
                        <span key={tag} className={styles.tag}>{tag}</span>
                      )) : <span className={styles.tagMuted}>无标签</span>}
                    </div>

                    <div className={styles.sourceRow}>
                      {video.sources.map((source, index) => (
                        <span key={`${source.sourceType}-${source.sourceValue}-${index}`} className={styles.sourceChip}>
                          {sourceLabel(source.sourceType)} · {source.sourceValue}
                        </span>
                      ))}
                    </div>

                    <textarea
                      className={styles.noteArea}
                      value={noteDrafts[video.id] ?? video.note}
                      onChange={(event) => setNoteDrafts((current) => ({ ...current, [video.id]: event.target.value }))}
                      placeholder="添加备注，例如：适合模仿前3秒钩子"
                    />

                    <div className={styles.cardActions}>
                      <button type="button" className={styles.ghostButton} onClick={() => handleSaveNote(video.id)}>
                        保存备注
                      </button>
                      <a className={styles.linkButton} href={video.url} target="_blank" rel="noreferrer">
                        打开 TikTok
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>作者</th>
                      <th>文案</th>
                      <th>点赞</th>
                      <th>发布时间</th>
                      <th>来源</th>
                      <th>收藏</th>
                      <th>备注</th>
                      <th>链接</th>
                    </tr>
                  </thead>
                  <tbody>
                    {videosState.items.map((video) => (
                      <tr key={video.id}>
                        <td>@{video.authorUsername || '—'}</td>
                        <td className={styles.tableText}>{video.description || '无文案'}</td>
                        <td>{formatNumber(video.likes)}</td>
                        <td>{formatDate(video.publishedAt)}</td>
                        <td className={styles.tableText}>
                          {video.sources.map((source) => `${sourceLabel(source.sourceType)}:${source.sourceValue}`).join(' / ')}
                        </td>
                        <td>
                          <button type="button" className={styles.ghostButton} onClick={() => handleToggleFavorite(video)}>
                            {video.isFavorited ? '取消' : '收藏'}
                          </button>
                        </td>
                        <td>
                          <textarea
                            className={styles.tableNote}
                            value={noteDrafts[video.id] ?? video.note}
                            onChange={(event) => setNoteDrafts((current) => ({ ...current, [video.id]: event.target.value }))}
                          />
                          <button type="button" className={styles.miniButton} onClick={() => handleSaveNote(video.id)}>
                            保存
                          </button>
                        </td>
                        <td>
                          <a className={styles.linkButton} href={video.url} target="_blank" rel="noreferrer">
                            打开
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className={styles.pagination}>
              <button
                type="button"
                className={styles.ghostButton}
                disabled={libraryFilters.page <= 1}
                onClick={() => setLibraryFilters((current) => ({ ...current, page: current.page - 1 }))}
              >
                上一页
              </button>
              <span>
                第 {videosState.pagination.page} 页 / 共 {Math.max(1, Math.ceil(videosState.pagination.total / videosState.pagination.pageSize))} 页
              </span>
              <button
                type="button"
                className={styles.ghostButton}
                disabled={videosState.pagination.page * videosState.pagination.pageSize >= videosState.pagination.total}
                onClick={() => setLibraryFilters((current) => ({ ...current, page: current.page + 1 }))}
              >
                下一页
              </button>
            </div>
          </section>
        )}

        {activeView === 'tasks' && (
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <h2>任务记录</h2>
              <p>查看历史任务、执行状态和命中数量。</p>
            </div>

            {tasksLoading ? (
              <div className={styles.emptyBox}>正在加载任务...</div>
            ) : tasks.length === 0 ? (
              <div className={styles.emptyBox}>还没有任务记录。</div>
            ) : (
              <div className={styles.taskList}>
                {tasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    className={`${styles.taskListItem} ${selectedTaskId === task.id ? styles.taskListItemActive : ''}`}
                    onClick={() => handleSelectTask(task.id)}
                  >
                    <div>
                      <strong>{sourceLabel(task.sourceType)} · {task.mode === 'batch' ? '批量' : '单次'}</strong>
                      <p>{formatDate(task.createdAt)}</p>
                    </div>
                    <div className={styles.taskListMeta}>
                      <span className={styles.statusPill} data-status={task.status}>{task.status}</span>
                      <span>{task.matchedVideos} 条命中</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </section>
    </main>
  );
}
