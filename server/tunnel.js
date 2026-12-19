const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const CONTAINER_NAME = 'playit-agent';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function inspectContainer() {
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '-f', '{{.State.Running}}', CONTAINER_NAME]);
    return { exists: true, running: stdout.trim() === 'true' };
  } catch {
    return { exists: false, running: false };
  }
}

async function getTunnelStatus() {
  try {
    const state = await inspectContainer();
    if (state.running) {
      const { stdout, stderr } = await execFileAsync('docker', ['logs', '--tail', '30', CONTAINER_NAME]);
      const logs = `${stdout}${stderr}`;
      const claimMatch = logs.match(/https:\/\/playit\.gg\/claim\/[a-zA-Z0-9-]+/);
      return {
        status: 'running',
        claimUrl: claimMatch ? claimMatch[0] : null,
        logs
      };
    }
  } catch {
    // Container not running or docker unavailable
  }
  return { status: 'stopped', claimUrl: null, logs: '' };
}

async function startTunnel() {
  try {
    const state = await inspectContainer();
    if (state.running) {
      return await getTunnelStatus();
    }

    if (state.exists) {
      await execFileAsync('docker', ['start', CONTAINER_NAME]);
    } else {
      await execFileAsync('docker', [
        'run',
        '-d',
        '--name',
        CONTAINER_NAME,
        '--net=host',
        'ghcr.io/playit-cloud/playit-agent:latest'
      ]);
    }

    // Give playit-agent a brief window to print the claim URL
    for (let attempt = 0; attempt < 4; attempt++) {
      await sleep(800);
      const status = await getTunnelStatus();
      if (status.claimUrl || status.logs.trim().length > 0) {
        return status;
      }
    }

    return await getTunnelStatus();
  } catch (e) {
    throw new Error('Failed to start playit tunnel: ' + e.message);
  }
}

async function stopTunnel() {
  try {
    await execFileAsync('docker', ['rm', '-f', CONTAINER_NAME]);
  } catch {
    // Ignore if already removed
  }
  return { status: 'stopped', claimUrl: null, logs: '' };
}

module.exports = {
  getTunnelStatus,
  startTunnel,
  stopTunnel
};
