// /api/sync — sincronização de playlists no Supabase Storage.
//
// Segurança (correção dos achados críticos C1 e C3 da auditoria de 2026-12-05):
// - Exige o JWT do Supabase Auth (Authorization: Bearer <access_token>). O
//   `sub` do token, validado na Auth API do Supabase, é o ÚNICO identificador
//   usado: cada usuário só lê e só escreve o próprio arquivo <userId>.json.
// - A service_role vem SOMENTE da variável de ambiente
//   SUPABASE_SERVICE_ROLE_KEY e nunca aparece em claro no código. Sem ela,
//   a rota responde 503 — o sync fica indisponível, nunca inseguro.
// - Não existe mais canonicalização por e-mail nem lista fixa de UUIDs: um
//   e-mail contendo "alberto"/"coachmontanha" não dá acesso à biblioteca de
//   ninguém, e não há espelhamento entre aparelhos de terceiros.
// - Não há mais leitura via URL pública do bucket: o acesso ao Storage é
//   feito com a service_role (endpoint autenticado).
//
// Manual do operador: configure SUPABASE_SERVICE_ROLE_KEY (valor NOVO,
// gerado após revogar a chave vazada) nas variáveis de ambiente da Vercel.
// Até lá, esta rota responde 503 e o app segue funcionando offline/local.

const SUPABASE_URL = 'https://muryznvaxzszcffrbxpv.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

function storageHeaders() {
  return {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
  };
}

// Valida o JWT do usuário na Auth API do Supabase e devolve o `sub` dele.
// Qualquer token inválido/expirado/ausente devolve null.
async function getAuthenticatedUserId(req) {
  const authHeader = req.headers?.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const accessToken = match[1].trim();
  if (!accessToken) return null;

  try {
    const authResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!authResp.ok) return null;
    const user = await authResp.json();
    return typeof user?.id === 'string' && user.id ? user.id : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Sem a chave do servidor, o sync fica indisponível — nunca inseguro.
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ error: 'Sincronização indisponível no momento.' });
  }

  // Autenticação obrigatória em GET e POST.
  const userId = await getAuthenticatedUserId(req);
  if (!userId) {
    return res.status(401).json({ error: 'É necessário estar autenticado para sincronizar playlists.' });
  }

  // Se o cliente informar um userId, ele precisa ser o dono do token.
  const requestedUserId = req.query?.userId || req.body?.userId;
  if (requestedUserId && requestedUserId !== userId) {
    return res.status(403).json({ error: 'Você só pode sincronizar a sua própria biblioteca.' });
  }

  // GET: Recupera as playlists da nuvem (somente as do usuário autenticado).
  if (req.method === 'GET') {
    try {
      const storageResp = await fetch(
        `${SUPABASE_URL}/storage/v1/object/music-playlists/${userId}.json?t=${Date.now()}`,
        { headers: { apikey: SUPABASE_SERVICE_ROLE_KEY } }
      );
      if (storageResp.ok) {
        const sData = await storageResp.json();
        if (Array.isArray(sData?.playlists)) {
          return res.status(200).json({
            playlists: sData.playlists,
            synced_at: sData.synced_at,
            unavailable_songs: Array.isArray(sData.unavailable_songs) ? sData.unavailable_songs : [],
            verified_songs: Array.isArray(sData.verified_songs) ? sData.verified_songs : [],
            userId,
          });
        }
      }

      return res.status(200).json({ playlists: [], synced_at: null, userId });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // POST: Salva as playlists na nuvem (somente as do usuário autenticado).
  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      const playlists = body.playlists || [];
      const unavailableSongs = Array.isArray(body.unavailable_songs) ? body.unavailable_songs : [];
      const verifiedSongs = Array.isArray(body.verified_songs) ? body.verified_songs : [];

      if (!Array.isArray(playlists)) {
        return res.status(400).json({ error: 'Playlists deve ser um array' });
      }

      const syncedAt = new Date().toISOString();
      const payload = JSON.stringify({
        playlists,
        unavailable_songs: unavailableSongs,
        verified_songs: verifiedSongs,
        synced_at: syncedAt,
        updated_by: userId,
      });

      const uploadResp = await fetch(`${SUPABASE_URL}/storage/v1/object/music-playlists/${userId}.json`, {
        method: 'POST',
        headers: {
          ...storageHeaders(),
          'Content-Type': 'application/json',
          'x-upsert': 'true',
        },
        body: payload,
      });

      if (!uploadResp.ok) {
        return res.status(502).json({ error: 'Não foi possível salvar as playlists na nuvem.' });
      }

      return res.status(200).json({
        success: true,
        userId,
        count: playlists.length,
        synced_at: syncedAt,
      });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
}
