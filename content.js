import { Readability } from '@mozilla/readability';

let readerActive = false;
let originalContent = null;
let currentFont = 'sans';
let currentTheme = 'light';
const MODULE_WRAPPER_SELECTOR = '[data-component="mdc-c-module-wrapper"]';

function injectOpenDyslexicFont() {
  if (document.getElementById('library-reader-font-face')) return;
  const style = document.createElement('style');
  style.id = 'library-reader-font-face';
  style.textContent = [
    `@font-face { font-family: 'OpenDyslexic'; src: url('${chrome.runtime.getURL('assets/fonts/OpenDyslexic-Regular.otf')}') format('opentype'); font-weight: normal; font-style: normal; }`,
    `@font-face { font-family: 'OpenDyslexic'; src: url('${chrome.runtime.getURL('assets/fonts/OpenDyslexic-Bold.otf')}') format('opentype'); font-weight: bold; font-style: normal; }`,
    `@font-face { font-family: 'OpenDyslexic'; src: url('${chrome.runtime.getURL('assets/fonts/OpenDyslexic-Italic.otf')}') format('opentype'); font-weight: normal; font-style: italic; }`,
    `@font-face { font-family: 'OpenDyslexic'; src: url('${chrome.runtime.getURL('assets/fonts/OpenDyslexic-BoldItalic.otf')}') format('opentype'); font-weight: bold; font-style: italic; }`,
  ].join('\n');
  (document.head || document.documentElement).appendChild(style);
}

function applyFont(font) {
  const container = document.getElementById('library-reader-container');
  if (!container) return;
  container.classList.remove('font-sans', 'font-serif', 'font-dyslexic');
  container.classList.add(`font-${font}`);
}

function applyTheme(theme) {
  const container = document.getElementById('library-reader-container');
  if (!container) return;

  container.classList.remove('theme-light', 'theme-solarized-dark', 'theme-cb', 'theme-cb-dark');
  container.classList.add(`theme-${theme}`);

  document.documentElement.classList.remove(
    'library-reader-theme-light',
    'library-reader-theme-solarized-dark',
    'library-reader-theme-cb',
    'library-reader-theme-cb-dark'
  );
  document.body.classList.remove(
    'library-reader-theme-light',
    'library-reader-theme-solarized-dark',
    'library-reader-theme-cb',
    'library-reader-theme-cb-dark'
  );
  document.documentElement.classList.add(`library-reader-theme-${theme}`);
  document.body.classList.add(`library-reader-theme-${theme}`);
}

function setExpandableModuleState(button, expanded) {
  const content = button.nextElementSibling;
  if (!content) return;

  button.setAttribute('aria-expanded', String(expanded));
  button.textContent = expanded
    ? 'Hide embedded module'
    : button.dataset.collapsedLabel || 'Show embedded module';
  content.hidden = !expanded;
}

function createExpandableModule(label, contentNode) {
  const wrapper = document.createElement('section');
  wrapper.className = 'reader-embedded-module';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'reader-embedded-module-toggle';
  button.dataset.collapsedLabel = label;
  button.setAttribute('aria-expanded', 'false');
  button.textContent = label;
  button.addEventListener('click', () => {
    const expanded = button.getAttribute('aria-expanded') !== 'true';
    setExpandableModuleState(button, expanded);
  });

  const content = document.createElement('div');
  content.className = 'reader-embedded-module-content';
  content.hidden = true;
  content.appendChild(contentNode);

  wrapper.append(button, content);
  return wrapper;
}

function extractModuleBlocks(module) {
  return Array.from(module.children).filter((child) =>
    /^(H[1-6]|P|UL|OL|BLOCKQUOTE)$/i.test(child.tagName)
  );
}

function createModulePanel(module, variant) {
  const panel = document.createElement('section');
  panel.className = `reader-module-panel reader-module-panel-${variant}`;

  const blocks = extractModuleBlocks(module);
  if (blocks.length) {
    blocks.forEach((block, index) => {
      const clone = block.cloneNode(true);
      if (index === 0) {
        clone.classList.add('reader-module-panel-primary');
      }
      panel.appendChild(clone);
    });
  } else {
    const text = module.textContent.trim();
    if (text) {
      const fallback = document.createElement('p');
      fallback.textContent = text;
      panel.appendChild(fallback);
    }
  }

  return panel;
}

function buildFlipCardModule(root) {
  const cards = Array.from(root.children).filter((child) => child.matches?.('[role="button"]'));
  if (!cards.length) return null;

  const gallery = document.createElement('div');
  gallery.className = 'reader-module-gallery';

  for (const card of cards) {
    const modules = Array.from(card.children).filter((child) => child.matches?.(MODULE_WRAPPER_SELECTOR));
    if (!modules.length) continue;

    const cardNode = document.createElement('article');
    cardNode.className = 'reader-module-card';

    const [frontModule, backModule] = modules;
    cardNode.appendChild(createModulePanel(frontModule || card, 'front'));

    if (backModule) {
      cardNode.appendChild(createModulePanel(backModule, 'back'));
    }

    gallery.appendChild(cardNode);
  }

  if (!gallery.childElementCount) return null;
  return createExpandableModule(`Show embedded cards (${gallery.childElementCount})`, gallery);
}

