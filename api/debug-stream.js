export default async function handler(req, res) {
  if (process.env.DEBUG_STREAM_ENABLED !== 'true') {
    return res.status(404).json({ error: 'Not found' });
  }
  const logs = [];
  try {
    logs.push('1. Iniciando teste');
    const { Ytdl } = await import('@distube/ytdl-core');
    const client = new Ytdl();
    const info = await client.getInfo('6rL4em-Xv5o');
    logs.push('2. getInfo sucesso, formatos: ' + info.formats.length);
    return res.status(200).json({ success: true, logs });
  } catch (err) {
    return res.status(500).json({ success: false, error: err?.message || 'Erro interno' });
  }
}
