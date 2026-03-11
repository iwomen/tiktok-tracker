import { chromium } from 'playwright';

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
];

let browser = null;

function randomUA() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

function sleep(min, max) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatCount(text) {
  if (!text) {
    return 0;
  }

  const raw = String(text).trim().toUpperCase();
  if (raw.endsWith('K')) {
    return Math.round(parseFloat(raw) * 1000);
  }
  if (raw.endsWith('M')) {
    return Math.round(parseFloat(raw) * 1000000);
  }
  if (raw.endsWith('B')) {
    return Math.round(parseFloat(raw) * 1000000000);
  }

  return parseInt(raw.replace(/[^0-9]/g, ''), 10) || 0;
}

function extractHashtags(text) {
  return Array.from(new Set((text.match(/#[\p{L}\p{N}_]+/gu) || []).map((tag) => tag.trim())));
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function decodeJsonString(value = '') {
  return value
    .replace(/\\"/g, '"')
    .replace(/\\u002F/g, '/')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003D/g, '=')
    .replace(/\\n/g, '\n');
}

function asArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  if (value && typeof value === 'object') {
    return Object.values(value);
  }

  return [];
}

function normalizeVideo(video) {
  if (!video?.url || !/\/video\/\d+/.test(video.url)) {
    return null;
  }

  return {
    id: video.id || video.videoId || video.url,
    videoId: video.videoId || '',
    url: video.url,
    description: video.description || '',
    authorUsername: video.authorUsername || '',
    publishedAt: video.publishedAt || new Date().toISOString(),
    likes: Number(video.likes || 0),
    hashtags: Array.from(
      new Set([...(video.hashtags || []), ...extractHashtags(video.description || '')])
    ),
  };
}

function dedupeVideos(videos) {
  const seen = new Set();
  const unique = [];

  for (const video of videos) {
    const normalized = normalizeVideo(video);
    if (!normalized || seen.has(normalized.url)) {
      continue;
    }
    seen.add(normalized.url);
    unique.push(normalized);
  }

  return unique;
}

function matchesAuthor(url, authorUsername) {
  if (!authorUsername) {
    return false;
  }

  const match = url.match(/@([^/]+)\/video\/\d+/);
  return match?.[1]?.toLowerCase() === authorUsername.replace(/^@/, '').toLowerCase();
}

async function getBrowser() {
  if (!browser) {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
  }

  return browser;
}

async function createContext() {
  const instance = await getBrowser();
  return instance.newContext({
    userAgent: randomUA(),
    viewport: { width: 1440, height: 1080 },
    locale: 'en-US',
  });
}

async function dismissConsent(page) {
  const candidates = [
    'button:has-text("Accept all")',
    'button:has-text("Allow all")',
    'button:has-text("Got it")',
  ];

  for (const selector of candidates) {
    try {
      const button = page.locator(selector).first();
      if (await button.isVisible({ timeout: 1000 })) {
        await button.click();
        await sleep(500, 1200);
        return;
      }
    } catch {
      continue;
    }
  }
}

function parseAPIItem(item) {
  const payload = item?.item || item;
  const id = payload?.id || payload?.video?.id || '';
  const username = payload?.author?.uniqueId || payload?.authorInfo?.uniqueId || '';
  const description = payload?.desc || payload?.descText || '';
  const hashtags = (payload?.challenges || [])
    .map((challenge) => challenge?.title)
    .filter(Boolean)
    .map((title) => `#${title}`);

  return normalizeVideo({
    id,
    videoId: id,
    url: `https://www.tiktok.com/@${username || 'unknown'}/video/${id}`,
    description,
    authorUsername: username,
    publishedAt: payload?.createTime
      ? new Date(payload.createTime * 1000).toISOString()
      : new Date().toISOString(),
    likes: payload?.stats?.diggCount || 0,
    hashtags,
  });
}

async function parseSearchDom(page) {
  const links = await page.locator('a[href*="/video/"]').evaluateAll((elements) => {
    return elements.slice(0, 80).map((element) => ({
      href: element.getAttribute('href'),
      text: element.getAttribute('title') || element.textContent || '',
    }));
  });

  return links
    .map((item) => {
      if (!item.href) {
        return null;
      }

      const match = item.href.match(/@([^/]+)\/video\/(\d+)/);
      if (!match) {
        return null;
      }

      return normalizeVideo({
        id: match[2],
        videoId: match[2],
        url: item.href.startsWith('http') ? item.href : `https://www.tiktok.com${item.href}`,
        description: item.text.trim(),
        authorUsername: match[1],
        likes: 0,
      });
    })
    .filter(Boolean);
}

function parseSearchPayload(payload) {
  const entries = asArray(payload?.data)
    .concat(asArray(payload?.itemList))
    .concat(asArray(payload?.item_list))
    .concat(asArray(payload?.data?.item_list));

  return entries
    .map((entry) => parseAPIItem(entry))
    .filter(Boolean);
}

function parseUserDetailFromHtml(html, username) {
  const data = extractEmbeddedJson(html);
  const userInfo = data?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo;

  if (!userInfo) {
    return [];
  }

  return asArray(userInfo.itemList)
    .map((entry) => parseAPIItem(entry))
    .filter((video) => video && (!username || video.authorUsername?.toLowerCase() === username.toLowerCase()));
}

async function collectSearchResponses(page, matcher) {
  const payloads = [];

  page.on('response', async (response) => {
    const url = response.url();
    if (!matcher(url)) {
      return;
    }

    try {
      const payload = await response.json();
      payloads.push({
        url,
        videos: parseSearchPayload(payload),
      });
    } catch {
      return;
    }
  });

  return payloads;
}

function bestPayloadVideos(payloads) {
  return payloads
    .sort((left, right) => right.videos.length - left.videos.length)[0]
    ?.videos || [];
}

async function scrapeSearch(query, mode, limit) {
  const context = await createContext();
  const page = await context.newPage();
  const payloads = await collectSearchResponses(
    page,
    (url) => url.includes('/api/search/general/full/') || url.includes('/api/search/item/full/')
  );

  const collected = [];

  try {
    const searchQuery = mode === 'hashtag'
      ? `#${query.replace(/^#/, '')}`
      : query;
    const url = `https://www.tiktok.com/search?q=${encodeURIComponent(searchQuery)}`;

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dismissConsent(page);
    await sleep(2500, 4000);

    const scrollTimes = Math.max(2, Math.ceil(limit / 8));
    for (let index = 0; index < scrollTimes; index += 1) {
      await page.evaluate(() => window.scrollBy(0, window.innerHeight * 1.8));
      await sleep(1500, 2500);
    }

    collected.push(...bestPayloadVideos(payloads));

    if (collected.length < 5) {
      const fallback = await parseSearchDom(page);
      collected.push(...fallback);
    }
  } finally {
    await page.close();
    await context.close();
  }

  return dedupeVideos(collected).slice(0, limit);
}

function extractEmbeddedJson(html) {
  const scriptPatterns = [
    /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">([\s\S]*?)<\/script>/,
    /<script id="SIGI_STATE" type="application\/json">([\s\S]*?)<\/script>/,
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  ];

  for (const pattern of scriptPatterns) {
    const match = html.match(pattern);
    if (!match?.[1]) {
      continue;
    }

    const parsed = safeJsonParse(match[1]);
    if (parsed) {
      return parsed;
    }
  }

  return null;
}

function findNestedVideos(value, collector = []) {
  if (!value || typeof value !== 'object') {
    return collector;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => findNestedVideos(item, collector));
    return collector;
  }

  if ((value.id || value.video?.id) && (value.stats?.diggCount != null || value.desc || value.descText)) {
    collector.push(value);
  }

  Object.values(value).forEach((item) => findNestedVideos(item, collector));
  return collector;
}

function extractVideoFromHtml(html, fallbackUrl) {
  const embedded = extractEmbeddedJson(html);
  if (embedded) {
    const items = findNestedVideos(embedded);
    if (items.length) {
      const parsed = parseAPIItem(items[0]);
      if (parsed) {
        return parsed;
      }
    }

    if (embedded?.description && embedded?.author?.identifier) {
      return normalizeVideo({
        id: embedded.identifier || fallbackUrl,
        videoId: embedded.identifier || '',
        url: fallbackUrl,
        description: embedded.description,
        authorUsername: embedded.author.identifier.replace('@', ''),
        publishedAt: embedded.uploadDate,
        likes: embedded.interactionStatistic?.userInteractionCount || 0,
      });
    }
  }

  const idMatch = html.match(/"id":"(\d{8,})"/);
  const usernameMatch = html.match(/"uniqueId":"([^"]+)"/);
  const descMatch = html.match(/"desc":"((?:\\.|[^"])*)"/);
  const likesMatch = html.match(/"diggCount":(\d+)/);
  const createdMatch = html.match(/"createTime":(\d+)/);

  const description = decodeJsonString(descMatch?.[1] || '');
  const username = usernameMatch?.[1] || '';
  const videoId = idMatch?.[1] || '';

  return normalizeVideo({
    id: videoId || fallbackUrl,
    videoId,
    url: fallbackUrl,
    description,
    authorUsername: username,
    publishedAt: createdMatch?.[1]
      ? new Date(Number(createdMatch[1]) * 1000).toISOString()
      : new Date().toISOString(),
    likes: likesMatch?.[1] ? Number(likesMatch[1]) : 0,
  });
}