function buildGenericModule(root) {
  const clone = root.cloneNode(true);
  clone.querySelectorAll('[role]').forEach((node) => node.removeAttribute('role'));
  clone.querySelectorAll('[tabindex]').forEach((node) => node.removeAttribute('tabindex'));
  clone.querySelectorAll('button').forEach((node) => {
    const replacement = document.createElement('div');
    replacement.className = 'reader-module-static-button';
    replacement.innerHTML = node.innerHTML;
    node.replaceWith(replacement);
  });

  const shell = document.createElement('div');
  shell.className = 'reader-generic-module';
  shell.appendChild(clone);
  return createExpandableModule('Show embedded module', shell);
}

function isSuspiciousModule(root) {
  if (!(root instanceof Element)) return false;
  if (root.dataset.moduleName === 'flip-card') return true;
  if (root.dataset.moduleCategory === 'StandalonePromo') return true;

  const childCards = Array.from(root.children).filter((child) => child.matches?.('[role="button"]'));
  return childCards.length >= 2 && childCards.every((child) =>
    Array.from(child.children).some((grandchild) => grandchild.matches?.(MODULE_WRAPPER_SELECTOR))
  );
}

function normalizeEmbeddedModules() {
  const article = document.querySelector('#library-reader-container article');
  if (!article) return;

  const modules = Array.from(article.querySelectorAll(MODULE_WRAPPER_SELECTOR)).filter((root) => {
    if (!isSuspiciousModule(root)) return false;
    return !root.parentElement?.closest(MODULE_WRAPPER_SELECTOR);
  });

  for (const module of modules) {
    const replacement = module.dataset.moduleName === 'flip-card'
      ? buildFlipCardModule(module)
      : buildGenericModule(module);

    if (replacement) {
      module.replaceWith(replacement);
    }
  }
}

function extractReadableContent() {
  const clone = document.cloneNode(true);
  const reader = new Readability(clone);
  const article = reader.parse();
  console.log('Extracted article:', article);

  if (article) {
    const title = article.title ? article.title : null;
    const byline = article.byline ? article.byline : null;
    const content = article.content ? article.content : null;

    return { title, byline, content };
  }
  return null
}

function activateReader() {
  if (readerActive) return;
  originalContent = document.body.innerHTML;
  const readable = extractReadableContent();
  if (!readable) {
    alert("No readable content found.");
    return;
  }
  injectOpenDyslexicFont();
  var readableHTML = `<div id="library-reader-container"><button id="exit-reader">Exit Reader Mode</button>`;
  if (readable.title) {
    readableHTML += `<h1>${readable.title}</h1>`;
  }
  if (readable.byline) {
    readableHTML += `<p class="reader-byline"><i>by ${readable.byline}</i></p>`;
  }
  readableHTML = readableHTML + `<article>${readable.content}</article></div>`;
  document.body.innerHTML = readableHTML;
  normalizeEmbeddedModules();
  applyFont(currentFont);
  applyTheme(currentTheme);
  readerActive = true;
  document.getElementById("exit-reader").addEventListener("click", deactivateReader);
}

function deactivateReader() {
  if (!originalContent) return;
  document.documentElement.classList.remove(
    'library-reader-theme-light',
    'library-reader-theme-solarized-dark',
    'library-reader-theme-cb',
    'library-reader-theme-cb-dark'
  );
  document.body.innerHTML = originalContent;
  document.body.classList.remove(
    'library-reader-theme-light',
    'library-reader-theme-solarized-dark',
    'library-reader-theme-cb',
    'library-reader-theme-cb-dark'
  );
  readerActive = false;
  originalContent = null;
}

// Listen for messages from background
chrome.runtime.onMessage.addListener((request) => {
  if (request.action === "activateReader") {
    activateReader();
  } else if (request.action === "deactivateReader") {
    deactivateReader();
  } else if (request.action === "toggleReaderMode") {
    if (readerActive) {
      deactivateReader();
    } else {
      activateReader();
    }
  } else if (request.action === "updateReaderState") {
    // Optional: auto-activate if domain is enabled
    if (request.enabled && !readerActive) {
      activateReader();
    }
  } else if (request.action === "setFont") {
    currentFont = request.font;
    applyFont(request.font);
  } else if (request.action === "setTheme") {
    currentTheme = request.theme;
    applyTheme(request.theme);
  }
});

// Load preferences and auto-activate for enabled domains
chrome.storage.sync.get(["enabledDomains", "readerFont", "readerTheme"], ({ enabledDomains, readerFont, readerTheme }) => {
  currentFont = readerFont || 'sans';
  currentTheme = readerTheme || 'light';
  const domain = window.location.hostname;
  if ((enabledDomains || []).includes(domain)) {
    setTimeout(activateReader, 500); // slight delay to ensure page loads
  }
});
