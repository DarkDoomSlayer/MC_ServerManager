const express = require('express');
const next = require('next');
const { createServer, request: httpRequest } = require('http');
const { Server } = require('socket.io');
const cookieParser = require('cookie-parser');
const db = require('./server/database');
const serverManager = require('./server/ServerManager');
const auth = require('./server/auth');
const metrics = require('./server/metrics');
const players = require('./server/players');
const backups = require('./server/backups');
const worlds = require('./server/worlds');
const configEditor = require('./server/configEditor');
const tunnel = require('./server/tunnel');
const autoScanner = require('./server/autoScanner');
const wallpaperFetcher = require('./server/wallpaperFetcher');
const path = require('path');
const fs = require('fs');
const os = require('os');
const multer = require('multer');

const dev = process.env.NODE_ENV !== 'production';
const app = next({ dev });
const handle = app.getRequestHandler();

const port = process.env.PORT || 3000;
const host = process.env.HOST || '127.0.0.1';
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 512 * 1024 * 1024 } // 512 MB max upload
});

function resolveSafePath(baseDir, userInput = '') {
  const resolvedBase = path.resolve(baseDir);
  const relative = typeof userInput === 'string' ? userInput : '';
  const target = path.resolve(resolvedBase, relative);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error('Access denied: path outside server directory');
  }
  return target;
}

function sanitizeFolderName(name) {
  const cleaned = String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .replace(/\s+/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid server name');
  }
  return cleaned;
}

function sanitizeSlug(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function parsePort(value, label = 'port') {
  const parsed = parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
    throw new Error(`Invalid ${label}: must be between 1024 and 65535`);
  }
  return parsed;
}

