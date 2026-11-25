# Friends & family watch viewer

Separate Vite app. Calls `get-party-watch-data` with plain `fetch` — **no**
Supabase client, so watch codes cannot be brute-forced against `watch_links`.

```bash
cd web-watch
cp .env.example .env   # set VITE_SUPABASE_URL
npm install
npm run dev            # http://localhost:5173
```

Open a link from Profile (`/?c=<watch-code>`), or paste the code on the entry
screen. Positions + SOS status poll every 8 seconds.
