// src/services/voice.service.js
import OpenAI from 'openai';
import fs from 'fs/promises';
import path from 'path';

class VoiceService {
  constructor() {
    this.openai = null;
    this.audioCache = new Map();
    
    if (process.env.OPENAI_API_KEY) {
      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY
      });
    }
  }

  /**
   * Convert text to speech and save to file
   */
  async textToSpeech(text, voice = 'alloy', userId) {
    try {
      const voices = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];
      if (!voices.includes(voice)) voice = 'alloy';
      
      const mp3 = await this.openai.audio.speech.create({
        model: 'tts-1',
        voice: voice,
        input: text.substring(0, 4096) // Limit length
      });
      
      const buffer = Buffer.from(await mp3.arrayBuffer());
      const filename = `speech_${Date.now()}_${userId}.mp3`;
      const filepath = path.join(process.cwd(), 'uploads', 'temp', filename);
      
      await fs.mkdir(path.dirname(filepath), { recursive: true });
      await fs.writeFile(filepath, buffer);
      
      this.audioCache.set(filename, {
        buffer,
        text,
        voice,
        userId,
        createdAt: new Date()
      });
      
      return {
        success: true,
        filepath,
        filename,
        size: buffer.length,
        text: text.substring(0, 100) + (text.length > 100 ? '...' : '')
      };
      
    } catch (error) {
      console.error('TTS error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get available voices
   */
  getAvailableVoices() {
    return [
      { id: 'alloy', description: 'Neutral and balanced' },
      { id: 'echo', description: 'Warm and resonant' },
      { id: 'fable', description: 'British accent, storyteller' },
      { id: 'onyx', description: 'Deep and authoritative' },
      { id: 'nova', description: 'Friendly and energetic' },
      { id: 'shimmer', description: 'Clear and precise' }
    ];
  }

  /**
   * Clean up old audio files
   */
  async cleanup(daysOld = 1) {
    const cutoff = Date.now() - (daysOld * 24 * 60 * 60 * 1000);
    const tempDir = path.join(process.cwd(), 'uploads', 'temp');
    
    try {
      const files = await fs.readdir(tempDir);
      let deleted = 0;
      
      for (const file of files) {
        if (file.startsWith('speech_')) {
          const filepath = path.join(tempDir, file);
          const stats = await fs.stat(filepath);
          
          if (stats.mtimeMs < cutoff) {
            await fs.unlink(filepath);
            deleted++;
            this.audioCache.delete(file);
          }
        }
      }
      
      console.log(`🧹 Cleaned up ${deleted} old audio files`);
      return deleted;
      
    } catch (error) {
      console.error('Cleanup error:', error);
      return 0;
    }
  }
}

export default new VoiceService();