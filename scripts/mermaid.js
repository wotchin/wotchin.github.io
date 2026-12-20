'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Preserve the fence language before highlight.js falls back to plaintext.
const fallback = hexo.config.syntax_highlighter;
hexo.extend.highlight.register('studio', function (code, options) {
  if (options.lang !== 'mermaid') {
    return hexo.extend.highlight.exec(fallback, { context: this, args: [code, options] });
  }
  const escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<pre class="mermaid-source"><code>' + escaped + '</code></pre>';
});
hexo.config.syntax_highlighter = 'studio';

hexo.extend.generator.register('mermaid_bundle', () => ({
  path: 'js/vendor/mermaid.min.js',
  data: () => fs.createReadStream(path.join(path.dirname(require.resolve('mermaid')), 'mermaid.min.js'))
}));
