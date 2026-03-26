// src/modules/calls/call.signaling.js
//
// Registers all WebRTC signaling events on a socket.
// Called once per socket inside socket.js handleConnection().
//
// Signal flow:
//   1. Browser A  → call:join  { callId, role:'caller' }
//   2. Browser B  → call:join  { callId, role:'callee' }
//   3. Server     → call:ready  (to caller, once both are in the room)
//   4. Browser A  → call:offer  { callId, sdp }
//   5. Server relays → Browser B
//   6. Browser B  → call:answer { callId, sdp }
//   7. Server relays → Browser A
//   8. Both       ↔ call:ice    { callId, candidate }  (relayed by server)
//   9. Either     → call:hangup { callId }
//  10. Server relays hangup, terminal notified via call:ended

export function registerCallEvents(socket, io) {

  // ── Join call room ─────────────────────────────────────────────────────────
  // Called by the browser popup as soon as it connects.

  socket.on('call:join', ({ callId, role }) => {
    if (!callId) return;

    const room = `call:${callId}`;
    socket.join(room);
    socket.callId   = callId;
    socket.callRole = role;

    console.log(`📞 [${socket.username}] joined call room ${callId} as ${role}`);

    // Once both caller and callee have opened their browsers, trigger the offer
    const roomSockets = io.sockets.adapter.rooms.get(room);
    if (roomSockets && roomSockets.size >= 2) {
      // Emit call:ready to the CALLER so they create the SDP offer
      const callerSocket = [...roomSockets].find(sid => {
        const s = io.sockets.sockets.get(sid);
        return s && s.callRole === 'caller';
      });

      if (callerSocket) {
        io.to(callerSocket).emit('call:ready');
        console.log(`✅ Both peers in ${callId} — emitted call:ready to caller`);
      } else {
        // Fallback: tell the other socket to start
        socket.to(room).emit('call:ready');
      }
    }
  });

  // ── SDP offer (caller → callee) ────────────────────────────────────────────

  socket.on('call:offer', ({ callId, sdp }) => {
    if (!callId || !sdp) return;
    socket.to(`call:${callId}`).emit('call:offer', { sdp });
  });

  // ── SDP answer (callee → caller) ───────────────────────────────────────────

  socket.on('call:answer', ({ callId, sdp }) => {
    if (!callId || !sdp) return;
    socket.to(`call:${callId}`).emit('call:answer', { sdp });
  });

  // ── ICE candidates (both directions) ──────────────────────────────────────

  socket.on('call:ice', ({ callId, candidate }) => {
    if (!callId || !candidate) return;
    socket.to(`call:${callId}`).emit('call:ice', { candidate });
  });

  // ── Hangup from browser ────────────────────────────────────────────────────
  // Relay to the other peer's browser.
  // The actual DB update + terminal notification happens via the
  // POST /calls/:callId/end HTTP call that the browser also makes.

  socket.on('call:hangup', ({ callId }) => {
    if (!callId) return;
    socket.to(`call:${callId}`).emit('call:hangup', { callId });
    socket.leave(`call:${callId}`);
  });

  // ── Mute toggle (terminal /mute command → browser) ─────────────────────────
  // Terminal emits call:mute, browser receives it and mutes the audio track.

  socket.on('call:mute', ({ callId, muted }) => {
    if (!callId) return;
    // Emit to the call room so the browser popup picks it up
    io.to(`call:${callId}`).emit('call:mute', { muted });
  });
}