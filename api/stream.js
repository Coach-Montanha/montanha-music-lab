// api/stream.js — Vercel Serverless (Node 18+)
// Resolve cada faixa para UMA destas respostas:
//   { kind: 'audio',   url, duration, source }  -> tocar no <audio>
//   { kind: 'youtube', videoId, duration }       -> tocar no YouTubeAdapter oficial (IFrame API)
//   { kind: 'unavailable' }                      -> marcar como indisponível

// Dynamic crypto loader
let cryptoModule = null;

const AUDIUS_BASE = 'https://api.audius.co/v1';
const APP_NAME = 'montanha-music';

const norm = (s = '') =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function isFakeCover(title, query) {
  if (!title) return false;
  const lower = title.toLowerCase();
  const qLower = (query || '').toLowerCase();
  const badMarkers = [
    'karaoke', 'tribute', 'originally performed by', 'in the style of',
    'instrumental version', 'cover version', '8-bit', '16-bit', 'chiptune', 'midi version',
    'slowed', 'sped up', 'nightcore', '8d audio', 'reverb', 'remix', 'parody',
    'lofi', 'lo-fi', 'cover', 'live at', 'ao vivo', 'acoustic',
    'mashup', 'type beat', 'reaction', 'bass boosted', 'chopped', 'screwed',
    'guitar cover', 'piano cover', 'drum cover', 'live session'
  ];
  return badMarkers.some(m => lower.includes(m) && !qLower.includes(m));
}

function isDurationCompatible(candidateDuration, expectedDuration) {
  const exp = Number(expectedDuration) || 0;
  const cand = Number(candidateDuration) || 0;
  if (exp <= 45 || cand <= 0) return true;
  const maxDiff = Math.min(25, Math.max(12, exp * 0.15));
  return Math.abs(cand - exp) <= maxDiff;
}

function sameSong(title, artist, cand, expectedDuration = 0) {
  const t = norm(title);
  const a = norm(artist);
  const ct = norm(cand.title);
  const ca = norm(cand.user?.name);
  if (!t || !ct.includes(t) || !ca || !(ca.includes(a) || a.includes(ca))) return false;
  if (isFakeCover(cand.title, title)) return false;
  if (!isDurationCompatible(cand.duration, expectedDuration)) return false;
  return true;
}

