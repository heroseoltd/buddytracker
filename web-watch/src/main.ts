/**
 * Friends & family watch viewer — plain fetch only, no Supabase client.
 *
 * Env (Vite):
 *   VITE_SUPABASE_URL=https://xxx.supabase.co
 *   VITE_WATCH_FUNCTION_PATH=/functions/v1/get-party-watch-data
 */

type WatchOk = {
  ok: true;
  partyName: string;
  positions: Array<{
    displayName: string;
    lat: number;
    lng: number;
    altitude: number | null;
    updatedAt: string;
  }>;
  sos: { active: true; createdAt: string; raiserName: string } | { active: false };
};

type WatchErr = { ok: false; error: string };

const POLL_MS = 8_000;

function functionUrl(): string {
  const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';
  const path =
    (import.meta.env.VITE_WATCH_FUNCTION_PATH as string | undefined) ??
    '/functions/v1/get-party-watch-data';
  return `${base}${path}`;
}

function ageLabel(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return 'just now';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}

async function fetchWatch(code: string): Promise<WatchOk | WatchErr> {
  const res = await fetch(functionUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const json = (await res.json()) as WatchOk | WatchErr;
  return json;
}

function renderShell(root: HTMLElement) {
  root.innerHTML = `
    <h1>Buddy Tracker</h1>
    <p class="strap">Read-only watch. Positions and SOS status only — nothing else from the trip.</p>
    <div id="main"></div>
    <p class="disclaimer">
      Buddy Tracker keeps a group aware of each other outdoors. It is not a substitute for a
      personal locator beacon or a satellite messenger, and it never contacts the emergency
      services for you.
    </p>
  `;
}

function renderEntry(main: HTMLElement, onSubmit: (code: string) => void) {
  main.innerHTML = `
    <div class="card">
      <label for="code">Watch code</label>
      <input id="code" autocomplete="off" spellcheck="false" placeholder="Paste the link code" />
      <button type="button" id="go">Open watch</button>
      <div class="error" id="err" hidden></div>
    </div>
  `;
  const input = main.querySelector('#code') as HTMLInputElement;
  const err = main.querySelector('#err') as HTMLElement;
  const go = main.querySelector('#go') as HTMLButtonElement;
  go.addEventListener('click', () => {
    err.hidden = true;
    const code = input.value.trim();
    if (code.length < 32) {
      err.hidden = false;
      err.textContent = 'That code looks too short.';
      return;
    }
    onSubmit(code);
  });
}

function renderWatch(main: HTMLElement, data: WatchOk, code: string, onRefresh: () => void) {
  const sosHtml = data.sos.active
    ? `<div class="card sos"><strong>SOS</strong> — ${data.sos.raiserName} raised an alarm ${ageLabel(data.sos.createdAt)}.</div>`
    : '';

  const people =
    data.positions.length === 0
      ? `<p class="meta">Nobody is sharing a position right now.</p>`
      : data.positions
          .map(
            (p) => `
        <div class="person">
          <div>
            <div class="name">${escapeHtml(p.displayName)}</div>
            <div class="meta">Updated ${ageLabel(p.updatedAt)}</div>
          </div>
          <div class="coords">
            ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}
            ${p.altitude != null ? `<div class="meta">${Math.round(p.altitude)}m</div>` : ''}
          </div>
        </div>`
          )
          .join('');

  main.innerHTML = `
    ${sosHtml}
    <div class="card">
      <div class="name">${escapeHtml(data.partyName)}</div>
      <div class="meta">Watching · refreshes every ${POLL_MS / 1000}s</div>
      <div style="margin-top:0.75rem">${people}</div>
    </div>
    <button type="button" id="refresh">Refresh now</button>
    <button type="button" id="leave" style="background:#243041;margin-top:0.5rem">Enter a different code</button>
  `;
  (main.querySelector('#refresh') as HTMLButtonElement).onclick = () => onRefresh();
  (main.querySelector('#leave') as HTMLButtonElement).onclick = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('c');
    window.history.replaceState({}, '', url);
    boot();
  };
  void code;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let pollTimer: number | null = null;

function clearPoll() {
  if (pollTimer != null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function showWatch(code: string) {
  const root = document.querySelector('#app') as HTMLElement;
  renderShell(root);
  const main = root.querySelector('#main') as HTMLElement;
  main.innerHTML = `<div class="card"><p class="meta">Loading…</p></div>`;

  const load = async () => {
    if (!import.meta.env.VITE_SUPABASE_URL) {
      main.innerHTML = `<div class="card"><p class="error">Missing VITE_SUPABASE_URL in web-watch/.env</p></div>`;
      return;
    }
    try {
      const data = await fetchWatch(code);
      if (!data.ok) {
        main.innerHTML = `<div class="card"><p class="error">${
          data.error === 'rate_limited'
            ? 'Too many attempts. Wait a few minutes.'
            : 'That watch link is invalid, expired, or revoked.'
        }</p></div>
        <button type="button" id="back">Try another code</button>`;
        (main.querySelector('#back') as HTMLButtonElement).onclick = () => {
          clearPoll();
          const url = new URL(window.location.href);
          url.searchParams.delete('c');
          window.history.replaceState({}, '', url);
          boot();
        };
        clearPoll();
        return;
      }
      renderWatch(main, data, code, () => void load());
    } catch {
      main.innerHTML = `<div class="card"><p class="error">Could not reach the watch service.</p></div>`;
    }
  };

  clearPoll();
  await load();
  pollTimer = window.setInterval(() => void load(), POLL_MS);
}

function boot() {
  clearPoll();
  const root = document.querySelector('#app') as HTMLElement;
  renderShell(root);
  const main = root.querySelector('#main') as HTMLElement;
  const fromQuery = new URLSearchParams(window.location.search).get('c')?.trim() ?? '';
  if (fromQuery.length >= 32) {
    void showWatch(fromQuery);
    return;
  }
  renderEntry(main, (code) => {
    const url = new URL(window.location.href);
    url.searchParams.set('c', code);
    window.history.replaceState({}, '', url);
    void showWatch(code);
  });
}

boot();
