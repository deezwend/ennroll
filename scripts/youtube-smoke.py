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
MISSING = "aaaaaaaaaaa"
CURRENT = ".music-compact-title"
SUBTITLE = ".music-compact-sub"


def media(i):
    return work / str(i) / "Ennroll/media/blobs"


def wait_playing(p, timeout=240000):
    p.wait_for_function(
        "sounds.some(a => !a.paused && a.currentTime > 0.3)", timeout=timeout
    )


def position(p):
    return p.evaluate("sounds.at(-1).currentTime")


def add_link(p, video, button):
    p.get_by_label("Parça bağlantısı").fill("https://youtu.be/" + video)
    p.wait_for_function(
        "!document.querySelector('.ml-preview-title')?.textContent.includes('YouTube V')"
    )
    print("preview", p.locator(".ml-source-preview").inner_text().replace("\n", " | "))
    snap(p, "preview-" + video)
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

        a.evaluate(
            """() => { window.notes = new Set(); setInterval(() => {
              const text = document.querySelector('.ml-progress')?.textContent; if (text) notes.add(text) }, 40) }"""
        )
        click(a, ".music-sidebar-footer .btn-primary")
        click(a, ".ml-head-actions .ml-btn-primary")
        start = time.time()
        add_link(a, VIDEO, "Şimdi Çal")
        print("first download with setup", round(time.time() - start, 1), "s")
        notes = a.evaluate("[...notes]")
        print("progress", notes[:3], "...", notes[-3:])
        assert any("İndiriliyor" in n for n in notes)
        wait_playing(a)
        assert position(a) < 6, "the person who adds a track hears its beginning"
        start = time.time()
        b.wait_for_timeout(400)
        print("guest while waiting:", b.locator(SUBTITLE).first.inner_text())
        wait_playing(b)
        b.wait_for_timeout(3500)
        print("guest ready", round(time.time() - start, 1), "s", state(a), state(b))
        assert abs(position(a) - position(b)) < 0.15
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