function sanitizeTitle(str) {
  return (str || '')
    .replace(/[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g, ' ')
    .replace(/\(.*?\)/g, '')
    .replace(/\[.*?\]/g, '')
    .replace(/feat\..*$/i, '')
    .replace(/ft\..*$/i, '')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractArtistCandidates(artistStr) {
  if (!artistStr) return [];
  const normalized = artistStr.replace(/[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g, ' ');
  const rawList = normalized
    .split(/[,&/]|feat\.|ft\.|x\s+/i)
    .map(a => sanitizeTitle(a))
    .filter(a => a.length > 1);

  const candidates = [];
  const cleanedFull = sanitizeTitle(normalized);
  if (cleanedFull && !candidates.includes(cleanedFull)) {
    candidates.push(cleanedFull);
  }
  for (const a of rawList) {
    if (!candidates.includes(a)) candidates.push(a);
  }
  return candidates.length > 0 ? candidates : [normalized.trim()];
}

function isTitleMatch(saavnTitle, targetTitle) {
  if (!saavnTitle || !targetTitle) return false;
  const s = sanitizeTitle(saavnTitle).toLowerCase();
  const t = sanitizeTitle(targetTitle).toLowerCase();
  if (s === t) return true;
  if (s.includes(t) || t.includes(s)) return true;
  const sWords = s.split(' ').filter(w => w.length > 2);
  const tWords = t.split(' ').filter(w => w.length > 2);
  if (tWords.length === 0) return true;
  const common = sWords.filter(w => tWords.includes(w));
  return common.length >= Math.min(2, tWords.length);
}

function isArtistMatch(saavnArtist, candidates) {
  if (!candidates || candidates.length === 0) return true;
  if (!saavnArtist) return false;
  const s = sanitizeTitle(saavnArtist).toLowerCase();
  for (const cand of candidates) {
    const c = cand.toLowerCase();
    if (s.includes(c) || c.includes(s)) return true;
    const sWords = s.split(' ').filter(w => w.length > 2);
    const cWords = c.split(' ').filter(w => w.length > 2);
    if (cWords.some(w => sWords.includes(w))) return true;
  }
  return false;
}

// Descriptografia nativa de stream JioSaavn (3DES-ECB com chave '38346591' repetida 3x)
async function decryptSaavnMediaUrl(encryptedMediaUrl) {
  if (!encryptedMediaUrl) return '';
  try {
    if (!cryptoModule) {
      cryptoModule = await import('crypto');
    }
    const createDecipheriv = cryptoModule.createDecipheriv || cryptoModule.default?.createDecipheriv;
    if (!createDecipheriv) return '';
    const singleKey = Buffer.from('38346591', 'utf8');
    const tripleKey = Buffer.concat([singleKey, singleKey, singleKey]);
    const decipher = createDecipheriv('des-ede3-ecb', tripleKey, null);
    decipher.setAutoPadding(true);
    let dec = decipher.update(encryptedMediaUrl, 'base64', 'utf8');
    dec += decipher.final('utf8');
    return dec.trim().replace('http:', 'https:');
  } catch {
    return '';
  }
}

// ---------- Resolvedor 1: JioSaavn 320kbps MP4 Akamai (Zero CORS, Estúdio) ----------
async function resolveJioSaavn(title, artist, quality = 'high', expectedDuration = 0) {
  const cleanT = sanitizeTitle(title);
  const candidates = extractArtistCandidates(artist);
  const bitrateSuffix = quality === 'economy' ? '_96' : quality === 'standard' ? '_160' : '_320';

  const queries = [];
  if (candidates.length > 0) {
    queries.push(`${cleanT} ${candidates[0]}`.trim());
    if (candidates[1]) queries.push(`${cleanT} ${candidates[1]}`.trim());
  }
  queries.push(cleanT);

  for (const q of queries.slice(0, 3)) {
    try {
      const jioUrl = `https://www.jiosaavn.com/api.php?_format=json&_marker=0&api_version=4&ctx=web6dot0&__call=search.getResults&q=${encodeURIComponent(q)}&p=0&n=6`;
      const resp = await fetch(jioUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(4500)
      });
      if (resp.ok) {
        const data = await resp.json();
        const results = data.results || [];
        for (const item of results) {
          if (!isTitleMatch(item.title, cleanT)) continue;
          if (isFakeCover(item.title, title)) continue;

          const itemArtist = item.more_info?.artistMap?.primary_artists?.[0]?.name || item.more_info?.music || item.subtitle || '';
          if (candidates.length > 0 && !isArtistMatch(itemArtist, candidates)) continue;

          const duration = Number(item.more_info?.duration) || 210;
          if (!isDurationCompatible(duration, expectedDuration)) continue;

          const enc = item.more_info?.encrypted_media_url;
          if (enc) {
            const raw = await decryptSaavnMediaUrl(enc);
            if (raw && raw.includes('saavncdn.com')) {
              const streamUrl = raw.replace(/_\d+\.mp4$/, `${bitrateSuffix}.mp4`);
              return {
                kind: 'audio',
                url: streamUrl,
                duration,
                source: (quality === 'economy' ? 'saavn-96' : quality === 'standard' ? 'saavn-160' : 'saavn-320')
              };
            }
          }
        }
      }
    } catch {}
  }
  return null;
}

// ---------- Resolvedor 2: Audius (API aberta, MP3 completo) ----------
async function resolveAudius(title, artist, expectedDuration = 0) {
  try {
    const headers = process.env.AUDIUS_API_KEY
      ? { Authorization: `Bearer ${process.env.AUDIUS_API_KEY}` }
      : {};
    const q = encodeURIComponent(`${artist} ${title}`);

    const search = await fetch(`${AUDIUS_BASE}/tracks/search?query=${q}&app_name=${APP_NAME}`, {
      headers,
      signal: AbortSignal.timeout(4500)
    });
    if (!search.ok) return null;
    const { data = [] } = await search.json();

    const hit = data.find((t) => t.is_streamable !== false && sameSong(title, artist, t, expectedDuration));
    if (!hit) return null;

    const stream = await fetch(
      `${AUDIUS_BASE}/tracks/${hit.id}/stream?no_redirect=true&app_name=${APP_NAME}`,
      { headers, signal: AbortSignal.timeout(4500) }
    );
    if (!stream.ok) return null;
    const { data: url } = await stream.json();
    return url ? { kind: 'audio', url, duration: hit.duration || 210, source: 'audius' } : null;
  } catch {
    return null;
  }
}

function parseDurationText(text = '') {
  const parts = String(text).trim().split(':').map(Number);
  if (parts.some(Number.isNaN) || parts.length === 0 || parts.length > 3) return 0;
  return parts.reduce((acc, val) => acc * 60 + val, 0);
}

function extractYouTubeRenderers(html) {
  const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
  if (!match || !match[1]) return [];
  try {
    const data = JSON.parse(match[1]);
    const sections =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const results = [];
    for (const sec of sections) {
      for (const item of sec?.itemSectionRenderer?.contents || []) {
        const vr = item?.videoRenderer;
        if (!vr?.videoId || !/^[a-zA-Z0-9_-]{11}$/.test(vr.videoId)) continue;
        const vTitle = vr.title?.runs?.map((r) => r.text).join('') || '';
        const vChannel = vr.ownerText?.runs?.map((r) => r.text).join('') || '';
        const vDuration = parseDurationText(vr.lengthText?.simpleText || '');
        if (!vTitle || vDuration <= 0) continue; // ignora Shorts/Lives sem duração
        results.push({ videoId: vr.videoId, title: vTitle, channel: vChannel, duration: vDuration });
      }
    }
    return results;
  } catch {
    return [];
  }
}

function scoreYouTubeCandidate(item, title, artist, expectedDuration = 0) {
  const vTitleNorm = norm(item.title);
  const vChannelNorm = norm(item.channel);
  const cleanT = norm(sanitizeTitle(title));
  const artistCands = extractArtistCandidates(artist).map((a) => norm(a)).filter(Boolean);

  // Deve conter o título da música ou ter match forte nas palavras principais
  if (cleanT && !vTitleNorm.includes(cleanT) && !isTitleMatch(item.title, sanitizeTitle(title))) {
    return -1000;
  }
  if (isFakeCover(item.title, title)) return -1000;
  if (!isDurationCompatible(item.duration, expectedDuration)) return -1000;

  let score = 0;
  if (vTitleNorm === cleanT) score += 50;
  else if (vTitleNorm.includes(cleanT)) score += 30;

  // Canal oficial / Topic ("Eminem - Topic" ou canal com nome do artista)
  const isTopic = item.channel.includes('- Topic') || vChannelNorm.endsWith('topic');
  if (isTopic) score += 60;
  if (artistCands.some((a) => a && (vChannelNorm.includes(a) || vTitleNorm.includes(a)))) score += 35;

  // Preferir áudio oficial / Topic em vez de videoclipe VEVO (que tem intro/skit e bloqueia embed)
  const lowerTitle = item.title.toLowerCase();
  if (lowerTitle.includes('official audio') || lowerTitle.includes('audio')) score += 25;
  if (lowerTitle.includes('official music video') || lowerTitle.includes('official video')) score -= 15;
  if (lowerTitle.includes('lyric')) score += 10;

  // Bônus por proximidade de duração
  if (expectedDuration > 45 && item.duration > 0) {
    const diff = Math.abs(item.duration - expectedDuration);
    score += Math.max(0, 30 - diff);
  }
  return score;
}

// ---------- Resolvedor 3: YouTube (ID do vídeo + fallbacks para YouTubeAdapter oficial) ----------
async function resolveYouTube(title, artist, knownId, expectedDuration = 0) {
  const candidates = [];
  const hasMetadataQuery = Boolean(title && title.trim().length > 0);
  // Só usa knownId como primário se não houver título para ranquear; caso contrário fica como último fallback
  if (!hasMetadataQuery && knownId && /^[a-zA-Z0-9_-]{11}$/.test(knownId)) {
    candidates.push(knownId);
  }

  // Se houver YOUTUBE_API_KEY configurada, tenta primeiro a API oficial v3 (com videoEmbeddable=true)
  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
    try {
      const params = new URLSearchParams({
        part: 'snippet',
        type: 'video',
        videoEmbeddable: 'true',
        videoSyndicated: 'true',
        videoCategoryId: '10',
        maxResults: '5',
        q: `${artist} ${title} audio`,
        key,
      });
      const r = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
        signal: AbortSignal.timeout(3500)
      });
      if (r.ok) {
        const { items = [] } = await r.json();
        for (const it of items) {
          const vid = it?.id?.videoId;
          const vTitle = it?.snippet?.title || '';
          if (vid && !isFakeCover(vTitle, title) && !candidates.includes(vid)) {
            candidates.push(vid);
          }
        }
      }
    } catch {}
  }

  // Fallback resiliente sem API key: parseia videoRenderer de ytInitialData e ranqueia por título/canal/duração
  if (candidates.length < 3) {
    const scoredMap = new Map();
    const queries = [`${artist} ${title} audio`, `${artist} ${title}`];
    for (const qText of queries) {
      try {
        const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(qText)}`;
        const ytResp = await fetch(ytSearchUrl, {
          signal: AbortSignal.timeout(4500),
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9'
          }
        });

        if (ytResp.ok) {
          const html = await ytResp.text();
          const renderers = extractYouTubeRenderers(html);
          for (const item of renderers) {
            const score = scoreYouTubeCandidate(item, title, artist, expectedDuration);
            if (score > -500) {
              const prev = scoredMap.get(item.videoId);
              if (prev === undefined || score > prev) {
                scoredMap.set(item.videoId, score);
              }
            }
          }
        }
      } catch {}
      if (scoredMap.size >= 4) break;
    }

    const sortedIds = [...scoredMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([vid]) => vid);

    for (const vid of sortedIds) {
      if (!candidates.includes(vid) && candidates.length < 6) {
        candidates.push(vid);
      }
    }
  }

  if (hasMetadataQuery && knownId && /^[a-zA-Z0-9_-]{11}$/.test(knownId) && !candidates.includes(knownId) && candidates.length < 6) {
    candidates.push(knownId);
  }

  if (candidates.length > 0) {
    return {
      kind: 'youtube',
      videoId: candidates[0],
      fallbackVideoIds: candidates.slice(1)
    };
  }

  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const title = (req.query?.title || req.query?.t || '').trim();
  const artist = (req.query?.artist || req.query?.a || '').trim();
  const youtubeId = (req.query?.youtubeId || req.query?.id || '').replace(/^yt-/, '').split('&')[0].trim();
  const quality = (req.query?.quality || 'high').trim();
  const expectedDuration = Number(req.query?.duration) || 0;

  if (!title && !youtubeId) {
    return res.status(400).json({ kind: 'unavailable', error: 'title ou youtubeId são obrigatórios' });
  }

  const resolvers = [
    () => resolveJioSaavn(title, artist, quality, expectedDuration),
    () => resolveAudius(title, artist, expectedDuration),
    () => resolveYouTube(title, artist, youtubeId, expectedDuration),
  ];

  for (const resolve of resolvers) {
    try {
      const result = await resolve();
      if (result) {
        const ttl = result.kind === 'youtube' ? 604800 : 3600;
        res.setHeader('Cache-Control', `s-maxage=${ttl}, stale-while-revalidate=86400`);
        return res.status(200).json(result);
      }
    } catch (err) {
      console.warn('[stream] resolver falhou:', err?.message);
    }
  }

  res.setHeader('Cache-Control', 's-maxage=300');
  return res.status(200).json({ kind: 'unavailable' });
}
