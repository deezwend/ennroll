"""Run from the repo root on Windows after a Tauri build, with Python Playwright.
Downloads real YouTube audio with yt-dlp in two disposable WebView2 profiles, so it
needs internet access. Checks setup, sync, cache reuse and skipping a missing video.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


room_port = str(free_port())
profile = tempfile.TemporaryDirectory(prefix="enmusic-", ignore_cleanup_errors=True)
work = Path(profile.name)
exe = (
    Path("src-tauri/target")
    / (sys.argv[1] if len(sys.argv) > 1 else "release")
    / "ennroll.exe"
)
procs = []
errors = []


def launch(i):
    d = work / str(i)
    d.mkdir()
    port = free_port()
    env = dict(
        os.environ,
        APPDATA=str(d),
        LOCALAPPDATA=str(d),
        WEBVIEW2_USER_DATA_FOLDER=str(d / "web"),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port} --mute-audio",
    )
    proc = subprocess.Popen(
        [str(exe.resolve())], env=env, creationflags=subprocess.CREATE_NO_WINDOW
    )
    procs.append(proc)
    addr = "http://127.0.0.1:" + str(port)
    for _ in range(100):
        try:
            if json.load(urllib.request.urlopen(addr + "/json/list", timeout=1)):
                break
        except (OSError, ValueError):
            if proc.poll() is not None:
                raise RuntimeError("WebView2 process stopped before startup")
        time.sleep(0.15)
    b = pw.chromium.connect_over_cdp(addr)
    p = b.contexts[0].pages[0]
    p.set_default_timeout(15000)
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on(
        "console", lambda m: print(m.type, m.text[:130]) if m.type == "error" else None
    )
    p.wait_for_selector("#create-room-btn")
    p.evaluate(
        """i=>{localStorage.setItem('ennroll_name','Dinleyici '+i);localStorage.setItem('ennroll_last_update_check',Date.now());}""",
        i,
    )
    p.add_init_script(
        """window.sounds=[]; const make=document.createElement.bind(document); document.createElement=(tag,...args)=>{const el=make(tag,...args); if(tag==='audio')window.sounds.push(el);return el}"""
    )
    p.reload()
    p.wait_for_timeout(600)
    print("ready", p.url, errors)
    return p


def snap(p, n):
    p.screenshot(path=str(work / ("music-" + n + ".png")))


def state(p):
    return p.evaluate(
        "sounds.map(a=>[a.currentTime,a.paused,a.duration,a.error?.message])"
    )


def click(p, sel):
    p.locator(sel).first.click()


def join(p):
    click(p, ".music-ch-btn")
    p.wait_for_selector(".music-ch-item.is-joined")


VIDEO = "dQw4w9WgXcQ"
SECOND = "jNQXAC9IVRw"
COLD = "9bZkp7q19f0"
LONG = "HtSuA80QTyo"
MISSING = "aaaaaaaaaaa"
CURRENT = ".music-compact-title"
SUBTITLE = ".music-compact-sub"


def media(i):
    return work / str(i) / "Ennroll/media/blobs"


def wait_playing(p, timeout=240000):
    p.wait_for_function(
        "sounds.some(a => !a.paused && a.currentTime > 0.3)", timeout=timeout
    )


def cached(i):
    folder = media(i)
    return len(list(folder.iterdir())) if folder.exists() else 0


def wait_cached(p, count, timeout=240):
    deadline = time.time() + timeout
    while min(cached(0), cached(1)) < count and time.time() < deadline:
        p.wait_for_timeout(250)
    assert min(cached(0), cached(1)) == count, (cached(0), cached(1))


def track_first_sound(p):
    """Records where each track is when it first becomes audible."""
    p.evaluate("""() => { window.firsts = {}; setInterval(() => { for (const a of sounds)
      if (!a.paused && a.currentTime > 0 && !(a.src in firsts)) firsts[a.src] = a.currentTime }, 20) }""")


def first_sound(p):
    return p.evaluate("firsts[sounds.at(-1).src]")


def position(p):
    return p.evaluate("sounds.at(-1).currentTime")


def add_link(p, video, button, before=None):
    p.get_by_label("Parça bağlantısı").fill("https://youtu.be/" + video)
    p.wait_for_function(
        "!document.querySelector('.ml-preview-title')?.textContent.includes('YouTube V')"
    )
    print("preview", p.locator(".ml-source-preview").inner_text().replace("\n", " | "))
    snap(p, "preview-" + video)
    if before:
        before()
    p.get_by_role("button", name=button, exact=True).last.click()
    p.wait_for_selector(".ml-panel", state="hidden", timeout=300000)


def music(p, **action):
    action.setdefault("channel", "general")
    p.evaluate(
        "action => window.__TAURI_INTERNALS__.invoke('send_action', {action: {type: 'music', action}})",
        action,
    )


with sync_playwright() as pw:
    try:
        a = launch(0)
        a.fill("#host-port", room_port)
        click(a, "#create-room-btn")
        join(a)
        b = launch(1)
        b.fill("#join-ip", "127.0.0.1")
        b.fill("#join-port", room_port)
        click(b, "#join-room-btn")
        join(b)

        for p in (a, b):
            track_first_sound(p)
        assert not a.locator(".ml-tab").count()
        click(a, ".music-sidebar-footer .btn-primary")
        click(a, ".ml-head-actions .ml-btn-primary")
        start = time.time()

        def everyone_has_it():
            wait_cached(a, 1)
            print("pasted link cached for both", round(time.time() - start, 1), "s")

        add_link(a, VIDEO, "Şimdi Çal", everyone_has_it)
        start = time.time()
        for p in (a, b):
            wait_playing(p, 10000)
        print("cached track started in", round(time.time() - start, 1), "s")
        a.wait_for_timeout(3500)
        print("together", state(a), state(b), first_sound(a), first_sound(b))
        assert abs(position(a) - position(b)) < 0.15
        assert first_sound(a) < 1 and first_sound(b) < 1, "both hear the beginning"
        assert "Never Gonna" in b.locator(CURRENT).first.inner_text()
        assert b.locator(".music-compact-badge.has-cover").count()
        assert not a.locator("iframe").count()
        # Every listener has a copy of its own; none of them can fetch it from the host.
        assert len(list(media(0).iterdir())) == 1 and len(list(media(1).iterdir())) == 1
        snap(a, "library")

        start = time.time()
        click(a, ".ml-head-actions .ml-btn-primary")
        add_link(a, SECOND, "Sıraya Ekle")
        print("second download", round(time.time() - start, 1), "s")
        deadline = time.time() + 60
        while len(list(media(1).iterdir())) < 2 and time.time() < deadline:
            b.wait_for_timeout(250)
        assert len(list(media(1).iterdir())) == 2, "the next track is prefetched"
        music(a, op="next")
        start = time.time()
        for p in (a, b):
            p.wait_for_function(
                "sounds.at(-1).duration < 30 && sounds.at(-1).currentTime > 0.1"
            )
        print("prefetched track started in", round(time.time() - start, 2), "s")

        # Without the tools nothing can be downloaded, so this proves the cache is used.
        for i in range(2):
            (work / str(i) / "Ennroll/tools").rename(work / str(i) / "Ennroll/tools-off")
        music(a, op="play", index=0)
        start = time.time()
        for p in (a, b):
            p.wait_for_function(
                "sounds.at(-1).duration > 60 && sounds.at(-1).currentTime > 0.1"
            )
        print("cached replay in", round(time.time() - start, 2), "s")
        for i in range(2):
            (work / str(i) / "Ennroll/tools-off").rename(work / str(i) / "Ennroll/tools")

        # A button pressed right after pasting: both download, then start together.
        click(a, ".ml-head-actions .ml-btn-primary")
        start = time.time()
        add_link(a, COLD, "Şimdi Çal")
        for p in (a, b):
            p.wait_for_function(
                "sounds.at(-1).duration > 240 && sounds.at(-1).currentTime > 0.3",
                timeout=120000,
            )
        print("cold track started in", round(time.time() - start, 1), "s")
        print("first sound", first_sound(a), first_sound(b))
        assert first_sound(a) < 1 and first_sound(b) < 1, "both hear the beginning"

        early = "id => window.__TAURI_INTERNALS__.invoke('prepare_audio', {id, early: true})"
        before = cached(0)
        assert a.evaluate(early, "yt:" + LONG) is False
        assert cached(0) == before
        assert a.evaluate(early, "yt:" + COLD) is True
        print("long videos are not downloaded early")

        missing = {"id": "yt:" + MISSING, "title": "Yok", "artist": "", "duration_ms": 0}
        music(a, op="clear")
        music(a, op="add", track=missing, mode="play")
        music(a, op="enqueue", id="yt:" + SECOND, mode="queue")
        start = time.time()
        for p in (a, b):
            p.wait_for_function(
                "sounds.at(-1).duration < 30 && sounds.at(-1).currentTime > 0.1",
                timeout=90000,
            )
        print("missing video skipped in", round(time.time() - start, 1), "s")
        music(a, op="clear")
        music(a, op="repeat", value="all")
        music(a, op="enqueue", id="yt:" + MISSING, mode="play")
        a.wait_for_selector('.music-compact [data-tip="Oynat"]', timeout=60000)
        print("a queue without playable tracks stops")
        a.wait_for_timeout(2000)
        leftovers = [x.name for i in range(2) for x in (work / str(i) / "Ennroll/tools").glob("tmp-*")]
        assert not leftovers, leftovers
        assert not errors
        print("PASS")
    except Exception:
        print("ERROR", errors)
        for p in ["a", "b"]:
            if p in globals():
                try:
                    snap(globals()[p], p + "fail")
                except (PlaywrightError, OSError) as err:
                    print("No diagnostic screenshot", err)
        raise
    finally:
        for proc in reversed(procs):
            proc.terminate()
            proc.wait()
