"""Run from the repo root on Windows after a Tauri build, with Python Playwright.
Uses two disposable WebView2 profiles, a loopback room, and the project's public
OGG fixture. Observes real media timelines while keeping test playback muted.
"""

import hashlib
import json
import math
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave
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
    p.set_default_timeout(4500)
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


def add(p, file, button):
    click(p, ".music-sidebar-footer .btn-primary")
    click(p, ".ml-head-actions .ml-btn-primary")
    p.locator(".ml-root input[type=file]").set_input_files(file)
    snap(p, "add")
    p.get_by_role("button", name=button, exact=True).last.click()
    p.wait_for_selector(".ml-panel", state="hidden", timeout=18000)
    snap(p, "library")
    print("library", p.locator("#music-modal").inner_text()[:90])
    click(p, ".music-modal-head-right button:last-child")


def sample(n):
    f = work / (n + ".wav")
    with wave.open(str(f), "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        w.writeframes(
            b"".join(
                struct.pack("<h", int(450 * math.sin(j * 0.18))) for j in range(16000)
            )
            * 35
        )
    return f


with sync_playwright() as pw:
    try:
        a = launch(0)
        a.fill("#host-port", room_port)
        click(a, "#create-room-btn")
        a.wait_for_timeout(500)
        snap(a, "room")
        join(a)
        b = launch(1)
        b.fill("#join-ip", "127.0.0.1")
        b.fill("#join-port", room_port)
        click(b, "#join-room-btn")
        join(b)
        f = sample("Deneme")
        add(a, f, "Şimdi Çal")
        a.wait_for_timeout(3300)
        print("playing", state(a), state(b), errors)
        snap(a, "play")
        assert state(a)[-1][0] > 1 and state(b)[-1][0] > 1
        assert abs(state(a)[-1][0] - state(b)[-1][0]) < 0.15
        assert not errors
        click(a, '.music-compact [data-tip="Duraklat"]')
        a.wait_for_timeout(350)
        print("paused", state(a), state(b))
        assert state(a)[-1][1] and state(b)[-1][1]
        click(a, '.music-compact [data-tip="Oynat"]')
        a.wait_for_timeout(450)
        assert not state(b)[-1][1]
        h = hashlib.sha256(f.read_bytes()).hexdigest()
        for i in range(2):
            assert (
                work / str(i) / "Ennroll/media/blobs" / h
            ).read_bytes() == f.read_bytes()
        print("cache verified", h)
        f2 = sample("Misafir")
        raw = f2.read_bytes()
        f2.write_bytes(raw[:-2] + b"\0\0")
        add(b, f2, "Sıraya Ekle")
        a.wait_for_timeout(500)
        assert (
            work / "0/Ennroll/media/blobs" / hashlib.sha256(f2.read_bytes()).hexdigest()
        ).exists()
        click(b, ".music-ch-leave-btn")
        b.wait_for_timeout(400)
        assert state(b)[-1][1]
        join(b)
        b.wait_for_timeout(3400)
        print("rejoin", state(a), state(b))
        assert abs(state(a)[-1][0] - state(b)[-1][0]) < 0.15
        assert not errors
        click(a, ".music-sidebar-footer .btn-primary")
        click(a, ".ml-head-actions .ml-btn-primary")
        url = "https://raw.githubusercontent.com/deezwend/ennroll/v1.8.1/src/sounds/jingles_PIZZI02.ogg"
        a.get_by_label("Parça bağlantısı").fill(url)
        a.get_by_role("button", name="Odaya kaydet", exact=True).last.click()
        a.wait_for_selector(".ml-panel", state="hidden", timeout=20000)
        snap(a, "link")

        assert a.locator(".ml-item-title").count() == 3
        sha = hashlib.sha256(
            Path("src/sounds/jingles_PIZZI02.ogg").read_bytes()
        ).hexdigest()
        assert (work / "0/Ennroll/media/blobs" / sha).exists()
        assert (
            a.evaluate(
                "url=>window.__TAURI_INTERNALS__.invoke('download_audio',{url})", url
            )
            == sha
        )
        print("link ok")
        denied = b.evaluate("""async()=>{try {
    await window.__TAURI_INTERNALS__.invoke('send_action',{action:{type:'music',action:{op:'pause',channel:'general'}}})
    return false;
  } catch(e){return String(e).includes('yetkiniz')}}""")
        assert denied and not state(a)[-1][1]
        print("unauthorized pause rejected")
        click(a, ".music-member-chip button")
        a.wait_for_timeout(200)
        click(b, '.music-compact [data-tip="Duraklat"]')
        b.wait_for_timeout(300)
        assert state(a)[-1][1] and state(b)[-1][1]
        click(b, '.music-compact [data-tip="Oynat"]')
        b.wait_for_timeout(250)
        click(a, ".music-modal-head-right button:last-child")
        a.locator(".music-add-ch-btn").click()
        a.locator(".music-create-form input").fill("Sakin")
        a.locator(".music-create-form input").press("Enter")
        b.locator(".music-ch-btn").last.click()
        b.wait_for_timeout(300)
        assert state(b)[-1][1] and not state(a)[-1][1]
        print("channels and DJ ok")
        b.locator(".music-ch-btn").first.click()
        b.wait_for_timeout(500)
        assert not state(b)[-1][1]
        a.evaluate("()=>window.__TAURI_INTERNALS__.invoke('leave_room')")
        b.wait_for_function(
            "document.querySelector('.music-ch-count')?.textContent === '1'"
        )
        b.wait_for_selector('.music-compact [data-tip="Oynat"]:enabled', timeout=15000)
        b.wait_for_timeout(500)
        print("migration", b.locator(".music-sidebar").inner_text(), state(b))
        snap(b, "migration")
        assert b.locator(".music-ch-btn").count() == 2
        assert (
            json.loads((work / "1/Ennroll/active_room.json").read_text("utf8"))["role"]
            == "host"
        )
        assert "Deneme" in b.locator(".music-sidebar").inner_text()
        click(b, '.music-compact [data-tip="Oynat"]')
        b.wait_for_timeout(450)
        assert not state(b)[-1][1]
        print("offline host recovery ok")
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
