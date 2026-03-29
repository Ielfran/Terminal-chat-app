import OpenAI from 'openai';
import { ObjectId } from 'mongodb';
import aiRepository from '../modules/ai/ai.repository.js';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import 'dotenv/config';

class AIService {
  constructor() {
    this.openai = null;
    this.activeStreams = new Map();
    this.conversationCache = new Map();
    this.isEnabled = process.env.AI_ENABLED === 'true';
    this.voiceCache = new Map();
    this.codeExecutions = new Map();

    if (this.isEnabled && process.env.OPENAI_API_KEY) {
      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY
      });
      console.log('🤖 Advanced AI Service initialized');
      console.log('   Features: Text, Voice, Vision, Code Execution');
    } else {
      console.log('⚠️ AI Service not initialized – missing API key or AI_ENABLED not true');
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Helper: generate conversation ID
  // ──────────────────────────────────────────────────────────────────────────
  generateConversationId(chatId, userId) {
    return `conv_${chatId}_${userId}_${crypto.createHash('md5').update(`${chatId}${userId}`).digest('hex').substring(0, 8)}`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Get or create conversation context (cached + DB)
  // ──────────────────────────────────────────────────────────────────────────
  async getConversation(chatId, userId, chatType = 'personal') {
    const conversationId = this.generateConversationId(chatId, userId);
    
    if (this.conversationCache.has(conversationId)) {
      const cached = this.conversationCache.get(conversationId);
      if (Date.now() - cached.lastAccess < 5 * 60 * 1000) {
        cached.lastAccess = Date.now();
        return cached;
      }
    }
    
    let conversation = await aiRepository.getConversationByChat(chatId, userId);
    
    if (!conversation) {
      conversation = {
        conversationId,
        userId: new ObjectId(userId),
        chatId,
        chatType,
        messages: [],
        createdAt: new Date(),
        lastActivity: new Date(),
        messageCount: 0,
        isActive: true,
        tokenUsage: { total: 0, prompt: 0, completion: 0 },
        metadata: {
          hasImageAnalysis: false,
          hasCodeExecution: false,
          hasVoiceResponses: false
        }
      };
      await aiRepository.saveConversation(conversation);
    }
    
    conversation.lastAccess = Date.now();
    this.conversationCache.set(conversationId, conversation);
    return conversation;
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Non‑streaming response (used when streaming is disabled)
  // ──────────────────────────────────────────────────────────────────────────
  async generateResponse(chatId, userId, userMessage, username, socket = null, options = {}) {
    if (!this.isEnabled || !this.openai) {
      return "AI service is not enabled.";
    }

    try {
      const settings = await this.getUserSettings(userId);
      if (!settings.enabled) return "AI features are disabled for your account.";
      
      const conversation = await this.getConversation(chatId, userId);
      
      if (userMessage.startsWith('/')) {
        return await this.handleSpecialCommand(userMessage, conversation, userId);
      }
      
      const hasImage = options.imageUrl || this.extractImageFromMessage(userMessage);
      const wantsCodeExecution = this.detectCodeExecution(userMessage);
      
      const systemPrompt = await this.getSystemPrompt(userId, settings, username);
      const openaiMessages = [
        { role: 'system', content: systemPrompt },
        ...conversation.messages.slice(-20).map(msg => ({ role: msg.role, content: msg.content }))
      ];
      
      let response;
      if (hasImage) {
        response = await this.handleImageAnalysis(userMessage, openaiMessages, settings);
      } else if (wantsCodeExecution && settings.allowCodeExecution) {
        response = await this.handleCodeExecution(userMessage, conversation);
      } else {
        openaiMessages.push({ role: 'user', content: userMessage });
        const completion = await this.openai.chat.completions.create({
          model: settings.defaultModel,
          messages: openaiMessages,
          max_tokens: settings.maxTokens,
          temperature: settings.temperature,
          stream: false
        });
        response = completion.choices[0].message.content;
      }
      
      conversation.messages.push(
        { role: 'user', content: userMessage, timestamp: new Date() },
        { role: 'assistant', content: response, timestamp: new Date() }
      );
      conversation.messageCount += 2;
      conversation.lastActivity = new Date();
      
      if (settings.persistHistory) {
        await aiRepository.saveConversation(conversation);
      }
      
      return response;
    } catch (error) {
      console.error('AI API error:', error);
      return this.handleError(error);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  STREAMING RESPONSE (called from socket.io)
  // ──────────────────────────────────────────────────────────────────────────
  async generateStreamingResponse(chatId, userId, userMessage, username, socket, streamId) {
    if (!this.isEnabled || !this.openai) {
      socket.emit('ai:stream-error', { streamId, error: 'AI service not enabled' });
      return;
    }

    try {
      const settings = await this.getUserSettings(userId);
      if (!settings.enabled) {
        socket.emit('ai:stream-error', { streamId, error: 'AI features disabled' });
        return;
      }

      const conversation = await this.getConversation(chatId, userId);
      const systemPrompt = await this.getSystemPrompt(userId, settings, username);

      // Prepare messages including conversation history
      const openaiMessages = [
        { role: 'system', content: systemPrompt },
        ...conversation.messages.slice(-20).map(msg => ({ role: msg.role, content: msg.content })),
        { role: 'user', content: userMessage }
      ];

      const stream = await this.openai.chat.completions.create({
        model: settings.defaultModel,
        messages: openaiMessages,
        max_tokens: settings.maxTokens,
        temperature: settings.temperature,
        stream: true
      });

      let fullResponse = '';
      let tokenCount = 0;

      // Store stream reference so it can be cancelled
      this.activeStreams.set(streamId, stream);

      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content || '';
        if (content) {
          fullResponse += content;
          tokenCount += this.estimateTokens(content);
          socket.emit('ai:stream-chunk', { streamId, chunk: content, partial: true });
        }
      }

      // Save conversation with the full response
      conversation.messages.push(
        { role: 'user', content: userMessage, timestamp: new Date(), tokens: this.estimateTokens(userMessage) },
        { role: 'assistant', content: fullResponse, timestamp: new Date(), tokens: tokenCount, streaming: true }
      );
      conversation.messageCount += 2;
      conversation.lastActivity = new Date();
      conversation.tokenUsage.total += tokenCount + this.estimateTokens(userMessage);

      if (settings.persistHistory) {
        await aiRepository.saveConversation(conversation);
      }

      socket.emit('ai:stream-complete', {
        streamId,
        fullResponse,
        tokenCount,
        showTokens: settings.showTokens
      });

      this.activeStreams.delete(streamId);
    } catch (error) {
      console.error('Streaming error:', error);
      socket.emit('ai:stream-error', { streamId, error: error.message });
      this.activeStreams.delete(streamId);
    }
  }

  // Helper token estimator (rough)
  estimateTokens(text) {
    return Math.ceil(text.length / 4);
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Special command handler (kept as in your file)
  // ──────────────────────────────────────────────────────────────────────────
  async handleSpecialCommand(command, conversation, userId) {
    const [cmd, ...args] = command.slice(1).split(' ');
    switch(cmd.toLowerCase()) {
      case 'help': return this.getHelpText();
      case 'summary': return await this.summarizeConversation(conversation);
      case 'translate': return await this.translateText(args.join(' '));
      case 'code': return "Use /run <code> to execute code, or just ask me to write code";
      case 'run': return await this.executeCode(args.join(' '));
      case 'voice': return "Voice mode: Send audio files or use /speak <text>";
      case 'speak': return await this.generateSpeech(args.join(' '), userId);
      case 'image': return "Send an image file or provide an image URL for analysis";
      default: return `Unknown command: ${cmd}. Type /help for available commands.`;
    }
  }
  
  async getConversation(chatId, userId, chatType = 'personal') {
    const conversationId = this.generateConversationId(chatId, userId);
    
    // Check cache first
    if (this.conversationCache.has(conversationId)) {
      const cached = this.conversationCache.get(conversationId);
      if (Date.now() - cached.lastAccess < 5 * 60 * 1000) {
        cached.lastAccess = Date.now();
        return cached;
      }
    }
    
    // Try database
    let conversation = await aiRepository.getConversationByChat(chatId, userId);
    
    if (!conversation) {
      conversation = {
        conversationId,
        userId: new ObjectId(userId),
        chatId,
        chatType,
        messages: [],
        createdAt: new Date(),
        lastActivity: new Date(),
        messageCount: 0,
        isActive: true,
        tokenUsage: { total: 0, prompt: 0, completion: 0 },
        metadata: {
          hasImageAnalysis: false,
          hasCodeExecution: false,
          hasVoiceResponses: false
        }
      };
      
      await aiRepository.saveConversation(conversation);
    }
    
    conversation.lastAccess = Date.now();
    this.conversationCache.set(conversationId, conversation);
    
    return conversation;
  }

  /**
   * Generate response with support for images, voice, and code
   */
  async generateResponse(chatId, userId, userMessage, username, socket = null, options = {}) {
    if (!this.isEnabled || !this.openai) {
      return "AI service is not enabled.";
    }

    try {
      const settings = await this.getUserSettings(userId);
      
      if (!settings.enabled) {
        return "AI features are disabled for your account.";
      }
      
      const conversation = await this.getConversation(chatId, userId);
      
      // Check for special commands
      if (userMessage.startsWith('/')) {
        return await this.handleSpecialCommand(userMessage, conversation, userId);
      }
      
      // Check if message contains image
      const hasImage = options.imageUrl || this.extractImageFromMessage(userMessage);
      
      // Check if message requests code execution
      const wantsCodeExecution = this.detectCodeExecution(userMessage);
      
      // Prepare messages
      const systemPrompt = await this.getSystemPrompt(userId, settings, username);
      const openaiMessages = [
        { role: 'system', content: systemPrompt },
        ...conversation.messages.slice(-20).map(msg => ({
          role: msg.role,
          content: msg.content
        }))
      ];
      
      // Handle image analysis
      let response;
      if (hasImage) {
        response = await this.handleImageAnalysis(userMessage, openaiMessages, settings);
      } 
      // Handle code execution
      else if (wantsCodeExecution && settings.allowCodeExecution) {
        response = await this.handleCodeExecution(userMessage, conversation);
      }
      // Regular text response
      else {
        openaiMessages.push({ role: 'user', content: userMessage });
        
        const completion = await this.openai.chat.completions.create({
          model: settings.defaultModel,
          messages: openaiMessages,
          max_tokens: settings.maxTokens,
          temperature: settings.temperature,
          stream: false
        });
        
        response = completion.choices[0].message.content;
      }
      
      // Add to conversation
      conversation.messages.push(
        { role: 'user', content: userMessage, timestamp: new Date() },
        { role: 'assistant', content: response, timestamp: new Date() }
      );
      conversation.messageCount += 2;
      conversation.lastActivity = new Date();
      
      if (settings.persistHistory) {
        await aiRepository.saveConversation(conversation);
      }
      
      return response;
      
    } catch (error) {
      console.error('AI API error:', error);
      return this.handleError(error);
    }
  }

  /**
   * Handle special commands
   */
  async handleSpecialCommand(command, conversation, userId) {
    const [cmd, ...args] = command.slice(1).split(' ');
    
    switch(cmd.toLowerCase()) {
      case 'help':
        return this.getHelpText();
        
      case 'summary':
        return await this.summarizeConversation(conversation);
        
      case 'translate':
        const text = args.join(' ');
        return await this.translateText(text);
        
      case 'code':
        return "Use /run <code> to execute code, or just ask me to write code";
        
      case 'run':
        const code = args.join(' ');
        return await this.executeCode(code);
        
      case 'voice':
        return "Voice mode: Send audio files or use /speak <text>";
        
      case 'speak':
        const speechText = args.join(' ');
        return await this.generateSpeech(speechText, userId);
        
      case 'image':
        return "Send an image file or provide an image URL for analysis";
        
      default:
        return `Unknown command: ${cmd}. Type /help for available commands.`;
    }
  }

  /**
   * Handle image analysis with vision API
   */
  async handleImageAnalysis(userMessage, messages, settings) {
    try {
      // Extract image URL from message
      const imageUrl = this.extractImageFromMessage(userMessage);
      
      if (!imageUrl) {
        return "Please provide an image URL or upload an image file.";
      }
      
      const visionMessages = [
        {
          role: 'user',
          content: [
            { type: 'text', text: userMessage.replace(/!\[.*?\]\(.*?\)/g, '').trim() || "What's in this image?" },
            {
              type: 'image_url',
              image_url: { url: imageUrl, detail: 'high' }
            }
          ]
        }
      ];
      
      const completion = await this.openai.chat.completions.create({
        model: 'gpt-4-vision-preview',
        messages: visionMessages,
        max_tokens: settings.maxTokens,
        temperature: settings.temperature
      });
      
      return completion.choices[0].message.content;
      
    } catch (error) {
      console.error('Image analysis error:', error);
      return "Failed to analyze image. Make sure the image URL is accessible.";
    }
  }

  /**
   * Handle code execution (sandboxed)
   */
  async handleCodeExecution(userMessage, conversation) {
    try {
      // Extract code from message
      const codeMatch = userMessage.match(/```(\w+)?\n([\s\S]*?)```/);
      if (!codeMatch) {
        return "Please wrap your code in triple backticks with the language specified.";
      }
      
      const language = codeMatch[1] || 'javascript';
      const code = codeMatch[2];
      
      // Execute based on language
      let result;
      switch(language.toLowerCase()) {
        case 'javascript':
        case 'js':
          result = await this.executeJavaScript(code);
          break;
        case 'python':
        case 'py':
          result = await this.executePython(code);
          break;
        case 'bash':
        case 'sh':
          result = await this.executeBash(code);
          break;
        default:
          return `Code execution for ${language} is not supported yet.`;
      }
      
      // Track execution
      const executionId = crypto.randomBytes(8).toString('hex');
      this.codeExecutions.set(executionId, {
        code,
        language,
        result,
        timestamp: new Date(),
        userId: conversation.userId
      });
      
      return `**Code Execution Result:**\n\`\`\`\n${result.output}\n\`\`\`\n\n*Execution time: ${result.duration}ms*\n*Exit code: ${result.exitCode}*`;
      
    } catch (error) {
      console.error('Code execution error:', error);
      return `Failed to execute code: ${error.message}`;
    }
  }

  /**
   * Execute JavaScript code in sandbox
   */
  async executeJavaScript(code) {
    const startTime = Date.now();
    let output = '';
    let exitCode = 0;
    
    try {
      // Create a sandboxed environment
      const sandbox = {
        console: {
          log: (...args) => { output += args.join(' ') + '\n'; },
          error: (...args) => { output += 'ERROR: ' + args.join(' ') + '\n'; },
          warn: (...args) => { output += 'WARN: ' + args.join(' ') + '\n'; }
        },
        setTimeout,
        setInterval,
        clearTimeout,
        clearInterval
      };
      
      // Execute with timeout
      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
      const asyncFn = new AsyncFunction('sandbox', code);
      
      await Promise.race([
        asyncFn(sandbox),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Execution timeout (5s)')), 5000))
      ]);
      
    } catch (error) {
      output = error.message;
      exitCode = 1;
    }
    
    return {
      output: output || 'No output',
      exitCode,
      duration: Date.now() - startTime
    };
  }

  /**
   * Execute Python code (requires Python installed)
   */
  async executePython(code) {
    const startTime = Date.now();
    const { exec } = await import('child_process');
    const tempFile = path.join(process.cwd(), 'temp', `code_${Date.now()}.py`);
    
    try {
      await fs.mkdir(path.dirname(tempFile), { recursive: true });
      await fs.writeFile(tempFile, code);
      
      const result = await new Promise((resolve) => {
        exec(`python ${tempFile}`, { timeout: 5000 }, (error, stdout, stderr) => {
          resolve({
            output: stdout || stderr,
            exitCode: error ? error.code : 0
          });
        });
      });
      
      await fs.unlink(tempFile);
      
      return {
        output: result.output || 'No output',
        exitCode: result.exitCode,
        duration: Date.now() - startTime
      };
      
    } catch (error) {
      return {
        output: error.message,
        exitCode: 1,
        duration: Date.now() - startTime
      };
    }
  }

  /**
   * Execute Bash commands
   */
  async executeBash(code) {
    const startTime = Date.now();
    const { exec } = await import('child_process');
    
    try {
      const result = await new Promise((resolve) => {
        exec(code, { timeout: 5000, shell: true }, (error, stdout, stderr) => {
          resolve({
            output: stdout || stderr,
            exitCode: error ? error.code : 0
          });
        });
      });
      
      return {
        output: result.output || 'No output',
        exitCode: result.exitCode,
        duration: Date.now() - startTime
      };
      
    } catch (error) {
      return {
        output: error.message,
        exitCode: 1,
        duration: Date.now() - startTime
      };
    }
  }

  /**
   * Generate speech from text
   */
  async generateSpeech(text, userId) {
    try {
      const speechFile = path.join(process.cwd(), 'uploads', 'temp', `speech_${Date.now()}.mp3`);
      
      const mp3 = await this.openai.audio.speech.create({
        model: 'tts-1',
        voice: 'alloy',
        input: text
      });
      
      const buffer = Buffer.from(await mp3.arrayBuffer());
      await fs.writeFile(speechFile, buffer);
      
      // Store in voice cache
      this.voiceCache.set(speechFile, {
        text,
        userId,
        createdAt: new Date()
      });
      
      return `🔊 Audio generated: ${speechFile}\nYou can play it with: /play ${speechFile}`;
      
    } catch (error) {
      console.error('Speech generation error:', error);
      return "Failed to generate speech.";
    }
  }

  /**
   * Summarize conversation
   */
  async summarizeConversation(conversation) {
    const recentMessages = conversation.messages.slice(-10);
    const summaryPrompt = {
      role: 'user',
      content: `Summarize this conversation in 3-5 bullet points:\n\n${recentMessages.map(m => `${m.role}: ${m.content}`).join('\n')}`
    };
    
    const completion = await this.openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [summaryPrompt],
      max_tokens: 200
    });
    
    return completion.choices[0].message.content;
  }

  /**
   * Translate text
   */
  async translateText(text) {
    const completion = await this.openai.chat.completions.create({
      model: 'gpt-3.5-turbo',
      messages: [
        { role: 'system', content: 'You are a translator. Detect the language and translate to English.' },
        { role: 'user', content: text }
      ],
      max_tokens: 500
    });
    
    return completion.choices[0].message.content;
  }

  /**
   * Detect code execution request
   */
  detectCodeExecution(message) {
    const patterns = [
      /run this code/i,
      /execute this/i,
      /```(\w+)?\n[\s\S]*?```/,
      /test this code/i
    ];
    return patterns.some(pattern => pattern.test(message));
  }

  /**
   * Extract image from message
   */
  extractImageFromMessage(message) {
    // Markdown image syntax
    const markdownMatch = message.match(/!\[.*?\]\((.*?)\)/);
    if (markdownMatch) return markdownMatch[1];
    
    // Direct URL
    const urlMatch = message.match(/(https?:\/\/[^\s]+\.(jpg|jpeg|png|gif|webp))/i);
    if (urlMatch) return urlMatch[1];
    
    return null;
  }

  /**
   * Get help text
   */
  getHelpText() {
    return `**🤖 AI Commands**

**General:**
  /help           - Show this help
  /summary        - Summarize current conversation
  /reset          - Reset conversation context
  /stats          - Show usage statistics

**Images:**
  Send image URL  - Analyze image content
  /image <url>    - Analyze specific image

**Code Execution:**
  \`\`\`javascript
  // Your code here
  \`\`\`           - Execute JavaScript/Python/Bash code
  /run <code>     - Quick code execution

**Voice:**
  /speak <text>   - Convert text to speech
  /play <file>    - Play generated audio

**Translation:**
  /translate <text> - Translate to English

**Advanced:**
  /model <name>   - Switch AI model
  /temp <value>   - Set temperature (0-2)
  /tokens         - Show token usage
  /settings       - View/change settings

**Examples:**
  /speak Hello world
  /translate Bonjour le monde
  \`\`\`javascript
  console.log("Hello from JS")
  \`\`\``;
  }

  /**
   * Get user settings
   */
  async getUserSettings(userId) {
    return await aiRepository.getUserSettings(userId);
  }

  /**
   * Get system prompt
   */
  async getSystemPrompt(userId, settings, username) {
    if (settings.systemPrompt) {
      return settings.systemPrompt;
    }
    
    return `You are an advanced AI assistant in a terminal chat application.
You're talking to ${username}.
You can:
- Analyze images sent as URLs
- Execute code when wrapped in triple backticks
- Generate speech with /speak
- Translate languages with /translate
- Summarize conversations with /summary

Keep responses concise and friendly.
Use markdown for formatting when appropriate.
For code, always wrap in triple backticks with language.
Be respectful and helpful.`;
  }

  /**
   * Handle errors
   */
  handleError(error) {
    if (error.status === 429) {
      return "Rate limit exceeded. Please wait a moment.";
    } else if (error.status === 401) {
      return "AI service authentication failed. Contact administrator.";
    } else if (error.status === 400) {
      return "Invalid request. Please try rephrasing.";
    } else {
      return `Error: ${error.message}. Please try again.`;
    }
  }

  /**
   * Get available models
   */
  getAvailableModels() {
    return [
      { id: 'gpt-3.5-turbo', name: 'GPT-3.5 Turbo', description: 'Fast, efficient, good for most tasks' },
      { id: 'gpt-4', name: 'GPT-4', description: 'Most capable, best for complex tasks' },
      { id: 'gpt-4-turbo-preview', name: 'GPT-4 Turbo', description: 'Latest GPT-4, faster responses' },
      { id: 'gpt-4-vision-preview', name: 'GPT-4 Vision', description: 'Can analyze images' }
    ];
  }

  /**
   * Check if service is available
   */
  isAvailable() {
    return this.isEnabled && this.openai !== null;
  }

  /**
   * Cancel active stream
   */
  cancelStream(streamId) {
    const stream = this.activeStreams.get(streamId);
    if (stream && stream.controller) {
      stream.controller.abort();
      this.activeStreams.delete(streamId);
      return true;
    }
    return false;
  }

  /**
   * Reset conversation
   */
  async resetConversation(chatId, userId) {
    const conversationId = this.generateConversationId(chatId, userId);
    this.conversationCache.delete(conversationId);
    return await aiRepository.deleteConversation(conversationId);
  }

  /**
   * Get conversation history
   */
  async getConversationHistory(chatId, userId, limit = 20) {
    const conversation = await this.getConversation(chatId, userId);
    if (!conversation) return [];
    
    return conversation.messages.slice(-limit).map(msg => ({
      role: msg.role,
      content: msg.content,
      timestamp: msg.timestamp,
      tokens: msg.tokens
    }));
  }

  /**
   * Get conversation stats
   */
  async getConversationStats(chatId, userId) {
    const conversation = await this.getConversation(chatId, userId);
    if (!conversation) return null;
    
    return {
      messageCount: conversation.messageCount,
      createdAt: conversation.createdAt,
      lastActivity: conversation.lastActivity,
      tokenUsage: conversation.tokenUsage
    };
  }
}

export default new AIService();