async function collectAccountLinks(page, username, recentLimit) {
  const profileUrl = `https://www.tiktok.com/@${username.replace(/^@/, '')}`;
  await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await dismissConsent(page);
  await sleep(2000, 3000);

  const scrollTimes = Math.max(2, Math.ceil(recentLimit / 12));
  for (let index = 0; index < scrollTimes; index += 1) {
    await page.evaluate(() => window.scrollBy(0, window.innerHeight * 1.6));
    await sleep(1000, 1800);
  }

  const links = await page.locator('a[href*="/video/"]').evaluateAll((elements) => {
    return elements.map((element) => element.getAttribute('href')).filter(Boolean);
  });

  const uniqueLinks = Array.from(
    new Set(
      links
        .map((href) => (href.startsWith('http') ? href : `https://www.tiktok.com${href}`))
        .filter((href) => /\/video\/\d+/.test(href))
    )
  );

  return uniqueLinks.slice(0, recentLimit);
}

async function searchVideosByAuthor(username, limit) {
  const results = await scrapeSearch(username.replace(/^@/, ''), 'keyword', Math.max(limit * 2, 20));
  return results
    .filter((video) => video.authorUsername?.toLowerCase() === username.replace(/^@/, '').toLowerCase())
    .slice(0, limit);
}

