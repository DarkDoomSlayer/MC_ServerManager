const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { ZipArchive } = require('archiver');
const db = require('./database');
const serverManager = require('./ServerManager');

const execFileAsync = promisify(execFile);

function getBackupsDir(serverPath) {
  const backupDir = path.join(serverPath, 'backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  return backupDir;
}

function resolveBackupFile(serverPath, fileName) {
  if (typeof fileName !== 'string' || !fileName.endsWith('.zip') || path.basename(fileName) !== fileName) {
    throw new Error('Invalid backup filename');
  }
  const backupDir = path.resolve(getBackupsDir(serverPath));
  const filePath = path.resolve(backupDir, fileName);
  if (!filePath.startsWith(backupDir + path.sep)) {
    throw new Error('Invalid backup path');
  }
  return filePath;
}

function createBackup(serverId) {
  return new Promise((resolve, reject) => {
    const server = db.getServer(serverId);
    if (!server) return reject(new Error('Server not found'));

    const backupDir = getBackupsDir(server.path);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `backup-${timestamp}.zip`;
    const filePath = path.join(backupDir, fileName);

    const output = fs.createWriteStream(filePath);
    const archive = new ZipArchive({ zlib: { level: 6 } });

    output.on('close', () => {
      resolve({ fileName, size: archive.pointer() });
    });

    output.on('error', (err) => {
      reject(err);
    });

    archive.on('error', (err) => {
      reject(err);
    });

    archive.pipe(output);

    archive.glob('**/*', {
      cwd: server.path,
      ignore: ['backups/**', 'backups'],
      dot: false
    });

    archive.finalize();
  });
}

function listBackups(serverId) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  const backupDir = getBackupsDir(server.path);
  const files = fs.readdirSync(backupDir);

  return files
    .filter((f) => f.endsWith('.zip'))
    .map((f) => {
      const stats = fs.statSync(path.join(backupDir, f));
      return {
        name: f,
        size: stats.size,
        createdAt: stats.birthtime
      };
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

function deleteBackup(serverId, fileName) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  const filePath = resolveBackupFile(server.path, fileName);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

async function restoreBackup(serverId, fileName) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  const filePath = resolveBackupFile(server.path, fileName);
  if (!fs.existsSync(filePath)) {
    throw new Error('Backup file not found');
  }

  const wasRunning = server.status === 'online' || server.status === 'starting';
  if (wasRunning) {
    await serverManager.stop(serverId);
  }

  // Clear existing server files except the backups directory
  const entries = fs.readdirSync(server.path, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'backups') continue;
    fs.rmSync(path.join(server.path, entry.name), { recursive: true, force: true });
  }

  // Extract backup archive back into server directory
  await execFileAsync('unzip', ['-o', '-q', filePath, '-d', server.path]);

  if (wasRunning) {
    await serverManager.start(serverId);
  }

  return { restored: fileName, restarted: wasRunning };
}

module.exports = {
  createBackup,
  listBackups,
  deleteBackup,
  restoreBackup
};
