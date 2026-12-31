export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const repo = env.GITHUB_REPO || 'kakusan0/switchdesk';
    const releaseBase = `https://github.com/${repo}/releases/latest/download`;

    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const secHeaders = {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    };

    // 1. Live release metadata for the download web UI
    if (url.pathname === '/api/release') {
      const upstream = await fetch(`${releaseBase}/latest.json`, {
        headers: { 'User-Agent': 'SwitchDesk-Web/1.0' },
        cf: { cacheTtl: 60, cacheEverything: true },
      });
      if (!upstream.ok) {
        return Response.json(
          { available: false, repository: `https://github.com/${repo}` },
          { status: 503, headers: { ...secHeaders, 'Cache-Control': 'no-store' } }
        );
      }
      const data = await upstream.json();
      return Response.json(
        {
          available: true,
          ...data,
          downloadUrl: `${url.origin}/SwitchDesk.exe`,
          githubReleaseUrl: `https://github.com/${repo}/releases/latest`,
        },
        { headers: { ...secHeaders, 'Cache-Control': 'public, max-age=60' } }
      );
    }

    // 2. Recent GitHub Releases (Changelog / Release Notes)
    if (url.pathname === '/api/releases') {
      const upstream = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=5`, {
        headers: {
          'User-Agent': 'SwitchDesk-Web/1.0',
          Accept: 'application/vnd.github+json',
        },
        cf: { cacheTtl: 120, cacheEverything: true },
      });
      if (!upstream.ok) {
        return Response.json(
          { releases: [] },
          { status: 200, headers: { ...secHeaders, 'Cache-Control': 'public, max-age=60' } }
        );
      }
      const raw = await upstream.json();
      const releases = (Array.isArray(raw) ? raw : []).map((r) => ({
        tag: r.tag_name,
        name: r.name || r.tag_name,
        publishedAt: r.published_at,
        url: r.html_url,
        body: r.body || '',
      }));
      return Response.json(
        { releases },
        { headers: { ...secHeaders, 'Cache-Control': 'public, max-age=120' } }
      );
    }

    // 3. Signed manifest for SwitchDesk.exe built-in auto-updater
    if (url.pathname === '/latest.signed') {
      const upstream = await fetch(`${releaseBase}/latest.signed`, {
        method: request.method,
        headers: { 'User-Agent': 'SwitchDesk-Updater/1.0' },
        cf: { cacheTtl: 60, cacheEverything: true },
      });
      if (!upstream.ok) {
        return new Response('Release manifest not available', { status: 503, headers: secHeaders });
      }
      return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: 200,
        headers: {
          ...secHeaders,
          'Content-Type': 'text/plain; charset=ascii',
          'Cache-Control': 'no-cache, no-store',
        },
      });
    }

    // 4. Stream SwitchDesk.exe directly from GitHub Releases latest
    if (url.pathname === '/SwitchDesk.exe') {
      const upstream = await fetch(`${releaseBase}/SwitchDesk.exe`, {
        method: request.method,
        headers: { 'User-Agent': 'SwitchDesk-Web/1.0' },
      });
      if (!upstream.ok) {
        return new Response('Binary not available yet', { status: 503, headers: secHeaders });
      }
      const headers = new Headers(secHeaders);
      headers.set('Content-Type', 'application/octet-stream');
      headers.set('Content-Disposition', 'attachment; filename="SwitchDesk.exe"');
      headers.set('Cache-Control', 'no-store');
      const len = upstream.headers.get('Content-Length');
      if (len) headers.set('Content-Length', len);
      return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: 200,
        headers,
      });
    }

    // 5. Static web assets
    const assetRes = await env.ASSETS.fetch(request);
    const headers = new Headers(assetRes.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"
    );
    return new Response(assetRes.body, {
      status: assetRes.status,
      headers,
    });
  },
};
