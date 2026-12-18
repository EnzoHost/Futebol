// Servidor do Futebol de botão: entrega a página e repassa o estado dos jogadores
// entre todo mundo da mesma sala (WebSocket). A partida em si roda no navegador
// do primeiro jogador que entrou (o "anfitrião"), igual à versão no Claude.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_POR_SALA = 16; // 6 em campo + quem estiver assistindo
const PAGINA = path.join(__dirname, 'index.html');

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://local');
  if (pathname === '/' || pathname === '/index.html') {
    fs.readFile(PAGINA, (err, html) => {
      if (err) { res.writeHead(500); res.end('Erro ao ler a página'); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(html);
    });
    return;
  }
  if (pathname === '/saude') { res.writeHead(200); res.end('ok'); return; }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Não encontrado');
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
const salas = new Map(); // nome -> { clientes: Set<ws>, mudou: boolean }

function nomeDaSala(url) {
  const s = new URL(url, 'http://local').searchParams.get('sala') || '';
  return s.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'principal';
}

wss.on('connection', (ws, req) => {
  const nome = nomeDaSala(req.url);
  let sala = salas.get(nome);
  if (!sala) { sala = { clientes: new Set(), mudou: false }; salas.set(nome, sala); }
  if (sala.clientes.size >= MAX_POR_SALA) { ws.close(1013, 'Sala cheia'); return; }

  ws.id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  ws.presenca = {};
  ws.vivo = true;
  sala.clientes.add(ws);
  sala.mudou = true;
  ws.send(JSON.stringify({ t: 'hi', id: ws.id }));

  ws.on('message', (dados) => {
    let m;
    try { m = JSON.parse(dados); } catch { return; }
    if (m && m.t === 'p' && m.d && typeof m.d === 'object' && !Array.isArray(m.d)) {
      ws.presenca = m.d;
      sala.mudou = true;
    }
  });
  ws.on('pong', () => { ws.vivo = true; });
  ws.on('close', () => {
    sala.clientes.delete(ws);
    sala.mudou = true;
    if (!sala.clientes.size) salas.delete(nome);
  });
});

// Manda a lista de jogadores da sala para todos, até 30 vezes por segundo
setInterval(() => {
  for (const sala of salas.values()) {
    if (!sala.mudou) continue;
    sala.mudou = false;
    const msg = JSON.stringify({
      t: 'peers',
      peers: [...sala.clientes].map(c => ({ peer: c.id, presence: c.presenca })),
    });
    for (const c of sala.clientes) if (c.readyState === 1) c.send(msg);
  }
}, 33);

// Derruba conexões que pararam de responder
setInterval(() => {
  for (const c of wss.clients) {
    if (!c.vivo) { c.terminate(); continue; }
    c.vivo = false;
    c.ping();
  }
}, 20000);

server.listen(PORT, () => console.log(`Futebol de botão rodando em http://localhost:${PORT}`));
