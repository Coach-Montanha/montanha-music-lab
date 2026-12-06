const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://muryznvaxzszcffrbxpv.supabase.co';

const DEFAULT_ALBERTO_ID = '3f954063-c246-4989-8f48-dc84a12f5be3';

// Conjunto de UUIDs e perfis vinculados ao ecossistema do Alberto (PC, Motorola, Redmi, Hotmail)
const ALBERTO_ALIAS_IDS = new Set([
  DEFAULT_ALBERTO_ID,
  '4541d773-99e4-4eda-9ff3-69c44a491764', // Notebook / PC Edge
  '08fd3ca5-dc9a-4363-be88-9847c648cd6c', // Celular Motorola Chrome
  'd6e21a10-65dc-426b-a61e-62a03fe871d2', // Celular Redmi PWA
  'c4c3571d-883f-4164-91e4-3f20cc8666fa'  // albertosarly@hotmail.com
]);

function resolveCanonicalUserId(userId, email) {
  if (userId && ALBERTO_ALIAS_IDS.has(userId)) return DEFAULT_ALBERTO_ID;
  if (email) {
    const em = email.toLowerCase().trim();
    if (em.includes('alberto') || em.includes('coachmontanha')) {
      return DEFAULT_ALBERTO_ID;
    }
  }
  return userId || null;
}

function isAllowedOrigin(origin = '') {
  if (!origin) return false;
  return (
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/i.test(origin)
  );
}

function buildSupabaseServiceHeaders(serviceKey, extra = {}) {
  const headers = { apikey: serviceKey, ...extra };
  if (serviceKey && !serviceKey.startsWith('sb_secret_') && !serviceKey.startsWith('sb_publishable_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
}

async function verifySupabaseJwt(authHeader, serviceRoleKey) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${token}`
      },
      signal: AbortSignal.timeout(5000)
    });
    if (!resp.ok) return null;
    const user = await resp.json();
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  const origin = req.headers?.origin || '';
  if (isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: 'Configuração de servidor ausente (SUPABASE_SERVICE_ROLE_KEY).' });
  }

  // Autenticação obrigatória via JWT Supabase (bloqueia acesso não autenticado / IDOR)
  const verifiedUser = await verifySupabaseJwt(req.headers?.authorization || '', SUPABASE_SERVICE_ROLE_KEY);
  if (!verifiedUser) {
    return res.status(401).json({ error: 'Token de autenticação ausente ou inválido.' });
  }

  const rawUserId = verifiedUser.id;
  const canonicalUserId = resolveCanonicalUserId(verifiedUser.id, verifiedUser.email);

  // GET: Recupera playlists da nuvem
  if (req.method === 'GET') {
    if (!canonicalUserId) {
      return res.status(200).json({ playlists: [], message: 'Nenhum perfil especificado' });
    }

    try {
      // 1. Tenta buscar do Storage canônico (${canonicalUserId}.json)
      const storageResp = await fetch(
        `${SUPABASE_URL}/storage/v1/object/authenticated/music-playlists/${canonicalUserId}.json?t=${Date.now()}`,
        {
          headers: buildSupabaseServiceHeaders(SUPABASE_SERVICE_ROLE_KEY)
        }
      );
      if (storageResp.ok) {
        const sData = await storageResp.json();
        if (Array.isArray(sData?.playlists)) {
          return res.status(200).json({
            playlists: sData.playlists,
            synced_at: sData.synced_at,
            unavailable_songs: Array.isArray(sData.unavailable_songs) ? sData.unavailable_songs : [],
            verified_songs: Array.isArray(sData.verified_songs) ? sData.verified_songs : [],
            canonicalUserId
          });
        }
      }

      // 2. Se for Alberto e ainda não estiver no arquivo canônico, tenta fallback nos aliases
      if (canonicalUserId === DEFAULT_ALBERTO_ID) {
        for (const aliasId of ALBERTO_ALIAS_IDS) {
          const aliasResp = await fetch(
            `${SUPABASE_URL}/storage/v1/object/authenticated/music-playlists/${aliasId}.json?t=${Date.now()}`,
            {
              headers: buildSupabaseServiceHeaders(SUPABASE_SERVICE_ROLE_KEY)
            }
          );
          if (aliasResp.ok) {
            const aData = await aliasResp.json();
            if (Array.isArray(aData?.playlists) && aData.playlists.length > 0) {
              return res.status(200).json({
                playlists: aData.playlists,
                synced_at: aData.synced_at,
                unavailable_songs: Array.isArray(aData.unavailable_songs) ? aData.unavailable_songs : [],
                verified_songs: Array.isArray(aData.verified_songs) ? aData.verified_songs : [],
                canonicalUserId
              });
            }
          }
        }
      }

      return res.status(200).json({ playlists: [], synced_at: null, canonicalUserId });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // POST: Salva playlists na nuvem de forma atômica e espelha para todos os aparelhos
  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      const playlists = body.playlists || [];
      const unavailableSongs = Array.isArray(body.unavailable_songs) ? body.unavailable_songs : [];
      const verifiedSongs = Array.isArray(body.verified_songs) ? body.verified_songs : [];

      if (!canonicalUserId) {
        return res.status(401).json({ error: 'É necessário estar autenticado para sincronizar playlists.' });
      }

      if (!Array.isArray(playlists)) {
        return res.status(400).json({ error: 'Playlists deve ser um array' });
      }

      const syncedAt = new Date().toISOString();

      // Se o usuário for Alberto, vamos salvar no canônico E espelhar em todos os aliases
      const targetIds = (canonicalUserId === DEFAULT_ALBERTO_ID)
        ? Array.from(ALBERTO_ALIAS_IDS)
        : [canonicalUserId];

      const payload = JSON.stringify({
        playlists,
        unavailable_songs: unavailableSongs,
        verified_songs: verifiedSongs,
        synced_at: syncedAt,
        updated_by: rawUserId || canonicalUserId
      });

      // Salva em paralelo para garantir propagação instantânea em todos os dispositivos
      await Promise.all(
        targetIds.map(async (tId) => {
          try {
            await fetch(`${SUPABASE_URL}/storage/v1/object/music-playlists/${tId}.json`, {
              method: 'POST',
              headers: buildSupabaseServiceHeaders(SUPABASE_SERVICE_ROLE_KEY, {
                'Content-Type': 'application/json',
                'x-upsert': 'true'
              }),
              body: payload
            });
          } catch (uploadErr) {
            console.error(`[Cloud Sync Mirror Err: ${tId}]`, uploadErr);
          }
        })
      );

      return res.status(200).json({
        success: true,
        canonicalUserId,
        count: playlists.length,
        synced_at: syncedAt
      });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
}