app.prepare().then(() => {
  const server = express();
  server.set('trust proxy', 1);
  server.use(express.json());
  server.use(cookieParser());
  server.use(express.static(path.join(__dirname, 'public')));

  const httpServer = createServer(server);
  const io = new Server(httpServer);

  // Authenticate all Socket.IO connections with the same JWT cookie/token
  io.use((socket, nextSocket) => {
    const cookieToken = auth.parseTokenFromCookieHeader(socket.handshake.headers?.cookie);
    const authToken = socket.handshake.auth?.token;
    const token = cookieToken || authToken;
    const payload = auth.verifyToken(token);
    if (!payload) {
      return nextSocket(new Error('Unauthorized'));
    }
    socket.user = payload;
    nextSocket();
  });

  // Start real-time metrics broadcaster (CPU/RAM per container)
  metrics.startMetricsBroadcaster(io);

  // Socket.io for Real-Time Console and Status
  io.on('connection', (socket) => {
    const servers = db.getServers();
    servers.forEach((s) => {
      socket.emit('status', { id: s.id, status: s.status });
    });
  });

  // Connect serverManager events to socket.io
  serverManager.on('console', (data) => {
    io.emit('console', data);
  });

  serverManager.on('status', (data) => {
    io.emit('status', data);
  });

  // ---------------- PUBLIC AUTH & WALLPAPER ROUTES ----------------
  server.post('/api/auth/login', (req, res) => {
    const { password } = req.body || {};
    if (auth.verifyPassword(password)) {
      const token = auth.generateToken();
      res.cookie('token', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
        maxAge: 7 * 24 * 3600 * 1000
      });
      return res.json({ success: true, token });
    }
    return res.status(401).json({ error: 'Incorrect password' });
  });

  server.get('/api/auth/check', (req, res) => {
    const token = req.cookies?.token || req.headers.authorization?.replace('Bearer ', '');
    if (auth.verifyToken(token)) {
      return res.json({ authenticated: true, isDefault: auth.isDefaultPassword() });
    }
    return res.json({ authenticated: false, isDefault: false });
  });

  server.get('/api/wallpapers/minecraft', (req, res) => {
    try {
      const wallpapers = wallpaperFetcher.getMinecraftWallpapers();
      res.json(wallpapers);
    } catch {
      res.json(['/minecraft_bg.png', '/minecraft_bg_2.png', '/minecraft_bg_3.png']);
    }
  });

  server.post('/api/auth/logout', (req, res) => {
    res.clearCookie('token');
    res.json({ success: true });
  });

  // Apply Auth Middleware to all subsequent routes (including change-password)
  server.use(auth.authMiddleware);

  server.post('/api/auth/change-password', (req, res) => {
    const { newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters' });
    }
    auth.changePassword(newPassword);
    res.json({ success: true });
  });

  // Auto-scan Servers directory for existing servers on boot
  autoScanner.scanAndImportServers();

  // ---------------- SERVER MANAGEMENT API ----------------
  server.get('/api/servers', (req, res) => {
    res.json(db.getServers());
  });

  server.post('/api/servers/scan', (req, res) => {
    try {
      const count = autoScanner.scanAndImportServers();
      res.json({ success: true, count, servers: db.getServers() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.get('/api/servers/:id', (req, res) => {
    const srv = db.getServer(parseInt(req.params.id, 10));
    if (!srv) return res.status(404).json({ error: 'Not found' });
    res.json(srv);
  });

  server.get('/api/servers/:id/logs', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const srv = db.getServer(id);
      if (!srv) return res.status(404).json({ error: 'Not found' });
      const logs = await serverManager.getRecentLogs(id, 200);
      res.json({ logs });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers', (req, res) => {
    const { name, type, engine, modpackUrl, version, path: srvPath, port, mapPort, connectAddress } = req.body || {};
    try {
      if (!name || !type || !version || !srvPath) {
        return res.status(400).json({ error: 'Missing required server fields' });
      }
      const parsedPort = parsePort(port, 'port');
      const parsedMapPort = mapPort ? parsePort(mapPort, 'mapPort') : db.getNextAvailableMapPort(8123);
      const id = db.addServer({
        name: String(name).trim(),
        type,
        engine: engine || (type === 'bedrock' ? 'BEDROCK' : 'PAPER'),
        modpackUrl: modpackUrl || null,
        version: String(version).trim(),
        path: path.resolve(srvPath),
        port: parsedPort,
        mapPort: parsedMapPort,
        connectAddress: connectAddress ? String(connectAddress).trim() : null
      });
      res.json({ id, success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.put('/api/servers/:id/address', (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const srv = db.getServer(id);
      if (!srv) return res.status(404).json({ error: 'Server not found' });
      const raw = String(req.body?.connectAddress ?? '').trim();
      if (raw && !/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(raw)) {
        return res.status(400).json({ error: 'Invalid domain/address format' });
      }
      db.updateServerConnectAddress(id, raw || null);
      res.json({ success: true, connectAddress: raw || null });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.delete('/api/servers/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const srv = db.getServer(id);
      if (!srv) return res.status(404).json({ error: 'Server not found' });
      await serverManager.removeContainer(id);
      db.deleteServer(id);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/start', async (req, res) => {
    try {
      await serverManager.start(parseInt(req.params.id, 10));
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/stop', async (req, res) => {
    try {
      await serverManager.stop(parseInt(req.params.id, 10));
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/kill', async (req, res) => {
    try {
      await serverManager.kill(parseInt(req.params.id, 10));
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/command', async (req, res) => {
    try {
      await serverManager.sendCommand(parseInt(req.params.id, 10), req.body?.command);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.get('/api/versions/java', async (req, res) => {
    try {
      const response = await fetch('https://fill.papermc.io/v3/projects/paper', {
        headers: { 'User-Agent': 'mc-dashboard/1.0.0' }
      });
      const data = await response.json();
      let allVersions = [];
      for (const major in data.versions) {
        allVersions = allVersions.concat(data.versions[major]);
      }
      res.json(allVersions.reverse());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/install', (req, res) => {
    const { name, type, engine, modpackUrl, version, port, mapPort, connectAddress } = req.body || {};
    try {
      const folderName = sanitizeFolderName(name);
      if (type !== 'java' && type !== 'bedrock') {
        return res.status(400).json({ error: 'Invalid server type' });
      }
      const parsedPort = parsePort(port, 'port');
      const parsedMapPort = mapPort
        ? parsePort(mapPort, 'mapPort')
        : db.getNextAvailableMapPort(8123);

      const existingServers = db.getServers();
      const portConflict = existingServers.find(
        (s) => Number(s.port) === parsedPort && s.type === type
      );
      if (portConflict) {
        return res.status(409).json({
          error: `Port ${parsedPort} is already assigned to "${portConflict.name}"`
        });
      }

      if (type === 'java') {
        const mapConflict = existingServers.find(
          (s) => s.type === 'java' && Number(s.mapPort || 8123) === parsedMapPort
        );
        if (mapConflict) {
          return res.status(409).json({
            error: `Map port ${parsedMapPort} is already assigned to "${mapConflict.name}"`
          });
        }
      }

      const serversRoot = path.join(__dirname, 'Servers');
      const serverPath = resolveSafePath(serversRoot, folderName);
      if (!fs.existsSync(serverPath)) {
        fs.mkdirSync(serverPath, { recursive: true });
      }

      // Auto-assign subdomain for mc-router when MC_BASE_DOMAIN is configured
      const baseDomain = (process.env.MC_BASE_DOMAIN || '').trim();
      const rawConnect = String(connectAddress || '').trim();
      const autoConnect =
        rawConnect ||
        (type === 'java' && baseDomain && sanitizeSlug(name)
          ? `${sanitizeSlug(name)}.${baseDomain}`
          : null);

      const id = db.addServer({
        name: String(name).trim(),
        type,
        engine: type === 'bedrock' ? 'BEDROCK' : engine || 'PAPER',
        modpackUrl: modpackUrl || null,
        version: String(version || 'LATEST').trim(),
        path: serverPath,
        port: parsedPort,
        mapPort: parsedMapPort,
        connectAddress: autoConnect
      });
      res.json({ id, success: true, connectAddress: autoConnect });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // ---------------- FILE MANAGER API ----------------
  server.get('/api/servers/:id/files', (req, res) => {
    try {
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });

      const dirPath = resolveSafePath(serverData.path, req.query.path || '');
      if (!fs.existsSync(dirPath)) return res.json([]);

      const items = fs
        .readdirSync(dirPath, { withFileTypes: true })
        .map((dirent) => ({
          name: dirent.name,
          isDirectory: dirent.isDirectory(),
          size: dirent.isDirectory() ? 0 : fs.statSync(path.join(dirPath, dirent.name)).size
        }))
        .sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
      res.json(items);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.get('/api/servers/:id/files/content', (req, res) => {
    try {
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });
      const relPath = String(req.query.path || '');
      if (!relPath) return res.status(400).json({ error: 'Missing path' });

      const targetPath = resolveSafePath(serverData.path, relPath);
      if (!fs.existsSync(targetPath) || fs.lstatSync(targetPath).isDirectory()) {
        return res.status(404).json({ error: 'File not found' });
      }
      const stat = fs.statSync(targetPath);
      if (stat.size > 512 * 1024) {
        return res.status(413).json({ error: 'File is too large to edit inline (max 512 KB). Download it instead.' });
      }
      const content = fs.readFileSync(targetPath, 'utf8');
      res.json({ path: relPath, content, size: stat.size });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/files/content', (req, res) => {
    try {
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });
      const { filePath, content } = req.body || {};
      if (!filePath || typeof content !== 'string') {
        return res.status(400).json({ error: 'Missing filePath or content' });
      }
      const targetPath = resolveSafePath(serverData.path, filePath);
      if (fs.existsSync(targetPath) && fs.lstatSync(targetPath).isDirectory()) {
        return res.status(400).json({ error: 'Cannot write to a directory' });
      }
      fs.writeFileSync(targetPath, content, 'utf8');
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.get('/api/servers/:id/files/download', (req, res) => {
    try {
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });
      const relPath = String(req.query.path || '');
      if (!relPath) return res.status(400).json({ error: 'Missing path' });

      const targetPath = resolveSafePath(serverData.path, relPath);
      if (!fs.existsSync(targetPath) || fs.lstatSync(targetPath).isDirectory()) {
        return res.status(404).json({ error: 'File not found' });
      }
      return res.download(targetPath, path.basename(targetPath));
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/files/mkdir', (req, res) => {
    try {
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });
      const relPath = String(req.body?.dirPath || '').trim();
      if (!relPath) return res.status(400).json({ error: 'Missing dirPath' });

      const targetPath = resolveSafePath(serverData.path, relPath);
      fs.mkdirSync(targetPath, { recursive: true });
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/files/upload', upload.single('file'), (req, res) => {
    const tempPath = req.file?.path;
    try {
      if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });

      const targetDir = resolveSafePath(serverData.path, req.body?.path || '');
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

      const safeFileName = path.basename(req.file.originalname);
      const destPath = resolveSafePath(targetDir, safeFileName);

      // Copy + unlink avoids EXDEV across filesystems (e.g. /tmp tmpfs -> /home)
      fs.copyFileSync(tempPath, destPath);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    } finally {
      if (tempPath && fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Ignore cleanup failure
        }
      }
    }
  });

  server.post('/api/servers/:id/files/delete', (req, res) => {
    try {
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });
      if (!req.body?.filePath) return res.status(400).json({ error: 'Missing filePath' });

      const resolvedRoot = path.resolve(serverData.path);
      const targetPath = resolveSafePath(resolvedRoot, req.body.filePath);
      if (targetPath === resolvedRoot) {
        return res.status(400).json({ error: 'Cannot delete server root directory' });
      }

      if (fs.existsSync(targetPath)) {
        if (fs.lstatSync(targetPath).isDirectory()) {
          fs.rmSync(targetPath, { recursive: true, force: true });
        } else {
          fs.unlinkSync(targetPath);
        }
      }
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/files/rename', (req, res) => {
    try {
      const serverData = db.getServer(parseInt(req.params.id, 10));
      if (!serverData) return res.status(404).json({ error: 'Server not found' });
      if (!req.body?.oldPath || !req.body?.newPath) {
        return res.status(400).json({ error: 'Missing oldPath or newPath' });
      }

      const oldPath = resolveSafePath(serverData.path, req.body.oldPath);
      const newPath = resolveSafePath(serverData.path, req.body.newPath);
      if (fs.existsSync(oldPath)) {
        fs.renameSync(oldPath, newPath);
      }
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // ---------------- PLAYERS API ----------------
  server.get('/api/servers/:id/players', async (req, res) => {
    try {
      const data = await players.getPlayers(parseInt(req.params.id, 10));
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/players/action', async (req, res) => {
    const { action, playerName } = req.body || {};
    const id = parseInt(req.params.id, 10);
    try {
      if (action === 'kick') await players.kickPlayer(id, playerName);
      else if (action === 'ban') await players.banPlayer(id, playerName);
      else if (action === 'op') await players.opPlayer(id, playerName);
      else if (action === 'deop') await players.deopPlayer(id, playerName);
      else return res.status(400).json({ error: 'Invalid action' });
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // ---------------- BACKUPS API ----------------
  server.get('/api/servers/:id/backups', (req, res) => {
    try {
      res.json(backups.listBackups(parseInt(req.params.id, 10)));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/backups/create', async (req, res) => {
    try {
      const result = await backups.createBackup(parseInt(req.params.id, 10));
      res.json({ success: true, ...result });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/backups/delete', (req, res) => {
    try {
      backups.deleteBackup(parseInt(req.params.id, 10), req.body?.fileName);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/backups/restore', async (req, res) => {
    try {
      const result = await backups.restoreBackup(parseInt(req.params.id, 10), req.body?.fileName);
      res.json({ success: true, ...result });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.get('/api/servers/:id/backups/download', (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const serverData = db.getServer(id);
      if (!serverData) return res.status(404).json({ error: 'Server not found' });
      const fileName = String(req.query.fileName || '');
      if (!fileName.endsWith('.zip') || path.basename(fileName) !== fileName) {
        return res.status(400).json({ error: 'Invalid backup filename' });
      }
      const backupFile = resolveSafePath(path.join(serverData.path, 'backups'), fileName);
      if (!fs.existsSync(backupFile)) {
        return res.status(404).json({ error: 'Backup not found' });
      }
      return res.download(backupFile, fileName);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // ---------------- WORLDS MANAGEMENT API ----------------
  server.get('/api/servers/:id/worlds', (req, res) => {
    try {
      res.json(worlds.listWorlds(parseInt(req.params.id, 10)));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/worlds/create', async (req, res) => {
    try {
      const result = await worlds.createWorld(parseInt(req.params.id, 10), req.body || {});
      res.json({ success: true, ...result });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/worlds/switch', async (req, res) => {
    try {
      const result = await worlds.switchWorld(parseInt(req.params.id, 10), req.body?.worldName);
      res.json({ success: true, ...result });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/worlds/delete', async (req, res) => {
    try {
      const result = await worlds.deleteWorld(
        parseInt(req.params.id, 10),
        req.body?.worldName,
        Boolean(req.body?.regenerateIfActive)
      );
      res.json({ success: true, ...result });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // ---------------- LIVE MAP STATUS & HTTPS-SAFE PROXY ----------------
  server.get('/api/servers/:id/map-status', (req, res) => {
    const id = parseInt(req.params.id, 10);
    const srv = db.getServer(id);
    if (!srv) return res.status(404).json({ error: 'Server not found' });

    const mapPort = Number(srv.mapPort) || 8123;
    const probe = httpRequest(
      { host: '127.0.0.1', port: mapPort, path: '/', method: 'HEAD', timeout: 2000 },
      (upstream) => {
        upstream.resume();
        res.json({ available: true, mapPort, statusCode: upstream.statusCode });
      }
    );
    probe.on('timeout', () => {
      probe.destroy();
      res.json({ available: false, mapPort });
    });
    probe.on('error', () => {
      res.json({ available: false, mapPort });
    });
    probe.end();
  });

  server.use('/api/servers/:id/map', (req, res) => {
    const id = parseInt(req.params.id, 10);
    const srv = db.getServer(id);
    if (!srv) return res.status(404).send('Server not found');

    // Ensure trailing slash on root map path so relative assets resolve inside /api/servers/:id/map/
    if (req.originalUrl === `/api/servers/${id}/map`) {
      return res.redirect(302, `/api/servers/${id}/map/`);
    }

    const mapPort = Number(srv.mapPort) || 8123;
    const upstreamPath = req.url || '/';

    const proxyReq = httpRequest(
      {
        host: '127.0.0.1',
        port: mapPort,
        path: upstreamPath,
        method: req.method,
        headers: {
          ...req.headers,
          host: `127.0.0.1:${mapPort}`
        },
        timeout: 15000
      },
      (proxyRes) => {
        const headers = { ...proxyRes.headers };
        delete headers['x-frame-options'];
        res.writeHead(proxyRes.statusCode || 200, headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.status(502).send('Live map service is not responding on port ' + mapPort);
      }
    });

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      req.pipe(proxyReq);
    } else {
      proxyReq.end();
    }
  });

  // ---------------- CONFIG EDITOR API ----------------
  server.get('/api/servers/:id/config/properties', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const props = configEditor.getServerProperties(id);

      // Override difficulty with live in-game value via RCON (world/level.dat can differ from server.properties)
      const srv = db.getServer(id);
      if (srv && srv.type === 'java' && srv.status === 'online') {
        try {
          const out = await serverManager.sendCommand(id, 'difficulty');
          const match = String(out || '').match(/The difficulty is\s+(Peaceful|Easy|Normal|Hard)/i);
          if (match) {
            props.difficulty = match[1].toLowerCase();
          }
        } catch {
          // Fallback to server.properties value
        }
      }

      res.json(props);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/servers/:id/config/properties', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const props = req.body?.properties;
      configEditor.updateServerProperties(id, props);

      const liveApplied = [];
      const srv = db.getServer(id);
      if (srv && srv.type === 'java' && srv.status === 'online' && props) {
        const validDiffs = ['peaceful', 'easy', 'normal', 'hard'];
        if (validDiffs.includes(String(props.difficulty || '').toLowerCase())) {
          try {
            await serverManager.sendCommand(id, `difficulty ${String(props.difficulty).toLowerCase()}`);
            liveApplied.push('difficulty');
          } catch {
            // RCON might be unavailable; property is still saved to server.properties
          }
        }
      }

      res.json({ success: true, liveApplied });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // ---------------- REMOTE TUNNEL API ----------------
  server.get('/api/tunnel/status', async (req, res) => {
    try {
      res.json(await tunnel.getTunnelStatus());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/tunnel/start', async (req, res) => {
    try {
      res.json(await tunnel.startTunnel());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  server.post('/api/tunnel/stop', async (req, res) => {
    try {
      res.json(await tunnel.stopTunnel());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Let Next.js handle all other requests
  server.use((req, res) => {
    return handle(req, res);
  });

  httpServer.listen(port, host, (err) => {
    if (err) throw err;
    console.log(`> Dashboard ready on http://${host}:${port}`);
  });
}).catch((ex) => {
  console.error(ex.stack);
  process.exit(1);
});
