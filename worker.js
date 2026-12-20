import { createDecipheriv } from "node:crypto";

let cachedScClientId = "Hpp4j7peQTPimFlKMjTX3y3mK2946b7y";
let scClientIdFetchedAt = 0;

async function getSoundCloudClientId(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedScClientId && now - scClientIdFetchedAt < 3600 * 1000) {
    return cachedScClientId;
  }
  try {
    const page = await fetch("https://soundcloud.com", { signal: AbortSignal.timeout(2500) }).then((r) => r.text());
    const scripts = [...page.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
    for (const s of scripts.slice(-4)) {
      const js = await fetch(s, { signal: AbortSignal.timeout(2500) }).then((r) => r.text());
      const m = js.match(/client_id:"([a-zA-Z0-9]{32})"/);
      if (m && m[1]) {
        cachedScClientId = m[1];
        scClientIdFetchedAt = now;
        return cachedScClientId;
      }
    }
  } catch {}
  return cachedScClientId;
}

const norm = (s = "") =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function sanitizeTitle(str) {
  return (str || "")
    .replace(/[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g, " ")
    .replace(/\(.*?\)/g, "")
    .replace(/\[.*?\]/g, "")
    .replace(/feat\..*$/i, "")
    .replace(/ft\..*$/i, "")
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractArtistCandidates(artistStr) {
  if (!artistStr) return [];
  const normalized = artistStr.replace(/[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g, " ");
  const rawList = normalized
    .split(/[,&/]|feat\.|ft\.|x\s+/i)
    .map((a) => sanitizeTitle(a))
    .filter((a) => a.length > 1);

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

function isTitleMatch(candTitle, targetTitle) {
  if (!candTitle || !targetTitle) return false;
  const s = sanitizeTitle(candTitle).toLowerCase();
  const t = sanitizeTitle(targetTitle).toLowerCase();
  if (s === t) return true;
  if (s.includes(t) || t.includes(s)) return true;
  const sWords = s.split(" ").filter((w) => w.length > 2);
  const tWords = t.split(" ").filter((w) => w.length > 2);
  if (tWords.length === 0) return s === t;
  const common = sWords.filter((w) => tWords.includes(w));
  return common.length >= Math.min(2, tWords.length) && common.length / Math.max(tWords.length, 1) >= 0.6;
}

function isArtistMatch(candArtist, candidates) {
  if (!candidates || candidates.length === 0) return true;
  if (!candArtist) return false;
  const s = sanitizeTitle(candArtist).toLowerCase();
  for (const cand of candidates) {
    const c = cand.toLowerCase();
    if (!c) continue;
    if (s.includes(c) || c.includes(s)) return true;
    const sWords = s.split(" ").filter((w) => w.length > 2);
    const cWords = c.split(" ").filter((w) => w.length > 2);
    if (cWords.length > 0 && cWords.every((w) => sWords.includes(w))) return true;
  }
  return false;
}

const INDIAN_LANGUAGES = new Set([
  "hindi", "punjabi", "tamil", "telugu", "marathi", "gujarati",
  "bengali", "malayalam", "kannada", "bhojpuri", "odia", "assamese",
  "haryanvi", "rajasthani", "urdu",
]);

function isFakeCover(title, query) {
  if (!title) return false;
  const lower = title.toLowerCase();
  const qLower = (query || "").toLowerCase();
  const phraseMarkers = [
    "karaoke", "tribute", "originally performed by", "in the style of",
    "instrumental version", "cover version", "8-bit", "16-bit", "chiptune", "midi version",
    "slowed", "reverb", "nightcore", "sped up", "8d audio", "full album", "live at",
    "remix", "parody", "lofi", "lo-fi", "ao vivo", "acoustic", "acustico", "acústico",
    "unplugged", "mashup", "type beat", "reaction", "bass boosted", "chopped", "screwed",
    "guitar cover", "piano cover", "drum cover", "live session", "bootleg", "megamix",
    "club mix", "extended mix", "rework", "hindi version", "punjabi version", "bollywood",
  ];
  if (phraseMarkers.some((m) => lower.includes(m) && !qLower.includes(m))) {
    return true;
  }
  const wordMarkers = ["cover", "mix", "edit", "dj", "flip", "live", "hindi", "punjabi", "tamil", "telugu"];
  return wordMarkers.some((w) => {
    const re = new RegExp(`\\b${w}\\b`, "i");
    return re.test(lower) && !re.test(qLower);
  });
}

function isDurationCompatible(candidateDuration, expectedDuration) {
  const exp = Number(expectedDuration) || 0;
  const cand = Number(candidateDuration) || 0;
  if (exp <= 45 || cand <= 0) return true;
  const maxDelta = Math.max(15, exp * 0.12);
  return Math.abs(cand - exp) <= maxDelta;
}

function sameSong(title, artist, cand, expectedDuration = 0) {
  const t = norm(title);
  const a = norm(artist);
  const ct = norm(cand.title || "");
  const ca = norm(cand.user?.name || "");
  if (!t || !ct.includes(t) || !ca || !(ca.includes(a) || a.includes(ca))) return false;
  if (isFakeCover(cand.title || "", title)) return false;
  if (!isDurationCompatible(cand.duration, expectedDuration)) return false;
  return true;
}

function decryptSaavnMediaUrl(encryptedMediaUrl) {
  if (!encryptedMediaUrl) return "";
  try {
    const singleKey = Buffer.from("38346591", "utf8");
    const tripleKey = Buffer.concat([singleKey, singleKey, singleKey]);
    const decipher = createDecipheriv("des-ede3-ecb", tripleKey, null);
    decipher.setAutoPadding(true);
    let dec = decipher.update(encryptedMediaUrl, "base64", "utf8");
    dec += decipher.final("utf8");
    return dec.trim().replace("http:", "https:");
  } catch {
    return "";
  }
}

async function resolveJioSaavn(title, artist, quality = "high", expectedDuration = 0) {
  const cleanT = sanitizeTitle(title);
  if (!cleanT) return null;
  const candidates = extractArtistCandidates(artist);
  const bitrateSuffix = quality === "economy" ? "_96" : quality === "standard" ? "_160" : "_320";
  const q = candidates.length > 0 ? `${cleanT} ${candidates[0]}`.trim() : cleanT;

  try {
    const url = "https://www.jiosaavn.com/api.php?_format=json&_marker=0&api_version=4&ctx=web6dot0&__call=search.getResults&q=" + encodeURIComponent(q) + "&p=0&n=6";
    const resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(4000)
    });
    if (resp.ok) {
      const data = await resp.json();
      const results = data.results || [];
      for (const item of results) {
        const lang = String(item.language || item.more_info?.language || "").toLowerCase().trim();
        const queryLower = `${title} ${artist}`.toLowerCase();
        if (lang && INDIAN_LANGUAGES.has(lang) && !queryLower.includes(lang)) continue;

        if (!isTitleMatch(item.title, cleanT)) continue;
        if (isFakeCover(item.title, title)) continue;

        const itemArtist = item.more_info?.artistMap?.primary_artists?.[0]?.name || item.more_info?.music || item.subtitle || "";
        if (candidates.length > 0 && !isArtistMatch(itemArtist, candidates)) continue;

        const duration = Number(item.more_info?.duration) || 210;
        if (!isDurationCompatible(duration, expectedDuration)) continue;

        const enc = item.more_info?.encrypted_media_url;
        if (enc) {
          const raw = decryptSaavnMediaUrl(enc);
          if (raw && raw.includes("saavncdn.com")) {
            const streamUrl = raw.replace(/_\d+\.mp4$/, `${bitrateSuffix}.mp4`);
            return { kind: "audio", url: streamUrl, duration, source: "saavn-320" };
          }
        }
      }
    }
  } catch {}
  return null;
}

async function resolveAudius(title, artist, expectedDuration = 0) {
  try {
    const q = encodeURIComponent(`${artist} ${title}`.trim());
    const search = await fetch(`https://api.audius.co/v1/tracks/search?query=${q}&app_name=montanha-music`, {
      signal: AbortSignal.timeout(4000)
    });
    if (!search.ok) return null;
    const { data = [] } = await search.json();
    const hit = data.find((t) => t.is_streamable !== false && sameSong(title, artist, t, expectedDuration));
    if (!hit) return null;
    const stream = await fetch(`https://api.audius.co/v1/tracks/${hit.id}/stream?no_redirect=true&app_name=montanha-music`, {
      signal: AbortSignal.timeout(4000)
    });
    if (!stream.ok) return null;
    const { data: url } = await stream.json();
    return url ? { kind: "audio", url, duration: hit.duration || 210, source: "audius" } : null;
  } catch {
    return null;
  }
}

async function resolveSoundCloud(title, artist, expectedDuration = 0) {
  const cleanT = sanitizeTitle(title);
  if (!cleanT) return null;
  const candidates = extractArtistCandidates(artist);
  const q = `${candidates[0] || artist || ""} ${cleanT}`.trim();

  try {
    let clientId = await getSoundCloudClientId();
    let resp = await fetch(
      `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&limit=10&client_id=${clientId}`,
      { signal: AbortSignal.timeout(3500) }
    );
    if (resp.status === 401 || resp.status === 403) {
      clientId = await getSoundCloudClientId(true);
      resp = await fetch(
        `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&limit=10&client_id=${clientId}`,
        { signal: AbortSignal.timeout(3500) }
      );
    }
    if (!resp.ok) return null;
    const data = await resp.json();

    for (const item of data.collection || []) {
      if (item.policy !== "ALLOW" || !item.duration || item.duration < 60000 || item.duration > 600000) continue;
      if (isFakeCover(item.title, title)) continue;
      if (!isTitleMatch(item.title, cleanT)) continue;
      const itemDurSec = Math.round(item.duration / 1000);
      if (!isDurationCompatible(itemDurSec, expectedDuration)) continue;

      // Exige match do artista no canal/uploader ou publisher (nao apenas no titulo de um DJ)
      const artistHaystack = `${item.user?.username || ""} ${item.publisher_metadata?.artist || ""}`.trim();
      if (candidates.length > 0 && !isArtistMatch(artistHaystack, candidates)) continue;

      const transcodings = item.media?.transcodings || [];
      const prog = transcodings.find((x) => x.format?.protocol === "progressive");
      const hlsMp4 = transcodings.find((x) => x.format?.protocol === "hls" && x.format?.mime_type?.includes("mp4"));
      const hlsMp3 = transcodings.find((x) => x.format?.protocol === "hls" && x.format?.mime_type?.includes("mpeg"));
      const chosen = prog || hlsMp4 || hlsMp3 || transcodings[0];
      if (!chosen?.url) continue;

      const streamResp = await fetch(`${chosen.url}?client_id=${clientId}`, { signal: AbortSignal.timeout(3000) });
      if (!streamResp.ok) continue;
      const streamData = await streamResp.json();
      if (streamData?.url) {
        return {
          kind: "audio",
          url: streamData.url,
          duration: itemDurSec,
          source: chosen.format?.protocol === "progressive" ? "soundcloud-mp3" : "soundcloud-hls"
        };
      }
    }
  } catch {}
  return null;
}

function parseDurationText(text = "") {
  const parts = String(text).trim().split(":").map(Number);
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
        const vTitle = vr.title?.runs?.map((r) => r.text).join("") || "";
        const vChannel = vr.ownerText?.runs?.map((r) => r.text).join("") || "";
        const vDuration = parseDurationText(vr.lengthText?.simpleText || "");
        if (!vTitle || vDuration <= 0) continue;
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

  if (cleanT && !vTitleNorm.includes(cleanT) && !isTitleMatch(item.title, sanitizeTitle(title))) {
    return -1000;
  }
  if (isFakeCover(item.title, title)) return -1000;
  if (!isDurationCompatible(item.duration, expectedDuration)) return -1000;

  let score = 0;
  if (vTitleNorm === cleanT) score += 50;
  else if (vTitleNorm.includes(cleanT)) score += 30;

  const isTopic = item.channel.includes("- Topic") || vChannelNorm.endsWith("topic");
  if (isTopic) score += 80;
  if (artistCands.some((a) => a && (vChannelNorm.includes(a) || vTitleNorm.includes(a)))) score += 45;

  const lowerTitle = item.title.toLowerCase();
  if (lowerTitle.includes("official audio") || lowerTitle.includes("audio")) score += 30;
  if (lowerTitle.includes("official music video") || lowerTitle.includes("official video")) score -= 15;
  if (lowerTitle.includes("lyric")) score += 10;

  if (expectedDuration > 45 && item.duration > 0) {
    const diff = Math.abs(item.duration - expectedDuration);
    score += Math.max(0, 30 - diff);
  }
  return score;
}

async function resolveYouTube(title, artist, knownId, expectedDuration = 0) {
  const candidates = [];
  const hasMetadataQuery = Boolean(title && title.trim().length > 0);
  if (!hasMetadataQuery && knownId && /^[a-zA-Z0-9_-]{11}$/.test(knownId)) {
    candidates.push(knownId);
  }
  if (!title && !artist && candidates.length === 0) return null;

  if (candidates.length < 3 && (title || artist)) {
    const scoredMap = new Map();
    const queries = [`${artist} ${title} audio`.trim(), `${artist} ${title}`.trim()];
    for (const qText of queries) {
      try {
        const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(qText)}`;
        const ytResp = await fetch(ytSearchUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9"
          },
          signal: AbortSignal.timeout(4500)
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
    return { kind: "youtube", videoId: candidates[0], fallbackVideoIds: candidates.slice(1) };
  }
  return null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/stream") {
      const title = (url.searchParams.get("title") || url.searchParams.get("t") || "").trim();
      const artist = (url.searchParams.get("artist") || url.searchParams.get("a") || "").trim();
      const youtubeId = (url.searchParams.get("youtubeId") || url.searchParams.get("id") || "").replace(/^yt-/, "").split("&")[0].trim();
      const quality = (url.searchParams.get("quality") || "high").trim();
      const expectedDuration = Number(url.searchParams.get("duration")) || 0;

      const corsHeaders = {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cache-Control": "public, max-age=3600, s-maxage=3600"
      };

      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }

      // 1. Se a faixa ja possui youtubeId ancorado/verificado, respeita imediatamente
      if (youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(youtubeId)) {
        const ytAnchored = await resolveYouTube(title, artist, youtubeId, expectedDuration);
        const fallbacks = ytAnchored?.kind === "youtube"
          ? [ytAnchored.videoId, ...(ytAnchored.fallbackVideoIds || [])].filter((id) => id !== youtubeId)
          : [];
        return new Response(
          JSON.stringify({ kind: "youtube", videoId: youtubeId, fallbackVideoIds: fallbacks.slice(0, 5) }),
          { headers: corsHeaders }
        );
      }

      // 2. Prioridade #1: YouTube Oficial (- Topic / Official Audio) com duracao e artista verificados
      const ytRes = await resolveYouTube(title, artist, "", expectedDuration);
      if (ytRes) {
        return new Response(JSON.stringify(ytRes), { headers: corsHeaders });
      }

      // 3. Fallback estrito (JioSaavn sem idioma indiano, SoundCloud sem DJ/remix, Audius)
      if (title || artist) {
        const [saavnRes, scRes, audiusRes] = await Promise.allSettled([
          resolveJioSaavn(title, artist, quality, expectedDuration),
          resolveSoundCloud(title, artist, expectedDuration),
          resolveAudius(title, artist, expectedDuration)
        ]);

        const bestAudio =
          (saavnRes.status === "fulfilled" && saavnRes.value) ||
          (scRes.status === "fulfilled" && scRes.value) ||
          (audiusRes.status === "fulfilled" && audiusRes.value);

        if (bestAudio) {
          return new Response(JSON.stringify(bestAudio), { headers: corsHeaders });
        }
      }

      return new Response(JSON.stringify({ kind: "unavailable" }), { headers: corsHeaders });
    }

    if (url.pathname === "/api/search") {
      const corsHeaders = {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      };
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }

      const action = url.searchParams.get("action");
      const id = url.searchParams.get("id");
      const entityType = url.searchParams.get("entityType") || "album";

      if (action === "tracks" && id) {
        try {
          let fetchUrl = "";
          if (entityType === "album") fetchUrl = `https://api.deezer.com/album/${id}/tracks?limit=100`;
          else if (entityType === "playlist") fetchUrl = `https://api.deezer.com/playlist/${id}/tracks?limit=100`;
          else if (entityType === "artist") fetchUrl = `https://api.deezer.com/artist/${id}/top?limit=50`;

          if (!fetchUrl) {
            return new Response(JSON.stringify({ error: "entityType inválido" }), { status: 400, headers: corsHeaders });
          }

          const tracksResp = await fetch(fetchUrl, {
            headers: { "User-Agent": "Mozilla/5.0" },
            signal: AbortSignal.timeout(8000)
          });
          if (!tracksResp.ok) {
            return new Response(JSON.stringify({ error: "Falha ao buscar faixas" }), { status: tracksResp.status, headers: corsHeaders });
          }
          const data = await tracksResp.json();
          const songs = (data.data || []).map((t, idx) => ({
            id: `dz-${t.id || idx}`,
            name: t.title || t.name || "Música",
            artist: t.artist?.name || "Artista",
            album: t.album?.title || "",
            thumbnail: t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || t.album?.cover || "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=400&q=80",
            duration: t.duration || 210,
            audioUrl: ""
          }));
          return new Response(JSON.stringify({ songs }), { headers: corsHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: corsHeaders });
        }
      }

      const q = (url.searchParams.get("q") || "").trim();
      const type = url.searchParams.get("type") || "all";
      if (!q) {
        return new Response(JSON.stringify({ error: "Parâmetro q é obrigatório" }), { status: 400, headers: corsHeaders });
      }

      try {
        const fetchPromises = [];
        if (type === "all" || type === "track") {
          fetchPromises.push(
            fetch(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=25`, {
              headers: { "User-Agent": "Mozilla/5.0" },
              signal: AbortSignal.timeout(7000)
            })
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .then((data) => ({
                type: "songs",
                items: (data.data || []).map((t) => ({
                  id: `dz-${t.id}`,
                  name: t.title,
                  artist: t.artist?.name || "Artista",
                  album: t.album?.title || "",
                  thumbnail: t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium,
                  duration: t.duration || 210,
                  audioUrl: ""
                }))
              }))
              .catch(() => ({ type: "songs", items: [] }))
          );
        }
        if (type === "all" || type === "album") {
          fetchPromises.push(
            fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=15`, {
              headers: { "User-Agent": "Mozilla/5.0" },
              signal: AbortSignal.timeout(7000)
            })
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .then((data) => ({
                type: "albums",
                items: (data.data || []).map((a) => ({
                  id: `dz-alb-${a.id}`,
                  rawId: a.id,
                  name: a.title,
                  artist: a.artist?.name || "Artista",
                  cover: a.cover_xl || a.cover_big || a.cover_medium,
                  trackCount: a.nb_tracks || 0
                }))
              }))
              .catch(() => ({ type: "albums", items: [] }))
          );
        }
        if (type === "all" || type === "artist") {
          fetchPromises.push(
            fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(q)}&limit=12`, {
              headers: { "User-Agent": "Mozilla/5.0" },
              signal: AbortSignal.timeout(7000)
            })
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .then((data) => ({
                type: "artists",
                items: (data.data || []).map((art) => ({
                  id: `dz-art-${art.id}`,
                  rawId: art.id,
                  name: art.name,
                  image: art.picture_xl || art.picture_big || art.picture_medium,
                  nbAlbum: art.nb_album || 0,
                  nbFan: art.nb_fan || 0
                }))
              }))
              .catch(() => ({ type: "artists", items: [] }))
          );
        }
        if (type === "all" || type === "playlist") {
          fetchPromises.push(
            fetch(`https://api.deezer.com/search/playlist?q=${encodeURIComponent(q)}&limit=15`, {
              headers: { "User-Agent": "Mozilla/5.0" },
              signal: AbortSignal.timeout(7000)
            })
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .then((data) => ({
                type: "playlists",
                items: (data.data || []).map((p) => ({
                  id: `dz-pl-${p.id}`,
                  rawId: p.id,
                  name: p.title,
                  creator: p.creator?.name || "Deezer",
                  cover: p.picture_xl || p.picture_big || p.picture_medium,
                  trackCount: p.nb_tracks || 0
                }))
              }))
              .catch(() => ({ type: "playlists", items: [] }))
          );
        }

        const resultsArray = await Promise.all(fetchPromises);
        const responseData = { songs: [], albums: [], artists: [], playlists: [] };
        for (const resObj of resultsArray) {
          if (resObj.type && Array.isArray(resObj.items)) {
            responseData[resObj.type] = resObj.items;
          }
        }
        return new Response(JSON.stringify(responseData), { headers: corsHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: corsHeaders });
      }
    }

    if (url.pathname === "/api/youtube-search") {
      const q = (url.searchParams.get("q") || "").trim();
      const corsHeaders = {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      };

      if (!q) {
        return new Response(JSON.stringify({ results: [] }), { headers: corsHeaders });
      }

      try {
        const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
        const ytResp = await fetch(ytSearchUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9"
          },
          signal: AbortSignal.timeout(4500)
        });
        if (ytResp.ok) {
          const html = await ytResp.text();
          const renderers = extractYouTubeRenderers(html);
          const results = renderers
            .filter((item) => !isFakeCover(item.title, q))
            .slice(0, 10)
            .map((item) => ({ id: item.videoId, title: item.title, duration: item.duration }));
          return new Response(JSON.stringify({ results }), { headers: corsHeaders });
        }
      } catch {}

      return new Response(JSON.stringify({ results: [] }), { headers: corsHeaders });
    }

    return env.ASSETS.fetch(request);
  }
};
