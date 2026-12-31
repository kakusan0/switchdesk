(async () => {
  const $ = (id) => document.getElementById(id);

  try {
    const res = await fetch('/api/release', { cache: 'no-store' });
    const data = await res.json();

    if (!res.ok || !data.available) {
      $('version-badge').textContent = 'リリース準備中';
      $('status-text').textContent = '初回ビルド待機中';
      $('build-meta').textContent = 'GitHub Actions の初回ビルドが完了すると自動的に配信されます。';
      $('sha256-value').textContent = 'まだ公開リリースがありません';
      return;
    }

    const verLabel = data.tag || `v${data.version}`;
    $('version-badge').textContent = `最新版 ${verLabel}`;
    $('status-dot').classList.add('ok');
    $('status-text').textContent = '配信中（GitHub Releases 連動）';
    $('download-meta').textContent = `${verLabel} · ${data.sizeMiB} MiB`;
    $('spec-version').textContent = data.version;
    $('spec-size').textContent = `${data.sizeMiB} MiB (${Number(data.size).toLocaleString('ja-JP')} B)`;
    $('spec-date').textContent = data.builtAt ? data.builtAt.replace('T', ' ').replace('Z', ' UTC') : '—';
    $('spec-signed').textContent = data.signed ? 'RSA-3072 + SHA-256 署名済み' : '未署名';
    $('build-meta').textContent = `最新ビルド: ${verLabel}（${data.builtAt || ''}） · Cloudflare Workers 経由で高速配信`;
    $('sha256-value').textContent = data.sha256 || '—';

    if (data.githubReleaseUrl) $('release-link').href = data.githubReleaseUrl;
    if (data.repository) $('nav-github').href = data.repository;

    const copyBtn = $('copy-hash');
    if (data.sha256) {
      copyBtn.disabled = false;
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(data.sha256);
          const prev = copyBtn.textContent;
          copyBtn.textContent = 'コピーしました';
          setTimeout(() => { copyBtn.textContent = prev; }, 1800);
        } catch {
          copyBtn.textContent = 'コピーに失敗しました';
        }
      });
    }
  } catch {
    $('version-badge').textContent = '取得エラー';
    $('status-text').textContent = 'リリース情報を取得できませんでした';
    $('build-meta').textContent = 'しばらく経ってから再読み込みしてください。';
  }
})();
