const { broadcastToUser } = require('./sseManager');

function broadcastReaction(participantRows, payload) {
  for (const row of participantRows) {
    broadcastToUser(row.user_id, payload);
  }
}

module.exports = { broadcastReaction };
