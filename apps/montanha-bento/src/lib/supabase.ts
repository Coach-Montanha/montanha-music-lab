import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://muryznvaxzszcffrbxpv.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im11cnl6bnZheHpzemNmZnJieHB2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0NDExNjksImV4cCI6MjEwMDAxNzE2OX0.RHa_GLUGiRTVBGGCPvOcoLH6rh4IhyNM7YJWeJvI4Uo';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: 'able-music-supabase-auth'
  }
});

/**
 * Smart Merge Bidirecional: Une bibliotecas locais e remotas com resolução determinística por timestamp,
 * garantindo que novas playlists criadas offline sejam somadas e faixas removidas sejam respeitadas.
 */
export function smartMergePlaylists(local: any[], remote: any[]): any[] {
  if (!Array.isArray(local) || local.length === 0) return remote || [];
  if (!Array.isArray(remote) || remote.length === 0) return local || [];

  const map = new Map<string, any>();

  // 1. Indexa remotas
  remote.forEach((p) => {
    if (p && p.id) {
      map.set(p.id, p);
    }
  });

  // 2. Mescla locais
  local.forEach((p) => {
    if (!p || !p.id) return;
    if (!map.has(p.id)) {
      // Nova playlist criada localmente
      map.set(p.id, p);
    } else {
      const remoteP = map.get(p.id);
      const localUpdated = Number(p.updatedAt) || 0;
      const remoteUpdated = Number(remoteP.updatedAt) || 0;

      if (localUpdated > remoteUpdated) {
        map.set(p.id, p);
      } else {
        map.set(p.id, remoteP);
      }
    }
  });

  return Array.from(map.values());
}

/**
 * Canal Realtime Broadcast: Transmite notificações instantâneas entre aparelhos
 * quando uma música/playlist é alterada, adicionada ou removida.
 * A identidade é sempre o `sub` da sessão autenticada — nunca um e-mail ou
 * lista fixa de UUIDs.
 */
let realtimeChannel: any = null;

export function broadcastLibraryChange(userId: string, count: number) {
  try {
    if (!userId) return;

    const channelName = `montanha-music-sync-${userId}`;
    const channel = supabase.channel(channelName);
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        channel.send({
          type: 'broadcast',
          event: 'library_updated',
          payload: { userId, count, timestamp: Date.now() }
        });
      }
    });
  } catch (err) {
    console.warn('[Realtime Broadcast Warn]', err);
  }
}

export function subscribeToLibraryChanges(userId: string, onRemoteChange: () => void) {
  try {
    if (!userId) return () => {};

    const channelName = `montanha-music-sync-${userId}`;
    const channel = supabase.channel(channelName);
    channel
      .on('broadcast', { event: 'library_updated' }, (msg: any) => {
        if (msg.payload?.userId === userId) {
          console.log('[Realtime] Biblioteca modificada neste perfil em outro dispositivo. Puxando atualizações...');
          onRemoteChange();
        }
      })
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch {}
    };
  } catch {
    return () => {};
  }
}

/** Token JWT da sessão autenticada, enviado à /api/sync. Sem sessão, sem sync. */
async function getAccessToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/**
 * Sincronização em nuvem resiliente via API Serverless /api/sync.
 * A rota exige o JWT da sessão e só permite ler/escrever a biblioteca do
 * próprio usuário. Não há mais fallback direto ao Storage público: ele
 * permitiria ler/sobrescrever a biblioteca de qualquer usuário sem login.
 */
export interface CloudLibraryResult {
  playlists: any[];
  unavailableSongs: string[];
  verifiedSongs: string[];
}

export async function syncCloudPlaylists(
  userId: string,
  playlists: any[],
  allowEmpty: boolean = false,
  _email?: string,
  unavailableSongs: string[] = [],
  verifiedSongs: string[] = []
) {
  if (!userId || !Array.isArray(playlists)) return;

  // Trava de segurança inegociável: impede que limpar a tela do celular apague o acervo na nuvem
  if (playlists.length === 0 && !allowEmpty) {
    console.warn('Proteção de Nuvem: Bloqueada sobrescrita acidental da nuvem com 0 playlists.');
    return;
  }

  // Sem sessão autenticada não há sync: a /api/sync exige o JWT do usuário.
  const accessToken = await getAccessToken();
  if (!accessToken) {
    console.warn('[Cloud Sync] Sem sessão autenticada: playlists ficam só neste aparelho.');
    return;
  }

  // 1. Salva via API Serverless /api/sync (autenticada, só o próprio usuário)
  try {
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        userId,
        playlists,
        unavailable_songs: unavailableSongs,
        verified_songs: verifiedSongs
      })
    });
    if (res.ok) {
      console.log(`[Cloud Sync] ${playlists.length} playlists salvas na nuvem com sucesso para ${userId}!`);
      return;
    }
    if (res.status === 401 || res.status === 403) {
      console.warn('[Cloud Sync] Sessão inválida ou sem permissão: faça login novamente.');
      return;
    }
  } catch {}

  console.warn('[Cloud Sync] Falha ao salvar playlists na nuvem.');
}

export async function fetchCloudLibrary(userId?: string, _email?: string): Promise<CloudLibraryResult | null> {
  if (!userId) return null;

  // Sem sessão autenticada não há leitura da nuvem: a /api/sync exige o JWT.
  const accessToken = await getAccessToken();
  if (!accessToken) return null;

  // 1. Busca via API Serverless /api/sync (autenticada, só o próprio usuário)
  try {
    const res = await fetch(`/api/sync?userId=${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.playlists) && data.playlists.length > 0) {
        console.log(`[Cloud Pull] ${data.playlists.length} playlists recuperadas via /api/sync!`);
        return {
          playlists: data.playlists,
          unavailableSongs: Array.isArray(data.unavailable_songs) ? data.unavailable_songs : [],
          verifiedSongs: Array.isArray(data.verified_songs) ? data.verified_songs : []
        };
      }
    }
  } catch {}

  return null;
}

export async function fetchCloudPlaylists(userId?: string, email?: string): Promise<any[] | null> {
  const lib = await fetchCloudLibrary(userId, email);
  return lib ? lib.playlists : null;
}
