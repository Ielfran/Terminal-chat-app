import axios from 'axios';

class WebSearchService {
  constructor() {
    // You'll need to sign up for a search API (e.g., SerpAPI, Google Custom Search)
    this.apiKey = process.env.SEARCH_API_KEY;
    this.searchEngine = process.env.SEARCH_ENGINE || 'google';
    this.enabled = !!this.apiKey;
  }

  /**
   * Search the web
   */
  async search(query, numResults = 5) {
    if (!this.enabled) {
      return {
        success: false,
        error: 'Web search not configured. Set SEARCH_API_KEY in .env'
      };
    }
    
    try {
      let results;
      
      switch(this.searchEngine) {
        case 'google':
          results = await this.googleSearch(query, numResults);
          break;
        case 'bing':
          results = await this.bingSearch(query, numResults);
          break;
        case 'serpapi':
          results = await this.serpapiSearch(query, numResults);
          break;
        default:
          results = await this.googleSearch(query, numResults);
      }
      
      return {
        success: true,
        query,
        results,
        total: results.length
      };
      
    } catch (error) {
      console.error('Search error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Google Custom Search
   */
  async googleSearch(query, numResults) {
    const response = await axios.get('https://www.googleapis.com/customsearch/v1', {
      params: {
        key: this.apiKey,
        cx: process.env.GOOGLE_CX, // Custom Search Engine ID
        q: query,
        num: numResults
      }
    });
    
    return response.data.items?.map(item => ({
      title: item.title,
      link: item.link,
      snippet: item.snippet,
      source: 'Google'
    })) || [];
  }

  /**
   * SerpAPI Search
   */
  async serpapiSearch(query, numResults) {
    const response = await axios.get('https://serpapi.com/search', {
      params: {
        api_key: this.apiKey,
        q: query,
        num: numResults,
        engine: 'google'
      }
    });
    
    return response.data.organic_results?.map(result => ({
      title: result.title,
      link: result.link,
      snippet: result.snippet,
      source: 'SerpAPI'
    })) || [];
  }

  /**
   * Bing Search
   */
  async bingSearch(query, numResults) {
    const response = await axios.get('https://api.bing.microsoft.com/v7.0/search', {
      headers: {
        'Ocp-Apim-Subscription-Key': this.apiKey
      },
      params: {
        q: query,
        count: numResults
      }
    });
    
    return response.data.webPages?.value?.map(item => ({
      title: item.name,
      link: item.url,
      snippet: item.snippet,
      source: 'Bing'
    })) || [];
  }

  /**
   * Format search results for AI
   */
  formatResultsForAI(results) {
    if (!results.success || !results.results.length) {
      return "No search results found.";
    }
    
    let formatted = `**Search Results for: "${results.query}"**\n\n`;
    
    results.results.forEach((result, index) => {
      formatted += `${index + 1}. **${result.title}**\n`;
      formatted += `   ${result.snippet}\n`;
      formatted += `   🔗 ${result.link}\n\n`;
    });
    
    return formatted;
  }
}

export default new WebSearchService();