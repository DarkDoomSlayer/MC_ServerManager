const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const EventEmitter = require('events');
const db = require('./database');

const execFileAsync = promisify(execFile);

function assertValidServerId(id) {
  const num = Number(id);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error('Invalid server ID');
  }
  return num;
}

function getContainerName(serverData) {
  if (serverData && typeof serverData.containerName === 'string' && /^[a-zA-Z0-9_.-]+$/.test(serverData.containerName)) {
    return serverData.containerName;
  }
  return `mc-server-${serverData.id}`;
}

function sanitizeHostLabel(value) {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
  return /^[a-z0-9.-]+$/.test(cleaned) ? cleaned : null;
}

class ServerManager extends EventEmitter {
  constructor() {
    super();
    this.logProcesses = new Map(); // id -> docker logs process
    this.startingIds = new Set();  // prevent concurrent start() calls
    this.isReconciling = false;
    this.reconcileStatuses().catch((err) => {
      console.error('Failed to reconcile server statuses:', err.message);
    });
    // Keep dashboard status in sync if containers are recreated/restarted externally
    this.reconcileInterval = setInterval(() => {
      this.reconcileStatuses().catch((err) => {
        console.error('Periodic reconcile failed:', err.message);
      });
    }, 15000);
  }

  attachLogStream(id, containerName, tailLines = 50) {
    if (this.logProcesses.has(id)) return;

    const logProcess = spawn('docker', ['logs', '-f', '--tail', String(tailLines), containerName], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.logProcesses.set(id, logProcess);

    logProcess.stdout.on('data', (data) => {
      const out = data.toString();
      this.emit('console', { id, data: out });

      if (out.includes('Done (') || out.includes('Server started.') || out.includes('IPv4 supported')) {
        db.updateServerStatus(id, 'online');
        this.emit('status', { id, status: 'online' });
      }
    });

    logProcess.stderr.on('data', (data) => {
      this.emit('console', { id, data: data.toString(), error: true });
    });

    logProcess.on('error', (err) => {
      console.error(`Log stream error for server ${id}:`, err.message);
      this.logProcesses.delete(id);
    });

    logProcess.on('close', (code) => {
      this.logProcesses.delete(id);
      db.updateServerStatus(id, 'offline');
      this.emit('status', { id, status: 'offline' });
      this.emit('console', { id, data: `\n[Dashboard] Log stream disconnected (code ${code})\n` });
    });
  }

  async inspectRunning(containerName) {
    try {
      const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{.State.Running}}', containerName]);
      return { exists: true, running: stdout.trim() === 'true' };
    } catch {
      return { exists: false, running: false };
    }
  }

  async reconcileStatuses() {
    if (this.isReconciling) return;
    this.isReconciling = true;
    try {
      const servers = db.getServers();
      for (const s of servers) {
        const containerName = getContainerName(s);
        const state = await this.inspectRunning(containerName);
        if (state.running) {
          if (s.status !== 'online' && s.status !== 'starting') {
            db.updateServerStatus(s.id, 'online');
            this.emit('status', { id: s.id, status: 'online' });
          } else if (s.status === 'starting' && !this.logProcesses.has(s.id)) {
            db.updateServerStatus(s.id, 'online');
            this.emit('status', { id: s.id, status: 'online' });
          }
          if (!this.logProcesses.has(s.id)) {
            this.attachLogStream(s.id, containerName, 100);
          }
        } else if (s.status !== 'offline') {
          db.updateServerStatus(s.id, 'offline');
          this.emit('status', { id: s.id, status: 'offline' });
        }
      }
    } finally {
      this.isReconciling = false;
    }
  }

  async getRecentLogs(id, tail = 200) {
    const serverId = assertValidServerId(id);
    const serverData = db.getServer(serverId);
    if (!serverData) return '';
    const containerName = getContainerName(serverData);
    const state = await this.inspectRunning(containerName);
    if (!state.exists) return '';

    try {
      const { stdout, stderr } = await execFileAsync('docker', ['logs', '--tail', String(tail), containerName], {
        maxBuffer: 5 * 1024 * 1024
      });
      return `${stdout}${stderr}`;
    } catch {
      return '';
    }
  }

