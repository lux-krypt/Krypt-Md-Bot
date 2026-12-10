'use strict';
/**
 * kryptMedia.js — client for the KRYPT MEDIA API (https://krypt-media-api.onrender.com).
 *
 * Contract VERIFIED against the live API (2026-12-11) and its own documentation page:
 *   POST /api/extract     {url}                        → 200 {platform, title, duration,
 *                                                          thumbnail, items:[{formats:[{id,type,label,ext,...}]}]}
 *                                                      → 502 {error:{code:'EXTRACTION_FAILED',...}}
 *   POST /api/jobs        {url, formatId, title:""}    → 202 {jobId, status:'queued'}
 *   GET  /api/jobs/:id                                 → {status:'queued'|'processing'|'done'|'error',
 *                                                          progress, stage, title, downloadUrl?}
 *   GET  downloadUrl (single-use; file is served once then deleted)
 *
 * Platforms (server-validated): YouTube, TikTok, Facebook, Instagram,
 * X/Twitter, Snapchat, Reddit, Pinterest, Vimeo, Dailymotion.
 * No API key. Render-hosted → expect cold starts (~30–60 s on first call).
 */
const axios = require('axios');

const API_BASE = (process.env.KRYPT_MEDIA_API || 'https://krypt-media-api.onrender.com').replace(/\/+$/, '');
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_MS = 8 * 60 * 1000;      // job wall-clock cap (Render jobs can be slow)
const REQUEST_TIMEOUT_MS = 120 * 1000;  // generous: covers cold start
const DOWNLOAD_TIMEOUT_MS = 180 * 1000;

const PLATFORM_DOMAINS = [
    ['youtube.com', 'youtu.be', 'music.youtube.com', 'youtube-nocookie.com'],
    ['tiktok.com'],
    ['facebook.com', 'fb.watch', 'fb.com'],
    ['instagram.com'],
    ['x.com', 'twitter.com', 't.co'],
    ['snapchat.com'],
    ['reddit.com', 'redd.it'],
    ['pinterest.com', 'pin.it'],
    ['vimeo.com'],
    ['dailymotion.com', 'dai.ly'],
];

function isSupportedUrl(raw) {
    let host;
    try { host = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw).hostname.toLowerCase().replace(/^www\./, ''); }
    catch { return false; }
    return PLATFORM_DOMAINS.some(group => group.some(d => host === d || host.endsWith('.' + d)));
}

function apiError(body, status) {
    const code = body && body.error && body.error.code;
    const msg = body && body.error && body.error.message;
    const err = new Error(msg || code || `HTTP ${status}`);
    err.code = code || `HTTP_${status}`;
    return err;
}

/** Step 1 — extract metadata + formats. */
async function extract(url) {
    const res = await axios.post(`${API_BASE}/api/extract`, { url },
        { timeout: REQUEST_TIMEOUT_MS, headers: { 'Content-Type': 'application/json' } });
    if (res.status !== 200 || !res.data || !Array.isArray(res.data.items)) {
        throw apiError(res.data, res.status);
    }
    return res.data;
}

/** Pick the best video format id from the extract response, else audio, else 'best'. */
function pickFormatId(extractData, preferAudio = false) {
    const formats = (extractData.items && extractData.items[0] && extractData.items[0].formats) || [];
    if (preferAudio) {
        const audio = formats.find(f => f.type === 'audio');
        if (audio && audio.id) return audio.id;
    }
    const video = formats.find(f => f.type === 'video');
    if (video && video.id) return video.id;
    const audio = formats.find(f => f.type === 'audio');
    if (audio && audio.id) return audio.id;
    return 'best';
}

/** Poll a job until done/error. Network hiccups are retried, real errors thrown. */
async function waitForJob(jobId, onProgress) {
    const deadline = Date.now() + POLL_MAX_MS;
    let misses = 0;
    while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
        let st;
        try {
            const res = await axios.get(`${API_BASE}/api/jobs/${jobId}`, { timeout: 60 * 1000 });
            st = res.data;
            misses = 0;
        } catch (err) {
            if (++misses > 5) throw new Error(`Job status unreachable: ${err.message}`);
            continue;
        }
        if (onProgress && st.progress != null) onProgress(st);
        if (st.status === 'done') return st;
        if (st.status === 'error') {
            const e = new Error((st.error && st.error.message) || 'Download job failed on the API side');
            e.code = 'JOB_FAILED';
            throw e;
        }
    }
    const e = new Error('Download timed out (job did not finish in time)');
    e.code = 'JOB_TIMEOUT';
    throw e;
}

/** Download the finished file. THE DOWNLOAD URL IS SINGLE-USE — buffer fully once. */
async function downloadJobFile(jobResult) {
    const dlPath = jobResult.downloadUrl || `/api/jobs/${jobResult.jobId}/download`;
    const url = dlPath.startsWith('http') ? dlPath : API_BASE + dlPath;
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: DOWNLOAD_TIMEOUT_MS,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
    });
    if (res.status !== 200) throw apiError(res.data, res.status);
    return { buffer: Buffer.from(res.data), headers: res.headers };
}

/**
 * Full flow: extract → job → poll → download.
 * Returns { buffer, info } where info carries title/platform/format metadata.
 */
async function downloadBest(url, { preferAudio = false, onProgress } = {}) {
    if (!isSupportedUrl(url)) {
        const e = new Error('This platform is not supported by the media API.');
        e.code = 'UNSUPPORTED_PLATFORM';
        throw e;
    }
    const info = await extract(url);
    const formatId = pickFormatId(info, preferAudio);
    const jobRes = await axios.post(`${API_BASE}/api/jobs`, { url, formatId, title: '' },
        { timeout: REQUEST_TIMEOUT_MS, headers: { 'Content-Type': 'application/json' } });
    if (jobRes.status !== 200 && jobRes.status !== 202) throw apiError(jobRes.data, jobRes.status);
    const jobId = jobRes.data && jobRes.data.jobId;
    if (!jobId) throw new Error('API did not return a jobId');
    const done = await waitForJob(jobId, onProgress);
    const file = await downloadJobFile(done);
    return {
        buffer: file.buffer,
        contentType: file.headers['content-type'] || null,
        filename: /filename="([^"]+)"/.exec(file.headers['content-disposition'] || '')?.[1] || null,
        info: {
            title: done.title || info.title || null,
            platform: info.platform || null,
            platformLabel: info.platformLabel || null,
            duration: info.duration ?? null,
            thumbnail: info.thumbnail || null,
            formatId,
        },
    };
}

module.exports = { API_BASE, isSupportedUrl, extract, downloadBest, pickFormatId };
