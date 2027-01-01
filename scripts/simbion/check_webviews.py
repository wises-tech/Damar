"""Headless renderer smoke tests. Never contact the owner's Core or any network."""
import json
from pathlib import Path
from urllib.parse import urlsplit, unquote

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2] / "apps/desktop/src"
ORIGIN = "https://fixture.invalid"


def serve(route):
    url = urlsplit(route.request.url)
    path = (ROOT / unquote(url.path).lstrip("/")).resolve()
    if (url.netloc == "fixture.invalid" and path.is_relative_to(ROOT)
            and path.suffix.lower() in {".html", ".css", ".js", ".svg", ".woff2", ".png", ".webp"}
            and path.is_file()):
        route.fulfill(path=path)
    else:
        route.abort()


def test(browser, target):
    context = browser.new_context(service_workers="block")
    context.route("**/*", serve)
    context.route_web_socket("**/*", lambda socket: socket.close())
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)[:160]))
    page.goto(ORIGIN + target, wait_until="domcontentloaded", timeout=15000)
    page.wait_for_timeout(1200)
    if "control" in target:
        checks = dict(api=page.evaluate("typeof window.DamarControl?.executeUi === 'function'"),
                      workspace=page.locator("#mainWorkspaceContent").is_visible())
        page.locator(".skip-link").first.evaluate("e => e.click()")
        checks["focus"] = page.evaluate("document.activeElement.id === 'mainWorkspaceContent'")
    else:
        checks = dict(canvas=page.locator("#orbGlCanvas").count() == 1,
                      voice=page.locator("#presenceVoiceHud").count() == 1)
    context.close()
    return dict(checks=checks, errors=errors)


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)
        results = {path: test(browser, path) for path in
                   ["/control/index.html", "/presence/renderer/idle_present.html"]}
        browser.close()
    print(json.dumps(results, indent=2))
    raise SystemExit(int(any(r["errors"] or not all(r["checks"].values()) for r in results.values())))
