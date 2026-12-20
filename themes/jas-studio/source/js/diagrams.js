(async () => {
  if (!window.mermaid) return; // Keep the escaped source readable on load failure.
  const zh = document.documentElement.lang.startsWith('zh');
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    flowchart: { nodeSpacing: 28, rankSpacing: 38, padding: 10, subGraphTitleMargin: {top: 6, bottom: 10} },
    theme: 'base', htmlLabels: false,
    themeVariables: {
      fontFamily: getComputedStyle(document.querySelector('.post-content')).fontFamily,
      primaryColor: '#eaf3ff', primaryBorderColor: '#6395c4', primaryTextColor: '#183551',
      clusterBkg: '#f8fbff', clusterBorder: '#b8cfe4', lineColor: '#517697',
      edgeLabelBackground: '#fff', tertiaryColor: '#eef9f7'
    }
  });
  let index = 0;
  for (const source of document.querySelectorAll('.post-content pre.mermaid-source')) {
    try {
      const {svg} = await mermaid.render('studioDiagram' + index++, source.textContent);
      const figure = document.createElement('figure');
      figure.className = 'diagram';
      const viewport = document.createElement('div');
      viewport.className = 'diagram-scroll';
      viewport.innerHTML = svg;
      const drawing = viewport.querySelector('svg');
      drawing.style.setProperty('--natural-width', drawing.viewBox.baseVal.width + 'px');
      const toggle = document.createElement('button');
      toggle.type = 'button';
      const label = () => {
        const full = figure.classList.contains('natural-size');
        toggle.textContent = full ? (zh ? '适应宽度' : 'Fit width') : (zh ? '查看原尺寸' : 'Actual size');
      };
      toggle.onclick = () => {
        figure.classList.toggle('natural-size');
        label();
      };
      label();
      figure.append(toggle, viewport);
      source.replaceWith(figure);
    } catch (error) {
      console.warn('Mermaid diagram failed to render', error);
    }
  }
})();
