# Strangerly BD

Anonymous stranger text chat for Bangladesh (18+). Optional same-district matching across all 64 districts — district name never shown to the partner, only a quiet "Same district" note. 9 PM Bangladesh Adda daily (BD time). Warning voices in standard Bengali. No names · No judgment · Leave anytime.
Made by Abdul Ahad.

**Live site:** https://strangerly-bd.onrender.com
**Demo:** https://github.com/abdulahad-studio/strangerly-demo

## What it does
- Real-time random matchmaking over WebSocket (no simulated partner)
- Optional intent matching (Just listen / Vent / Light adda / Deep talk — Vent pairs with Listen) and interest matching, with fallback to anyone after ~8 seconds
- Typing indicator, reactions, quote replies, Next stranger, auto re-queue when partner leaves
- Server-side contact masking: phone numbers (English and Bengali digits), URLs, emails, social handles
- Report & block (blocked users never re-match), hashed-IP rate limiting, message rate/length limits
- 18+ confirmation gate, mobile-first English UI
- Nothing is stored in a database. Reports keep only the last 10 masked messages in server memory (max 500 reports), lost on restart.

## Run locally
```bash
npm install
npm start
# open http://localhost:3000 in two browser windows
```

## Deploy on Render (free tier)
1. Push this folder to a GitHub repository (e.g. `strangerly`).
2. Go to render.com → sign up / log in with GitHub.
3. New → Web Service → connect the repository.
4. Render reads `render.yaml` automatically (free plan, `npm install`, `npm start`, health check `/health`). If asked manually: Runtime Node, Build `npm install`, Start `npm start`.
5. Create Web Service and wait for the first deploy. Your live URL will be like `https://strangerly.onrender.com`.
6. Test with two phones/browsers at the same time.

Notes:
- Free tier sleeps after ~15 minutes idle; first visit after sleep can take 30–50 seconds. Upgrade to a paid instance (about $7/month) to stop sleeping.
- Custom domain can be added later in Render → Settings → Custom Domains, no code change needed.
- `PORT` is provided by Render automatically; do not hardcode it.
