/** DeepSeek's structured Search/Fetch APIs, with the host's web providers as fallback. */
export function createCitationWeb({ getKey, getWeb, fetcher = fetch }) {
  async function call(operation, body, signal) {
    const key = await getKey();
    if (!key) return null;
    const response = await fetcher(`https://api.deepseek.com/v1/tools/${operation}`, {
      method: 'POST',
      signal,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    // Never include response bodies or credentials in errors returned to the UI.
    if (!response.ok) throw new Error(`DeepSeek ${operation} HTTP ${response.status}`);
    return response.json();
  }
  async function attempt(operation, body, request, signal) {
    let failure;
    try {
      const data = await call(operation, body, signal);
      if (data) return { data, native: true };
    } catch (error) {
      if (signal?.aborted) throw error;
      failure = error;
    }
    const web = getWeb();
    if (!web?.[operation]) throw failure || new Error('未配置 DeepSeek 或 DSH 检索服务');
    return {
      data: await web[operation](request, signal),
      native: false,
      warning: failure?.message,
    };
  }
  return {
    async search(request, signal) {
      const result = await attempt(
        'search',
        {
          query: Array.from(request.query).slice(0, 128).join(''),
          count: request.maxResults || 6,
          need_content: true,
        },
        request,
        signal,
      );
      return {
        sources: (result.native ? result.data.results : result.data.sources) || [],
        provider: result.native ? 'DeepSeek Search API' : result.data.provider || 'DSH 搜索',
        warning: result.warning,
      };
    },
    async fetch(request, signal) {
      const result = await attempt('fetch', { url: request.url }, request, signal);
      if (result.data.statusCode >= 400) throw new Error(`网页 HTTP ${result.data.statusCode}`);
      let content = result.data.content ?? result.data.body?.content ?? result.data.text ?? '';
      if (result.data.body?.kind === 'html') {
        // Keep citation meta tags, which often carry the publisher's canonical reference.
        const metadata = (content.match(/<meta\b[^>]*>/gi) || [])
          .map((tag) => {
            const attrs = Object.fromEntries(
              [...tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map((match) => [
                match[1].toLowerCase(),
                match[2],
              ]),
            );
            return /citation_|dc\.|prism\.|description|og:title/i.test(
              attrs.name || attrs.property || '',
            )
              ? `${attrs.name || attrs.property}: ${attrs.content || ''}`
              : '';
          })
          .filter(Boolean)
          .join('\n');
        content =
          metadata +
          '\n' +
          content
            .replace(/<(script|style|nav)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
            .replace(/<[^>]*>/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/\s+/g, ' ')
            .trim();
      }
      return {
        ...result.data,
        content,
        provider: result.native ? 'DeepSeek Fetch API' : result.data.provider || 'DSH 网页读取',
        warning: result.warning,
      };
    },
  };
}
