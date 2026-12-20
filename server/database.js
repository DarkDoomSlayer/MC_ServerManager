const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'servers.db');
const db = new Database(dbPath);

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS servers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL, -- 'java' or 'bedrock'
    engine TEXT,
    modpackUrl TEXT,
    version TEXT NOT NULL,
    path TEXT NOT NULL,
    port INTEGER NOT NULL,
    mapPort INTEGER DEFAULT 8123,
    containerName TEXT,
    connectAddress TEXT,
    status TEXT DEFAULT 'offline',
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Auto-migrate missing columns for existing databases
try {
  const columns = db.pragma('table_info(servers)').map((c) => c.name);
  if (!columns.includes('engine')) db.exec('ALTER TABLE servers ADD COLUMN engine TEXT');
  if (!columns.includes('modpackUrl')) db.exec('ALTER TABLE servers ADD COLUMN modpackUrl TEXT');
  if (!columns.includes('mapPort')) db.exec('ALTER TABLE servers ADD COLUMN mapPort INTEGER DEFAULT 8123');
  if (!columns.includes('containerName')) db.exec('ALTER TABLE servers ADD COLUMN containerName TEXT');
  if (!columns.includes('connectAddress')) db.exec('ALTER TABLE servers ADD COLUMN connectAddress TEXT');
} catch (e) {
  console.error('Migration error:', e.message);
}

function getNextAvailableMapPort(startPort = 8123) {
  const rows = db.prepare('SELECT mapPort FROM servers WHERE mapPort IS NOT NULL').all();
  const used = new Set(rows.map((r) => Number(r.mapPort)));
  let candidate = Number(startPort) || 8123;
  while (used.has(candidate)) {
    candidate++;
  }
  return candidate;
}

module.exports = {
  getServers: () => db.prepare('SELECT * FROM servers').all(),
  getServer: (id) => db.prepare('SELECT * FROM servers WHERE id = ?').get(id),
  getNextAvailableMapPort,
  addServer: (server) => {
    const stmt = db.prepare(
      'INSERT INTO servers (name, type, engine, modpackUrl, version, path, port, mapPort, containerName, connectAddress) VALUES (@name, @type, @engine, @modpackUrl, @version, @path, @port, @mapPort, @containerName, @connectAddress)'
    );
    const payload = {
      engine: null,
      modpackUrl: null,
      mapPort: getNextAvailableMapPort(8123),
      containerName: null,
      connectAddress: null,
      ...server
    };
    return stmt.run(payload).lastInsertRowid;
  },
  updateServerConnectAddress: (id, connectAddress) => {
    const stmt = db.prepare('UPDATE servers SET connectAddress = ? WHERE id = ?');
    stmt.run(connectAddress || null, id);
  },
  updateServerStatus: (id, status) => {
    const stmt = db.prepare('UPDATE servers SET status = ? WHERE id = ?');
    stmt.run(status, id);
  },
  deleteServer: (id) => {
    const stmt = db.prepare('DELETE FROM servers WHERE id = ?');
    stmt.run(id);
  }
};
