// src/modules/calls/call.model.js
class Call {
  static validate(data) {
    if (!data.callerId)       throw new Error('callerId is required');
    if (!data.calleeId)       throw new Error('calleeId is required');
    if (!data.callerUsername) throw new Error('callerUsername is required');
    if (!data.calleeUsername) throw new Error('calleeUsername is required');
    return true;
  }

  static toResponse(call) {
    return {
      callId:        call.callId,
      callerUsername: call.callerUsername,
      calleeUsername: call.calleeUsername,
      status:        call.status,
      initiatedAt:   call.initiatedAt,
      answeredAt:    call.answeredAt,
      endedAt:       call.endedAt,
      duration:      call.duration,
      endedBy:       call.endedBy,
    };
  }
}

export default Call;