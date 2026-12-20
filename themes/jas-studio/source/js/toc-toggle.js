(() => {
  const outline = document.querySelector('.reading-outline');
  if (!outline) return;

  const summary = outline.querySelector('summary');
  const nav = outline.querySelector('nav');
  const sections = Array.from(nav.querySelectorAll('a'), link => ({
    link, heading: document.getElementById(decodeURIComponent(link.hash.slice(1)))
  })).filter(item => item.heading);
  nav.addEventListener('click', event => {
    if (event.target.closest('a')) outline.open = false;
  });
  document.addEventListener('click', event => {
    if (!outline.contains(event.target)) outline.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && outline.open) {
      outline.open = false;
      summary.focus({preventScroll: true});
    }
  });

  let current;
  let pending = false;
  function update() {
    pending = false;
    if (!outline.open || !sections.length) return;
    let active = sections[0];
    for (const item of sections) {
      if (item.heading.getBoundingClientRect().top > 100) break;
      active = item;
    }
    if (active === current) return;
    if (current) current.link.removeAttribute('aria-current');
    current = active;
    current.link.setAttribute('aria-current', 'location');
    const bounds = nav.getBoundingClientRect();
    const rect = current.link.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      nav.scrollTop += rect.top - bounds.top - bounds.height / 3;
    }
  }
  function schedule() {
    if (!pending) requestAnimationFrame(update);
    pending = true;
  }
  outline.addEventListener('toggle', schedule);
  window.addEventListener('scroll', schedule, {passive: true});
  window.addEventListener('resize', schedule);
  update();
})();
