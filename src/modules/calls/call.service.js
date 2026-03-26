// src/modules/calls/call.service.js
import callRepository from './call.repository.js';
import userRepository from '../user/user.repository.js';
import socketServer   from '../../config/socket.js';

class CallService {

  // ── Initiate ──────────────────────────────────────────────────────────────

  async initiateCall(callerId, callerUsername, calleeUsername) {
    // Validate callee exists
    const callee = await userRepository.findByUsername(calleeUsername);
    if (!callee) throw new Error(`User "${calleeUsername}" not found`);
    if (callee._id.toString() === callerId.toString())
      throw new Error('You cannot call yourself');

    // Check neither party is already in a call
    const callerBusy = await callRepository.findActiveByUser(callerId);
    if (callerBusy) throw new Error('You are already in a call. Use /hangup first.');

    const calleeBusy = await callRepository.findActiveByUser(callee._id);
    if (calleeBusy) throw new Error(`${calleeUsername} is already in a call`);

    // Must be online
    const calleeOnline = socketServer.connectedUsers.has(callee._id.toString());
    if (!calleeOnline) throw new Error(`${calleeUsername} is not online`);

    // Create DB record
    const call = await callRepository.create({
      callerId,
      callerUsername,
      calleeId:        callee._id,
      calleeUsername,
    });

    // Notify callee's terminal
    socketServer.io.to(`user:${callee._id}`).emit('call:incoming', {
      callId:      call.callId,
      from:        callerUsername,
      callerId:    callerId.toString(),
      initiatedAt: call.initiatedAt,
    });

    return call;
  }

  // ── Accept ────────────────────────────────────────────────────────────────

  async acceptCall(callId, calleeId, calleeUsername) {
    const call = await callRepository.findByCallId(callId);
    if (!call)                                            throw new Error('Call not found');
    if (call.calleeId.toString() !== calleeId.toString()) throw new Error('Unauthorized');
    if (call.status !== 'ringing')                        throw new Error('Call is no longer ringing');

    await callRepository.updateStatus(callId, 'active', { answeredAt: new Date() });

    // Tell BOTH terminals to open browser popup
    // with= is the name of the OTHER person shown in the popup
    socketServer.io.to(`user:${call.callerId}`).emit('call:browser-open', {
      callId,
      role: 'caller',
      with: calleeUsername,
    });

    socketServer.io.to(`user:${calleeId}`).emit('call:browser-open', {
      callId,
      role: 'callee',
      with: call.callerUsername,
    });

    return call;
  }

  // ── Reject ────────────────────────────────────────────────────────────────

  async rejectCall(callId, calleeId) {
    const call = await callRepository.findByCallId(callId);
    if (!call)                                            throw new Error('Call not found');
    if (call.calleeId.toString() !== calleeId.toString()) throw new Error('Unauthorized');
    if (call.status !== 'ringing')                        throw new Error('Call is no longer ringing');

    await callRepository.updateStatus(callId, 'rejected', { endedAt: new Date() });

    socketServer.io.to(`user:${call.callerId}`).emit('call:rejected', {
      callId,
      by: call.calleeUsername,
    });

    return call;
  }

  // ── End / Hangup ──────────────────────────────────────────────────────────

  async endCall(callId, userId, username) {
    const call = await callRepository.findByCallId(callId);
    if (!call) throw new Error('Call not found');

    const isCaller = call.callerId.toString() === userId.toString();
    const isCallee = call.calleeId.toString() === userId.toString();
    if (!isCaller && !isCallee) throw new Error('Unauthorized');

    const endedBy = isCaller ? 'caller' : 'callee';
    const result  = await callRepository.endCall(callId, endedBy);

    // Notify the other party's terminal
    const otherId = isCaller ? call.calleeId : call.callerId;
    socketServer.io.to(`user:${otherId}`).emit('call:ended', {
      callId,
      by:       username,
      duration: result.duration,
    });

    return result;
  }

  // ── History ───────────────────────────────────────────────────────────────

  async getCallHistory(userId) {
    return callRepository.getHistory(userId);
  }
}

export default new CallService();