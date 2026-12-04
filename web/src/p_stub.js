for (const [id, t] of [['epochs', 'Epochs'], ['epoch', 'Epoch'], ['record', 'Record'], ['token', '$DECAY'], ['docs', 'Docs']]) {
  if (PAGES[id]) continue;
  PAGES[id] = { title: t, mount(root) { root.innerHTML = `<div class="wrap" style="padding-block:120px"><h2 class="engr" style="font:600 48px/1 var(--f-display)">${t}</h2></div>`; } };
}
