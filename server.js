'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const fetch = require('node-fetch');
const ytDlpExec = require('yt-dlp-exec');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Rate Limiting ────────────────────────────────────────────────────────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,                   // 10 requests per IP per window
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait 15 minutes before trying again.' },
});
app.use('/download', limiter);

// ─── URL Validator ────────────────────────────────────────────────────────────
function isTikTokUrl(url) {
  try {
    const { hostname } = new URL(url);
    return /(?:^|\.)tiktok\.com$/.test(hostname) ||
           /(?:^|\.)vm\.tiktok\.com$/.test(hostname);
  } catch {
    return false;
  }
}

// ─── POST /download ───────────────────────────────────────────────────────────
app.post('/download', async (req, res) => {
  const { url } = req.body;

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Please provide a valid URL.' });
  }

  if (!isTikTokUrl(url.trim())) {
    return res.status(400).json({ error: 'Invalid TikTok URL. Please paste a link from tiktok.com.' });
  }

  try {
    // Step 1: Ask yt-dlp to resolve only the direct CDN URL (no download, no disk I/O)
    const output = await ytDlpExec(url.trim(), {
      getUrl: true,
      noWarnings: true,
      noCallHome: true,
      preferFreeFormats: true,
      addHeader: [
        'referer:https://www.tiktok.com/',
        'user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      ],
      // Pick best watermark-free mp4 with audio merged, fall back to best available
      format: 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best',
      mergeOutputFormat: 'mp4',
    });

    // yt-dlp-exec returns stdout; may contain newlines if multiple URLs
    const directUrl = (typeof output === 'string' ? output : String(output)).trim().split('\n')[0];

    if (!directUrl || !directUrl.startsWith('http')) {
      return res.status(500).json({ error: 'Could not resolve a direct video URL. The video may be private or region-locked.' });
    }

    // Step 2: Fetch the CDN stream and pipe it straight to the client — zero disk writes
    const videoRes = await fetch(directUrl, {
      headers: {
        'Referer': 'https://www.tiktok.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      },
    });

    if (!videoRes.ok) {
      return res.status(502).json({ error: `TikTok CDN returned ${videoRes.status}. Try again later.` });
    }

    // Derive a clean filename from the URL or use a default
    const filename = 'tiktok_video.mp4';

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    // Forward Content-Length when available so the browser can show download progress
    const contentLength = videoRes.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);

    // Pipe the stream — memory stays flat regardless of video size
    videoRes.body.pipe(res);

    // Handle upstream abort
    videoRes.body.on('error', (err) => {
      console.error('[stream error]', err.message);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Stream interrupted. Please try again.' });
      } else {
        res.destroy();
      }
    });

  } catch (err) {
    console.error('[yt-dlp error]', err.message || err);
    const msg = err.message?.includes('private') || err.message?.includes('not available')
      ? 'This video is private or unavailable in your region.'
      : 'Failed to process the video. Ensure the URL is correct and the video is public.';
    return res.status(500).json({ error: msg });
  }
});

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 TikTok Downloader listening on port ${PORT}`);
});
