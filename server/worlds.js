const fs = require('fs');
const path = require('path');
const db = require('./database');
const configEditor = require('./configEditor');
const serverManager = require('./ServerManager');

const WORLD_NAME_REGEX = /^[a-zA-Z0-9_-]{1,40}$/;

function validateWorldName(name) {
  if (typeof name !== 'string') throw new Error('Invalid world name');
  const trimmed = name.trim();
  if (!WORLD_NAME_REGEX.test(trimmed)) {
    throw new Error('World name must be 1-40 characters (letters, numbers, _ or -)');
  }
  const reserved = new Set(['backups', 'mods', 'plugins', 'config', 'defaultconfigs', 'logs', 'libraries', 'versions', 'cache', 'bluemap', 'kubejs']);
  if (reserved.has(trimmed.toLowerCase())) {
    throw new Error(`"${trimmed}" is a reserved server folder name`);
  }
  return trimmed;
}

function getDirSizeBytes(dirPath, maxDepth = 5) {
  let total = 0;
  if (!fs.existsSync(dirPath)) return 0;

  function walk(current, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile()) {
          total += fs.statSync(full).size;
        }
      } catch {
        // Ignore transient/unreadable files
      }
    }
  }

  walk(dirPath, 0);
  return total;
}

function isWorldFolder(folderPath) {
  return (
    fs.existsSync(path.join(folderPath, 'level.dat')) ||
    fs.existsSync(path.join(folderPath, 'levelname.txt')) ||
    fs.existsSync(path.join(folderPath, 'db'))
  );
}

function getWorldRelatedFolders(serverPath, worldName) {
  const candidates = [worldName, `${worldName}_nether`, `${worldName}_the_end`];
  return candidates
    .map((name) => path.resolve(serverPath, name))
    .filter((p) => p.startsWith(path.resolve(serverPath) + path.sep) && fs.existsSync(p));
}

function listWorlds(serverId) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  const props = configEditor.getServerProperties(serverId);
  const activeWorld = (props['level-name'] || 'world').trim();

  if (!fs.existsSync(server.path)) {
    return { activeWorld, worlds: [] };
  }

  const entries = fs.readdirSync(server.path, { withFileTypes: true });
  const worldNames = new Set();

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // Skip Paper companion dimension folders; they are counted with their parent world
    if (entry.name.endsWith('_nether') || entry.name.endsWith('_the_end')) continue;

    const fullPath = path.join(server.path, entry.name);
    if (isWorldFolder(fullPath)) {
      worldNames.add(entry.name);
    }
  }

  const worlds = Array.from(worldNames).map((name) => {
    const folders = getWorldRelatedFolders(server.path, name);
    let size = 0;
    let updatedAt = new Date(0);
    for (const folder of folders) {
      size += getDirSizeBytes(folder);
      try {
        const stat = fs.statSync(folder);
        if (stat.mtime > updatedAt) updatedAt = stat.mtime;
      } catch {}
    }

    return {
      name,
      isActive: name === activeWorld,
      size,
      dimensions: folders.map((f) => path.basename(f)),
      updatedAt: updatedAt.toISOString()
    };
  });

  worlds.sort((a, b) => {
    if (a.isActive && !b.isActive) return -1;
    if (!a.isActive && b.isActive) return 1;
    return a.name.localeCompare(b.name);
  });

  return { activeWorld, worlds };
}

async function createWorld(serverId, { worldName, seed = '', activateNow = true }) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  const safeName = validateWorldName(worldName);
  const worldPath = path.resolve(server.path, safeName);
  if (!worldPath.startsWith(path.resolve(server.path) + path.sep)) {
    throw new Error('Invalid world path');
  }
  if (fs.existsSync(worldPath)) {
    throw new Error(`World "${safeName}" already exists. Choose a different name.`);
  }

  const cleanSeed = String(seed || '').trim();
  const wasRunning = server.status === 'online' || server.status === 'starting';

  if (activateNow && wasRunning) {
    await serverManager.stop(serverId);
  }

  const updates = { 'level-name': safeName };
  if (cleanSeed) {
    updates['level-seed'] = cleanSeed;
  } else {
    updates['level-seed'] = '';
  }

  if (activateNow) {
    configEditor.updateServerProperties(serverId, updates);
    if (wasRunning) {
      await serverManager.start(serverId);
    }
  } else {
    // Create placeholder folder marker is not needed; user must activate to let MC generate it
    fs.mkdirSync(worldPath, { recursive: true });
  }

  return {
    worldName: safeName,
    activated: Boolean(activateNow),
    restarted: Boolean(activateNow && wasRunning)
  };
}

async function switchWorld(serverId, worldName) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  const safeName = validateWorldName(worldName);
  const worldPath = path.resolve(server.path, safeName);
  if (!fs.existsSync(worldPath)) {
    throw new Error(`World "${safeName}" does not exist`);
  }

  const wasRunning = server.status === 'online' || server.status === 'starting';
  if (wasRunning) {
    await serverManager.stop(serverId);
  }

  configEditor.updateServerProperties(serverId, { 'level-name': safeName });

  if (wasRunning) {
    await serverManager.start(serverId);
  }

  return { activeWorld: safeName, restarted: wasRunning };
}

async function deleteWorld(serverId, worldName, regenerateIfActive = false) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  const safeName = validateWorldName(worldName);
  const props = configEditor.getServerProperties(serverId);
  const activeWorld = (props['level-name'] || 'world').trim();
  const isActive = safeName === activeWorld;

  const folders = getWorldRelatedFolders(server.path, safeName);
  if (folders.length === 0) {
    throw new Error(`World "${safeName}" not found`);
  }

  const wasRunning = server.status === 'online' || server.status === 'starting';
  if (isActive && wasRunning) {
    await serverManager.stop(serverId);
  }

  for (const folder of folders) {
    fs.rmSync(folder, { recursive: true, force: true });
  }

  if (isActive && wasRunning && regenerateIfActive) {
    await serverManager.start(serverId);
  }

  return {
    deleted: safeName,
    wasActive: isActive,
    restarted: Boolean(isActive && wasRunning && regenerateIfActive)
  };
}

module.exports = {
  listWorlds,
  createWorld,
  switchWorld,
  deleteWorld
};
