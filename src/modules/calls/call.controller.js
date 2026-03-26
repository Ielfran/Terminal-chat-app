// src/modules/calls/call.controller.js
import callService      from './call.service.js';
import userRepository   from '../user/user.repository.js';

// ── Initiate ────────────────────────────────────────────────────────────────

export const initiateCall = async (req, res) => {
  try {
    const { calleeUsername } = req.body;
    if (!calleeUsername) return res.status(400).json({ error: 'calleeUsername is required' });

    // req.user only has id — look up username
    const caller = await userRepository.findById(req.user.id);
    if (!caller) return res.status(401).json({ error: 'User not found' });

    const call = await callService.initiateCall(req.user.id, caller.username, calleeUsername);

    res.json({
      success: true,
      call: { callId: call.callId, status: call.status, callee: calleeUsername },
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// ── Accept ──────────────────────────────────────────────────────────────────

export const acceptCall = async (req, res) => {
  try {
    const { callId } = req.params;

    const callee = await userRepository.findById(req.user.id);
    if (!callee) return res.status(401).json({ error: 'User not found' });

    await callService.acceptCall(callId, req.user.id, callee.username);
    res.json({ success: true, message: 'Call accepted — opening browser on both ends' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// ── Reject ──────────────────────────────────────────────────────────────────

export const rejectCall = async (req, res) => {
  try {
    const { callId } = req.params;
    await callService.rejectCall(callId, req.user.id);
    res.json({ success: true, message: 'Call rejected' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// ── End / Hangup ─────────────────────────────────────────────────────────────

export const endCall = async (req, res) => {
  try {
    const { callId } = req.params;

    const user = await userRepository.findById(req.user.id);
    if (!user) return res.status(401).json({ error: 'User not found' });

    const result = await callService.endCall(callId, req.user.id, user.username);
    res.json({ success: true, duration: result?.duration ?? 0 });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

// ── History ──────────────────────────────────────────────────────────────────

export const getCallHistory = async (req, res) => {
  try {
    const calls = await callService.getCallHistory(req.user.id);
    res.json({ success: true, calls });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const callController = { initiateCall, acceptCall, rejectCall, endCall, getCallHistory };
export default callController;