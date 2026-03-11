function escapeCSV(value) {
  if (value == null) {
    return '';
  }

  const text = String(value);
  if (text.includes(',') || text.includes('"') || text.includes('\n')) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

export function generateCSV(videos) {
  const headers = [
    'URL',
    'Description',
    'Author Username',
    'Published At',
    'Likes',
    'Hashtags',
    'Sources',
    'Favorited',
    'Note',
    'First Collected At',
    'Last Collected At',
  ];

  const rows = videos.map((video) => {
    const hashtags = Array.isArray(video.hashtags) ? video.hashtags.join(' ') : '';
    const sources = Array.isArray(video.sources)
      ? video.sources.map((source) => `${source.sourceType}:${source.sourceValue}`).join(' | ')
      : '';

    return [
      video.url,
      video.description,
      video.authorUsername,
      video.publishedAt,
      video.likes,
      hashtags,
      sources,
      video.isFavorited ? 'Yes' : 'No',
      video.note,
      video.firstCollectedAt,
      video.lastCollectedAt,
    ].map(escapeCSV).join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}
