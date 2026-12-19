const { execFile } = require('child_process');

function startMetricsBroadcaster(io, intervalMs = 3000) {
  let isCollecting = false;

  setInterval(() => {
    if (isCollecting) return;
    if (!io.engine || io.engine.clientsCount === 0) return;

    isCollecting = true;
    execFile(
      'docker',
      ['stats', '--no-stream', '--format', '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}'],
      { timeout: 5000 },
      (err, stdout) => {
        isCollecting = false;
        if (err || !stdout) return;

        const lines = stdout.trim().split('\n');
        const statsMap = {};

        lines.forEach((line) => {
          const parts = line.split('|');
          if (parts.length >= 4) {
            const containerName = parts[0].trim();
            if (containerName.startsWith('mc-server-')) {
              const id = containerName.replace('mc-server-', '');
              statsMap[id] = {
                cpu: parts[1].trim(),
                memUsage: parts[2].trim(),
                memPerc: parts[3].trim()
              };
            }
          }
        });

        io.emit('metrics', statsMap);
      }
    );
  }, intervalMs);
}

module.exports = { startMetricsBroadcaster };