async function scrapeVideoDetail(context, url) {
  const page = await context.newPage();

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dismissConsent(page);
    await sleep(1200, 2200);
    const html = await page.content();
    return extractVideoFromHtml(html, url);
  } catch {
    return null;
  } finally {
    await page.close();
  }
}

export async function scrapeByKeyword(query, limit = 20) {
  return scrapeSearch(query, 'keyword', limit);
}

export async function scrapeByHashtag(query, limit = 20) {
  return scrapeSearch(query, 'hashtag', limit);
}

export async function scrapeByAccount(username, recentLimit = 30) {
  const context = await createContext();
  const page = await context.newPage();
  const normalizedUsername = username.replace(/^@/, '').toLowerCase();

  try {
    const profileUrl = `https://www.tiktok.com/@${normalizedUsername}`;
    await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dismissConsent(page);
    await sleep(2500, 3500);

    const html = await page.content();
    const embeddedVideos = parseUserDetailFromHtml(html, normalizedUsername);
    if (embeddedVideos.length) {
      return dedupeVideos(embeddedVideos).slice(0, recentLimit);
    }

    const links = await collectAccountLinks(page, username, recentLimit);
    const results = [];

    for (const link of links) {
      const video = await scrapeVideoDetail(context, link);
      if (video && matchesAuthor(video.url, normalizedUsername)) {
        results.push(video);
      }
    }

    if (results.length) {
      return dedupeVideos(results).slice(0, recentLimit);
    }

    return searchVideosByAuthor(normalizedUsername, recentLimit);
  } finally {
    await page.close();
    await context.close();
  }
}

export async function closeBrowser() {
  if (browser) {
    await browser.close();
    browser = null;
  }
}

export { formatCount };
