const fs = require('fs');
const path = require('path');
const db = require('./database');

function scanAndImportServers() {
  const rootServersDir = path.join(__dirname, '..', 'Servers');
  const parentServersDir = path.join(__dirname, '..', '..', 'Servers');

  const searchDirs = [rootServersDir, parentServersDir];
  let importedCount = 0;

  searchDirs.forEach((baseDir) => {
    if (!fs.existsSync(baseDir)) return;

    try {
      const items = fs.readdirSync(baseDir, { withFileTypes: true });
      const registered = db.getServers();
      const registeredPaths = new Set(registered.map((s) => path.resolve(s.path)));

      items.forEach((item) => {
        if (!item.isDirectory()) return;

        const serverFolder = path.resolve(baseDir, item.name);

        // Skip if already in database
        if (registeredPaths.has(serverFolder)) return;

        // Auto-detect server properties
        let port = 25565;
        let type = 'java';
        let engine = 'PAPER';
        const version = '1.20.4';

        const propsPath = path.join(serverFolder, 'server.properties');
        if (fs.existsSync(propsPath)) {
          const content = fs.readFileSync(propsPath, 'utf8');
          const portMatch = content.match(/^server-port=(.*)$/m);
          if (portMatch && portMatch[1]) {
            const parsedPort = parseInt(portMatch[1].trim(), 10);
            if (!isNaN(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
              port = parsedPort;
            }
          }
        }

        // Check if Bedrock
        const isBedrock =
          fs.existsSync(path.join(serverFolder, 'bedrock_server')) ||
          fs.existsSync(path.join(serverFolder, 'bedrock_server.exe')) ||
          item.name.toLowerCase().includes('bedrock');

        if (isBedrock) {
          type = 'bedrock';
          engine = 'BEDROCK';
          if (port === 25565) port = 19132;
        } else {
          if (fs.existsSync(path.join(serverFolder, 'mods'))) {
            engine = 'FORGE';
          } else if (fs.existsSync(path.join(serverFolder, 'plugins'))) {
            engine = 'PAPER';
          } else {
            engine = 'VANILLA';
          }
        }

        const name = item.name.replace(/_/g, ' ');

        db.addServer({
          name,
          type,
          engine,
          modpackUrl: null,
          version,
          path: serverFolder,
          port,
          mapPort: db.getNextAvailableMapPort(8123)
        });

        registeredPaths.add(serverFolder);
        importedCount++;
      });
    } catch (e) {
      console.error('Auto-scan error:', e.message);
    }
  });

  return importedCount;
}

module.exports = { scanAndImportServers };