  async start(id) {
    const serverId = assertValidServerId(id);
    if (this.startingIds.has(serverId)) {
      throw new Error('Server is already starting');
    }

    const serverData = db.getServer(serverId);
    if (!serverData) throw new Error('Server not found');

    // Check port collisions against other online/starting servers
    const allServers = db.getServers();
    const activeOthers = allServers.filter(
      (s) => s.id !== serverId && (s.status === 'online' || s.status === 'starting')
    );
    for (const other of activeOthers) {
      if (Number(other.port) === Number(serverData.port) && other.type === serverData.type) {
        throw new Error(`Port ${serverData.port} is already in use by "${other.name}"`);
      }
      if (
        serverData.type === 'java' &&
        other.type === 'java' &&
        Number(other.mapPort || 8123) === Number(serverData.mapPort || 8123)
      ) {
        throw new Error(`Map port ${serverData.mapPort || 8123} is already in use by "${other.name}"`);
      }
    }

    const containerName = getContainerName(serverData);
    this.startingIds.add(serverId);

    try {
      const state = await this.inspectRunning(containerName);

      if (state.exists) {
        if (!state.running) {
          await execFileAsync('docker', ['start', containerName]);
        }
      } else {
        const cwd = serverData.path;
        const dockerArgs = ['run', '-d', '--name', containerName, '-v', `${cwd}:/data`];

        if (serverData.type === 'java') {
          const mapPort = Number(serverData.mapPort) || 8123;
          dockerArgs.push('-p', `${serverData.port}:${serverData.port}`);
          dockerArgs.push('-p', `${mapPort}:8123`);
          dockerArgs.push('-e', `SERVER_PORT=${serverData.port}`);
          dockerArgs.push('-e', 'EULA=TRUE');
          dockerArgs.push('-e', 'ENABLE_RCON=true');

          // Attach to shared mc-net and label for itzg/mc-router auto-discovery if network exists
          try {
            await execFileAsync('docker', ['network', 'inspect', 'mc-net']);
            dockerArgs.push('--network', 'mc-net');
            const routerHost = sanitizeHostLabel(serverData.connectAddress);
            if (routerHost) {
              dockerArgs.push('--label', `mc-router.host=${routerHost}`);
              dockerArgs.push('--label', `mc-router.port=${serverData.port}`);
            }
          } catch {
            // mc-net not created yet; fall back to direct port publishing only
          }

          const engine = serverData.engine || 'PAPER';
          dockerArgs.push('-e', `TYPE=${engine}`);

          if (engine === 'AUTO_CURSEFORGE' && serverData.modpackUrl) {
            dockerArgs.push('-e', `CF_SERVER_MOD=${serverData.modpackUrl}`);
          }

          if (serverData.version && serverData.version.toLowerCase() !== 'unknown') {
            dockerArgs.push('-e', `VERSION=${serverData.version}`);
          }
          const imageTag = serverData.version && /^1\.(1[7-9]|20)\b/.test(serverData.version)
            ? 'itzg/minecraft-server:java17'
            : 'itzg/minecraft-server';
          dockerArgs.push(imageTag);
        } else if (serverData.type === 'bedrock') {
          dockerArgs.push('-p', `${serverData.port}:${serverData.port}/udp`);
          dockerArgs.push('-e', `SERVER_PORT=${serverData.port}`);
          dockerArgs.push('-e', 'EULA=TRUE');
          if (serverData.version && serverData.version.toLowerCase() !== 'unknown') {
            dockerArgs.push('-e', `VERSION=${serverData.version}`);
          }
          dockerArgs.push('itzg/minecraft-bedrock-server');
        } else {
          throw new Error('Unknown server type');
        }

        console.log('Spawning container:', containerName);
        await execFileAsync('docker', dockerArgs);
      }

      const nextStatus = state.running ? 'online' : 'starting';
      db.updateServerStatus(serverId, nextStatus);
      this.emit('status', { id: serverId, status: nextStatus });

      this.attachLogStream(serverId, containerName, 50);
      return true;
    } finally {
      this.startingIds.delete(serverId);
    }
  }

  async stop(id) {
    const serverId = assertValidServerId(id);
    const serverData = db.getServer(serverId);
    if (!serverData) return false;
    const containerName = getContainerName(serverData);
    try {
      await execFileAsync('docker', ['stop', containerName]);
      if (!this.logProcesses.has(serverId)) {
        db.updateServerStatus(serverId, 'offline');
        this.emit('status', { id: serverId, status: 'offline' });
      }
      return true;
    } catch (e) {
      console.error(`Failed to stop ${containerName}:`, e.message);
      const state = await this.inspectRunning(containerName);
      if (!state.running) {
        db.updateServerStatus(serverId, 'offline');
        this.emit('status', { id: serverId, status: 'offline' });
      }
      return false;
    }
  }

  async kill(id) {
    const serverId = assertValidServerId(id);
    const serverData = db.getServer(serverId);
    if (!serverData) return false;
    const containerName = getContainerName(serverData);
    try {
      await execFileAsync('docker', ['kill', containerName]);
      if (!this.logProcesses.has(serverId)) {
        db.updateServerStatus(serverId, 'offline');
        this.emit('status', { id: serverId, status: 'offline' });
      }
      return true;
    } catch (e) {
      console.error(`Failed to kill ${containerName}:`, e.message);
      return false;
    }
  }

  async removeContainer(id) {
    const serverId = assertValidServerId(id);
    const serverData = db.getServer(serverId);
    const containerName = serverData ? getContainerName(serverData) : `mc-server-${serverId}`;
    const logProc = this.logProcesses.get(serverId);
    if (logProc) {
      logProc.kill();
      this.logProcesses.delete(serverId);
    }
    try {
      await execFileAsync('docker', ['rm', '-f', containerName]);
    } catch {
      // Container may not exist yet
    }
  }

  async sendCommand(id, command) {
    const serverId = assertValidServerId(id);
    if (typeof command !== 'string') throw new Error('Invalid command');
    const trimmed = command.trim();
    if (!trimmed || /[\r\n\0]/.test(trimmed)) {
      throw new Error('Invalid command format');
    }

    const serverData = db.getServer(serverId);
    if (!serverData) throw new Error('Server not found');

    const containerName = getContainerName(serverData);
    try {
      if (serverData.type === 'java') {
        const { stdout } = await execFileAsync('docker', ['exec', containerName, 'rcon-cli', trimmed]);
        return stdout.trim();
      } else {
        const { stdout } = await execFileAsync('docker', ['exec', containerName, 'mc-send-to-console', trimmed]);
        return stdout.trim();
      }
    } catch (e) {
      console.error('Failed to send command:', e.message);
      throw new Error('Failed to send command to container');
    }
  }
}

module.exports = new ServerManager();
