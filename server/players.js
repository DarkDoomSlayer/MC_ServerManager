const Gamedig = require('gamedig');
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

async function getPlayers(serverId) {
  const server = db.getServer(serverId);
  if (!server) throw new Error('Server not found');

  try {
    const type = server.type === 'bedrock' ? 'minecraftbedrock' : 'minecraft';
    const state = await Gamedig.query({
      type: type,
      host: '127.0.0.1',
      port: parseInt(server.port, 10)
    });

    return {
      online: state.players ? state.players.length : 0,
      max: state.maxplayers,
      players: state.players || []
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
