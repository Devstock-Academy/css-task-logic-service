# css-task-logic-service
Repository with css tasks logic. 

## API

- `GET /` returns `{"status":"ok"}` (health check, renders nothing).
- `POST /` with JSON `{ "html": "...", "targetUrl": "https://.../target.png" }` renders `html`
  at 333×266, compares it with the PNG at `targetUrl` and returns `{"result":"<0-100>"}`.
  Any failure returns `0`.

## Running locally

Requires Node 22 (`engines.node` in `package.json`).

```bash
npm install
npm start
```

The bundled Chromium (`@sparticuz/chromium`) only runs on Linux. On macOS or Windows point
`CHROME_EXECUTABLE_PATH` at an installed Chrome or Chromium, e.g. in `.env`:

```bash
CHROME_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
```

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5000` | Port for `npm start` (not used on Vercel). |
| `CHROME_EXECUTABLE_PATH` | unset | Local Chrome/Chromium instead of the bundled Linux Chromium. |
| `MAX_CONCURRENT_CHECKS` | `3` | Checks rendered at once per instance; lower it if the function runs out of memory. |

## Deployment

Vercel, Express framework preset (`vercel.json`): Vercel imports the app from `export default app`
in `app.js`, and `app.listen()` runs only outside Vercel. Function memory is set to 2 GB in
Project Settings → Functions.
