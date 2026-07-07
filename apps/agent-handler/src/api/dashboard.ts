export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>chatot-agent dashboard</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f7f8fa;
      --panel: #ffffff;
      --ink: #162033;
      --muted: #657084;
      --line: #d9dee8;
      --accent: #0f766e;
      --accent-2: #7c3aed;
      --bad: #b42318;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font: 14px/1.45 Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    header {
      display: flex;
      gap: 16px;
      align-items: center;
      justify-content: space-between;
      padding: 18px 24px;
      border-bottom: 1px solid var(--line);
      background: var(--panel);
      position: sticky;
      top: 0;
      z-index: 2;
    }
    h1 { margin: 0; font-size: 18px; letter-spacing: 0; }
    h2 { margin: 0 0 12px; font-size: 15px; letter-spacing: 0; }
    main { max-width: 1320px; margin: 0 auto; padding: 20px; display: grid; gap: 16px; }
    .grid { display: grid; grid-template-columns: 380px 1fr; gap: 16px; align-items: start; }
    section, .post {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 16px;
    }
    .stack { display: grid; gap: 12px; }
    .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .pill {
      display: inline-flex;
      align-items: center;
      min-height: 24px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: #f8fafc;
      color: var(--muted);
      font-size: 12px;
      white-space: nowrap;
    }
    .pill.ok { color: #047857; border-color: #a7f3d0; background: #ecfdf5; }
    .pill.warn { color: #92400e; border-color: #fde68a; background: #fffbeb; }
    .pill.bad { color: var(--bad); border-color: #fecaca; background: #fef2f2; }
    label { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
    input[type="text"], input[type="password"], textarea {
      width: 100%;
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 8px 10px;
      color: var(--ink);
      background: #fff;
    }
    input[type="text"], input[type="password"] { min-height: 36px; }
    textarea { min-height: 110px; resize: vertical; }
    label.check { display: flex; flex-direction: row; align-items: center; color: var(--ink); font-size: 13px; }
    button {
      min-height: 36px;
      border: 0;
      border-radius: 6px;
      padding: 8px 12px;
      background: var(--accent);
      color: #fff;
      font-weight: 650;
      cursor: pointer;
    }
    button.secondary { background: #334155; }
    button:disabled { opacity: 0.55; cursor: wait; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 8px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
    th { color: var(--muted); font-size: 12px; font-weight: 600; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
    pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    .muted { color: var(--muted); }
    .score { color: var(--accent-2); font-weight: 700; }
    .draft { border-left: 3px solid var(--accent); padding: 8px 10px; background: #f8fafc; border-radius: 4px; }
    a { color: #075985; }
    @media (max-width: 920px) {
      header { align-items: flex-start; flex-direction: column; }
      main { padding: 12px; }
      .grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>chatot-agent</h1>
      <div class="muted">X engagement reply workflow</div>
    </div>
    <div id="statusPills" class="row"></div>
  </header>
  <main>
    <div class="grid">
      <div class="stack">
        <section>
          <h2>Run</h2>
          <form id="runForm" class="stack">
            <label>Author or handle
              <input name="author" type="text" placeholder="balajis" />
            </label>
            <label>Run token
              <input name="runToken" type="password" autocomplete="off" />
            </label>
            <label>Single-post text
              <textarea name="demoPostText" placeholder="Paste X post text for a dry-run demo"></textarea>
            </label>
            <label>Single-post URL
              <input name="demoPostUrl" type="text" placeholder="https://x.com/handle/status/123" />
            </label>
            <label>Single-post handle
              <input name="demoPostAuthorHandle" type="text" placeholder="handle" />
            </label>
            <label class="check"><input name="dryRun" type="checkbox" checked /> Dry-run</label>
            <label class="check"><input name="force" type="checkbox" /> Force</label>
            <label class="check"><input name="backfill" type="checkbox" checked /> Backfill preview</label>
            <div class="row">
              <button id="runButton" type="submit">Run pipeline</button>
              <button class="secondary" id="refreshButton" type="button">Refresh</button>
            </div>
          </form>
        </section>
        <section>
          <h2>Config</h2>
          <div id="configPanel" class="stack"></div>
        </section>
        <section>
          <h2>Run History</h2>
          <div id="historyPanel"></div>
        </section>
      </div>
      <section>
        <h2>Current Run</h2>
        <div id="runPanel" class="stack muted">No run loaded.</div>
      </section>
    </div>
  </main>
  <script>
    const $ = (id) => document.getElementById(id);
    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[ch]));
    const pill = (text, cls = '') => '<span class="pill ' + cls + '">' + escapeHtml(text) + '</span>';
    let currentRun = null;

    function renderStatus(data) {
      const mode = data.mode ?? {};
      $('statusPills').innerHTML = [
        pill(mode.stateStore ?? 'state unknown', mode.stateStore === 'dynamodb' ? 'ok' : 'warn'),
        pill(mode.xSource ?? 'x source unknown'),
        pill(mode.draftMode ?? 'draft mode unknown', mode.draftMode === 'bedrock' ? 'ok' : 'warn'),
        pill(mode.liveArmed ? 'live armed' : 'dry-run default', mode.liveArmed ? 'bad' : 'ok')
      ].join('');
      const config = data.config ?? {};
      const settings = config.settings ?? {};
      const prompts = config.prompts ?? [];
      $('configPanel').innerHTML =
        '<div class="row">' +
          pill('authors ' + (config.authors?.length ?? 0)) +
          pill('prompts ' + prompts.length, prompts.length >= 6 ? 'ok' : 'warn') +
          pill('topK ' + settings.defaultTopK) +
          pill('article threshold ' + settings.articleSimilarityThreshold) +
        '</div>' +
        '<table><thead><tr><th>Prompt File</th><th>Label</th></tr></thead><tbody>' +
        prompts.map((p) => '<tr><td><code>' + escapeHtml(p.slot) + '</code></td><td>' + escapeHtml(p.label) + '</td></tr>').join('') +
        '</tbody></table>';
      renderHistory(data.runs ?? []);
      if (!currentRun && data.runs?.[0]) renderRun(data.runs[0]);
    }

    function renderHistory(runs) {
      if (!runs.length) {
        $('historyPanel').innerHTML = '<div class="muted">No persisted runs yet.</div>';
        return;
      }
      $('historyPanel').innerHTML = '<table><thead><tr><th>Run</th><th>Totals</th></tr></thead><tbody>' +
        runs.map((run) => '<tr><td><div class="row"><button class="secondary" type="button" data-run="' + escapeHtml(run.runKey) + '">Open</button><span>' + escapeHtml(run.startedAt) + '</span></div><code>' + escapeHtml(run.runKey) + '</code></td><td>' +
          escapeHtml(run.dryRun ? 'dry-run' : 'live') + '<br>' +
          escapeHtml((run.totals?.tasked ?? 0) + ' tasked, ' + (run.totals?.subtasksRendered ?? 0) + ' subtasks') +
        '</td></tr>').join('') + '</tbody></table>';
      document.querySelectorAll('[data-run]').forEach((button) => {
        button.addEventListener('click', async () => {
          const response = await fetch('/runs/' + encodeURIComponent(button.dataset.run));
          const data = await response.json();
          renderRun(data.run);
        });
      });
    }

    function renderRun(run) {
      currentRun = run;
      if (!run) return;
      const posts = run.posts ?? [];
      $('runPanel').innerHTML =
        '<div class="row">' +
          pill(run.dryRun ? 'dry-run' : 'live', run.dryRun ? 'ok' : 'bad') +
          pill('authors ' + (run.totals?.authorsPolled ?? 0)) +
          pill('new posts ' + (run.totals?.newPosts ?? 0)) +
          pill('tasked ' + (run.totals?.tasked ?? 0)) +
          pill('subtasks ' + (run.totals?.subtasksRendered ?? 0)) +
        '</div>' +
        posts.map(renderPost).join('') +
        ((run.warnings ?? []).length ? '<section><h2>Warnings</h2><pre>' + escapeHtml(run.warnings.join('\\n')) + '</pre></section>' : '');
    }

    function renderPost(post) {
      const asana = post.asana?.rendered;
      const trace = post.traceUrl
        ? '<a href="' + escapeHtml(post.traceUrl) + '" target="_blank" rel="noreferrer">trace</a>'
        : (post.traceId ? '<code>' + escapeHtml(post.traceId) + '</code>' : '');
      const matches = (post.matches ?? []).map((m) =>
        '<tr><td class="score">' + escapeHtml(Number(m.rawScore).toFixed(4)) + '</td><td>' + escapeHtml(m.title) + '<br><a href="' + escapeHtml(m.sourceUri) + '" target="_blank" rel="noreferrer">' + escapeHtml(m.sourceUri) + '</a></td></tr>'
      ).join('');
      const drafts = (asana?.subtasks ?? []).map((s) => {
        const composeOrReason = s.composeUrl
          ? '<a href="' + escapeHtml(s.composeUrl) + '" target="_blank" rel="noreferrer">compose</a>'
          : '<span class="muted">no compose link — ' + escapeHtml(s.isPlaceholder ? 'generation failed' : (s.validationIssues ?? []).join(', ') || 'invalid') + '</span>';
        return '<div class="draft"><strong>' + escapeHtml(s.promptLabel) + '</strong><br>' +
        escapeHtml(s.draftText) + '<br>' + composeOrReason + '</div>';
      }).join('');
      return '<div class="post stack">' +
        '<div class="row">' + pill('@' + post.authorHandle) + pill(post.status, post.status === 'failed' ? 'bad' : '') + (post.reason ? pill(post.reason, 'warn') : '') + '</div>' +
        '<div><a href="' + escapeHtml(post.sourceUri) + '" target="_blank" rel="noreferrer">' + escapeHtml(post.header) + '</a></div>' +
        (trace ? '<div class="muted">Trace ' + trace + '</div>' : '') +
        '<table><thead><tr><th>Raw Score</th><th>Match</th></tr></thead><tbody>' + matches + '</tbody></table>' +
        (asana ? '<div><strong>' + escapeHtml(asana.name) + '</strong><br><span class="muted">' + escapeHtml((asana.subtasks ?? []).length + ' approval subtasks') + '</span></div>' : '') +
        drafts +
      '</div>';
    }

    async function refresh() {
      const response = await fetch('/status');
      renderStatus(await response.json());
    }

    $('refreshButton').addEventListener('click', refresh);
    $('runForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      $('runButton').disabled = true;
      const form = new FormData(event.currentTarget);
      const demoPostText = String(form.get('demoPostText') ?? '').trim();
      const demoPostUrl = String(form.get('demoPostUrl') ?? '').trim();
      const demoPostAuthorHandle = String(form.get('demoPostAuthorHandle') ?? '').trim();
      const body = {
        author: String(form.get('author') ?? '').trim() || undefined,
        runToken: String(form.get('runToken') ?? '').trim() || undefined,
        demoPost: demoPostText ? {
          text: demoPostText,
          sourceUri: demoPostUrl || undefined,
          authorHandle: demoPostAuthorHandle || undefined
        } : undefined,
        dryRun: form.get('dryRun') === 'on',
        force: form.get('force') === 'on',
        backfill: form.get('backfill') === 'on'
      };
      try {
        const response = await fetch('/run', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await response.json();
        renderRun(data.run);
        await refresh();
      } finally {
        $('runButton').disabled = false;
      }
    });
    refresh().catch((error) => {
      $('runPanel').innerHTML = '<span class="pill bad">' + escapeHtml(error.message) + '</span>';
    });
  </script>
</body>
</html>`;
}
