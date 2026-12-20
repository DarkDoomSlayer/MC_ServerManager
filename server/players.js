const { GameDig } = require('gamedig');
const db = require('./database');
const serverManager = require('./ServerManager');

function validatePlayerName(playerName) {
  if (typeof playerName !== 'string') {
    throw new Error('Invalid player name');
  }
  const trimmed = playerName.trim();
  if (!/^[a-zA-Z0-9_ .-]{1,32}$/.test(trimmed)) {
    throw new Error('Invalid player name format');
  }
  return trimmed;
}

function stripFormattingCodes(text) {
  return String(text || '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/§[0-9a-fk-or]/gi, '')
    .trim();
}

function parseRconListOutput(rawOutput) {
  const clean = stripFormattingCodes(rawOutput);
  // Matches: "There are 1 of a max of 20 players online: Chuy090"
  // or:      "There are 2/20 players online: Alex, Steve"
  const match = clean.match(/There are\s+(\d+)\s+(?:of a max of\s+|\/\s*)(\d+)\s+players online:?\s*(.*)/i);
  if (!match) return null;

  const online = parseInt(match[1], 10);
  const max = parseInt(match[2], 10);
  const namesPart = (match[3] || '').trim();
  const players = namesPart
    ? namesPart
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean)
        .map((name) => ({ name }))
    : [];

  return { online, max, players };
}

async function getPlayers(serverId) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  // Primary method for Java servers: RCON `list` (works even with enable-query=false)
  if (server.type === 'java') {
    try {
      const output = await serverManager.sendCommand(serverId, 'list');
      const parsed = parseRconListOutput(output);
      if (parsed) return parsed;
    } catch {
      // Fallback to GameDig below
    }
  }

  // Fallback / Bedrock: GameDig query
  try {
    const type = server.type === 'bedrock' ? 'minecraftbedrock' : 'minecraft';
    const state = await GameDig.query({
      type,
      host: '127.0.0.1',
      port: parseInt(server.port, 10)
    });

    const list = Array.isArray(state.players)
      ? state.players.map((p) => (typeof p === 'string' ? { name: p } : { name: p.name || 'Unknown' }))
      : [];

    return {
      online: typeof state.numplayers === 'number' ? state.numplayers : list.length,
      max: state.maxplayers || 20,
      players: list
    };
  } catch {
    return { online: 0, max: 20, players: [], error: 'Unable to query server status' };
  }
}

function kickPlayer(serverId, playerName) {
  const safeName = validatePlayerName(playerName);
  return serverManager.sendCommand(serverId, `kick ${safeName}`);
}

function banPlayer(serverId, playerName) {
  const safeName = validatePlayerName(playerName);
  return serverManager.sendCommand(serverId, `ban ${safeName}`);
}

function opPlayer(serverId, playerName) {
  const safeName = validatePlayerName(playerName);
  return serverManager.sendCommand(serverId, `op ${safeName}`);
}

function deopPlayer(serverId, playerName) {
  const safeName = validatePlayerName(playerName);
  return serverManager.sendCommand(serverId, `deop ${safeName}`);
}

module.exports = {
  getPlayers,
  kickPlayer,
  banPlayer,
  opPlayer,
  deopPlayer
};
