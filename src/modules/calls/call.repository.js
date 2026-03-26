// src/modules/calls/call.repository.js
import db from '../../config/db.js';
import Call from './call.model.js';
import { ObjectId } from 'mongodb';
import crypto from 'crypto';

class CallRepository {
  constructor() {
    this.getCollection = () => {
      if (!db.db) throw new Error('Database not connected');
      return db.db.collection('calls');
    };
  }

  generateCallId() {
    return `call_${crypto.randomBytes(8).toString('hex')}`;
  }

  async create({ callerId, callerUsername, calleeId, calleeUsername }) {
    Call.validate({ callerId, calleeId, callerUsername, calleeUsername });

    const call = {
      callId:          this.generateCallId(),
      callerId:        new ObjectId(callerId),
      callerUsername,
      calleeId:        new ObjectId(calleeId),
      calleeUsername,
      status:          'ringing',    // ringing | active | ended | rejected | missed
      initiatedAt:     new Date(),
      answeredAt:      null,
      endedAt:         null,
      duration:        null,         // seconds
      endedBy:         null,         // 'caller' | 'callee'
    };

    await this.getCollection().insertOne(call);
    console.log(`📞 Call record created: ${call.callId}`);
    return call;
  }

  async findByCallId(callId) {
    return this.getCollection().findOne({ callId });
  }

  async updateStatus(callId, status, extra = {}) {
    return this.getCollection().updateOne(
      { callId },
      { $set: { status, ...extra } }
    );
  }

  async endCall(callId, endedBy) {
    const call = await this.findByCallId(callId);
    if (!call) return null;

    const duration = call.answeredAt
      ? Math.round((Date.now() - new Date(call.answeredAt).getTime()) / 1000)
      : 0;

    await this.updateStatus(callId, 'ended', {
      endedAt: new Date(),
      endedBy,
      duration,
    });

    return { ...call, duration };
  }

  // Active = ringing or connected
  async findActiveByUser(userId) {
    const id = new ObjectId(userId);
    return this.getCollection().findOne({
      $or: [{ callerId: id }, { calleeId: id }],
      status: { $in: ['ringing', 'active'] },
    });
  }

  async getHistory(userId, limit = 20) {
    const id = new ObjectId(userId);
    return this.getCollection()
      .find({
        $or: [{ callerId: id }, { calleeId: id }],
        status: { $in: ['ended', 'rejected', 'missed'] },
      })
      .sort({ initiatedAt: -1 })
      .limit(limit)
      .toArray();
  }

  // Mark ringing calls as missed (called on disconnect)
  async markMissed(calleeId) {
    const id = new ObjectId(calleeId);
    return this.getCollection().updateMany(
      { calleeId: id, status: 'ringing' },
      { $set: { status: 'missed', endedAt: new Date() } }
    );
  }

  // Indexes — call from db.js createIndexes()
  async createIndexes() {
    await this.getCollection().createIndex({ callId: 1 }, { unique: true });
    await this.getCollection().createIndex({ callerId: 1, initiatedAt: -1 });
    await this.getCollection().createIndex({ calleeId: 1, initiatedAt: -1 });
    await this.getCollection().createIndex({ status: 1 });
  }
}

export default new CallRepository();