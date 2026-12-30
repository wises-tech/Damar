'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../../src/ui-platform/browser/runtime');

class FakeNode {
  constructor(tagName = 'div') { this.dataset = {}; this.tagName = tagName; this.children = []; this.parentNode = null; this.className = ''; this.attributes = {}; this.style = { setProperty(name, value) { this[name] = value; } }; this.textContent = ''; }
  append(...nodes) { for (const node of nodes) { node.parentNode = this; this.children.push(node); } }
  replaceChildren(...nodes) { for (const child of this.children) child.parentNode = null; this.children = []; this.append(...nodes); }
  remove() { if (!this.parentNode) return; this.parentNode.children = this.parentNode.children.filter((child) => child !== this); this.parentNode = null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener() {}
  matches(selector) { return selector.startsWith('.') ? this.className.split(' ').includes(selector.slice(1)) : selector === this.tagName.toLowerCase(); }
  querySelector(selector) { for (const child of this.children) { if (child.matches(selector)) return child; const match = child.querySelector(selector); if (match) return match; } return null; }
}

class FakeDocument {
  constructor() { this.app = new FakeNode('div'); this.app.ownerDocument = this; this.app.setAttribute('id', 'app'); this.documentElement = new FakeNode('html'); }
  createElement(tagName) { const node = new FakeNode(tagName); node.ownerDocument = this; return node; }
  querySelector(selector) { return selector === '#app' ? this.app : this.app.querySelector(selector); }
}

class FakeWindow {
  constructor() { this.location = { pathname: '/s/web_dashboard' }; this.listeners = new Set(); this.popstateCallbacks = 0; this.history = { replaceState: (_state, _title, path) => { this.location.pathname = path; }, pushState: (_state, _title, path) => { this.location.pathname = path; } }; }
  addEventListener(type, handler) { if (type === 'popstate') this.listeners.add(handler); }
  removeEventListener(type, handler) { if (type === 'popstate') this.listeners.delete(handler); }
  dispatchPopState() { for (const handler of [...this.listeners]) { this.popstateCallbacks += 1; handler({ type: 'popstate' }); } }
  get activePopstateListeners() { return this.listeners.size; }
}

function runtimeFixture() { const document = new FakeDocument(); const window = new FakeWindow(); return { document, window, runtime: boot(document, window) }; }

test('browser runtime removes popstate listener before post-unmount history events', () => {
  const { document, window, runtime } = runtimeFixture();
  runtime.unmount();
  window.dispatchPopState();
  assert.equal(window.popstateCallbacks, 0);
  assert.equal(window.activePopstateListeners, 0);
  assert.equal(document.app.children.length, 0);
});

test('browser runtime remount receives one popstate callback after one listener is restored', () => {
  const { window, runtime } = runtimeFixture();
  runtime.unmount();
  runtime.mount();
  window.dispatchPopState();
  assert.equal(window.activePopstateListeners, 1);
  assert.equal(window.popstateCallbacks, 1);
});

test('repeated mount is idempotent and never creates a duplicate listener', () => {
  const { window, runtime } = runtimeFixture();
  runtime.mount();
  runtime.mount();
  assert.equal(window.activePopstateListeners, 1);
});

test('repeated unmount is safe and leaves no listener or shell', () => {
  const { document, window, runtime } = runtimeFixture();
  runtime.unmount();
  runtime.unmount();
  assert.equal(window.activePopstateListeners, 0);
  assert.equal(document.app.children.length, 0);
  assert.equal(runtime.mounted, false);
});

test('F1 canonical registered route drives the browser outlet through shared Router', () => {
  const { Router, ROUTES } = require('../../src/ui-platform/routing');
  const document = new FakeDocument(), window = new FakeWindow();
  const custom = { route_id: 'extension.probe', surface: 'web_dashboard', path_pattern: '/s/web_dashboard/probe' };
  const runtime = boot(document, window, { routes: [...ROUTES, custom] });
  assert.ok(runtime.router instanceof Router);
  runtime.router.navigate(custom.path_pattern);
  assert.equal(runtime.router.current.route, custom);
  assert.equal(document.querySelector('.damar-route-outlet').attributes['data-route-id'], custom.route_id);
  assert.equal(document.querySelector('.damar-route-outlet').textContent, 'Route foundation: extension.probe');
  runtime.router.navigate('/s/web_dashboard/entity/project/p1');
  assert.equal(runtime.router.current.route.route_id, 'entity.project');
  assert.equal(document.querySelector('.damar-route-outlet').attributes['data-route-id'], 'entity.project');
});
test('F1 canonical semantic token value change reaches rendered component CSS variables', () => {
  const { tokenStyle, TOKEN_IDS } = require('../../src/ui-platform/tokens');
  const { document, runtime } = runtimeFixture();
  runtime.applyTokens({ 'surface.void': '#123456' });
  assert.equal(document.documentElement.style['--damar-surface-void'], tokenStyle('dark', { 'surface.void': '#123456' })['--damar-surface-void']);
  assert.equal(Object.keys(document.documentElement.style).length - 1, TOKEN_IDS.length);
});
test('F1 canonical W3 priority binding reaches the mounted browser status', () => {
  const { bindVisualState } = require('../../src/ui-platform/stateBinding');
  const { document, runtime } = runtimeFixture();
  for (const projection of [{ presence: 'thinking' }, { mission: { state: 'RUNNING' } }, { verificationPending: true }, { approval: { state: 'PENDING' } }, { mission: { state: 'RUNNING' }, securityAlert: true }, { freshness: 'STALE' }, { offline: true }]) {
    runtime.setState(projection);
    assert.equal(document.querySelector('.damar-state').textContent, bindVisualState(projection).visualState);
  }
});
test('F1 public navigation and binding after unmount are safe no-ops', () => {
  const { document, window, runtime } = runtimeFixture();
  const current = runtime.router.current, path = window.location.pathname;
  runtime.unmount(); runtime.router.navigate('/s/idle_presence'); runtime.setState({ securityAlert: true }); runtime.applyTokens({ 'surface.void': '#abcdef' });
  assert.equal(document.app.children.length, 0); assert.equal(runtime.router.current, current); assert.equal(window.location.pathname, path);
  runtime.mount(); assert.equal(document.app.children.length, 1); runtime.unmount();
});
