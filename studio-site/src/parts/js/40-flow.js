/* ── The flowing part of the page ─────────────────────────────────────────────────────────────────────────
 * Blocks rise into place once, as they are first seen. Nothing waits on this: without it they are simply there. */
try {
  const arriving = $$('.arrive');
  if ('IntersectionObserver' in window && !calm.matches) {
    root.classList.add('moves');
    const seen = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('in'); seen.unobserve(entry.target); }
    }, { rootMargin: '0px 0px -8% 0px', threshold: .08 });
    arriving.forEach(el => seen.observe(el));
    // Focus can reach a block before scrolling does: it arrives then, too.
    document.addEventListener('focusin', event => event.target.closest?.('.arrive')?.classList.add('in'));
  }
} catch (error) {
  console.error('Regent Studio page:', error);
}
