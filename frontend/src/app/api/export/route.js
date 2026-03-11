const BACKEND_EXPORT_URL = 'http://localhost:3001/api/videos/export';

function buildBackendUrl(requestUrl) {
  const incomingUrl = new URL(requestUrl);
  const backendUrl = new URL(BACKEND_EXPORT_URL);

  incomingUrl.searchParams.forEach((value, key) => {
    backendUrl.searchParams.set(key, value);
  });

  return backendUrl;
}

function fallbackFilename() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `tiktok-library-${stamp}.csv`;
}

export async function GET(request) {
  const backendUrl = buildBackendUrl(request.url);
  const backendResponse = await fetch(backendUrl, {
    cache: 'no-store',
  });

  if (!backendResponse.ok) {
    const body = await backendResponse.text();
    return new Response(body, {
      status: backendResponse.status,
      headers: {
        'Content-Type': backendResponse.headers.get('Content-Type') || 'text/plain; charset=utf-8',
      },
    });
  }

  const csv = await backendResponse.text();
  const contentDisposition = backendResponse.headers.get('Content-Disposition')
    || `attachment; filename="${fallbackFilename()}"`;

  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': contentDisposition,
      'Cache-Control': 'no-store',
    },
  });
}
