"""Small Win32 GUI helper for manual interactive Krita evidence runs (physical DPI)."""
from __future__ import annotations

import ctypes
import time
from pathlib import Path

import win32api
import win32con
import win32gui
import win32process

try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    pass

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32


def find_window(title_part: str) -> int:
    found: list[int] = []

    def enum(hwnd, _extra):
        if win32gui.IsWindowVisible(hwnd) and title_part.lower() in win32gui.GetWindowText(hwnd).lower():
            found.append(hwnd)

    win32gui.EnumWindows(enum, None)
    if not found:
        raise RuntimeError(f"window not found: {title_part}")
    return found[0]


def focus(title_part: str) -> int:
    hwnd = find_window(title_part)
    fg = win32gui.GetForegroundWindow()
    cur = kernel32.GetCurrentThreadId()
    fg_tid = win32process.GetWindowThreadProcessId(fg)[0]
    tg_tid = win32process.GetWindowThreadProcessId(hwnd)[0]
    for tid in (fg_tid, tg_tid):
        user32.AttachThreadInput(cur, tid, True)
    try:
        win32gui.ShowWindow(hwnd, win32con.SW_MAXIMIZE)
        win32gui.BringWindowToTop(hwnd)
        win32gui.SetForegroundWindow(hwnd)
        try:
            win32gui.SetFocus(hwnd)
        except Exception:
            pass
    finally:
        for tid in (fg_tid, tg_tid):
            user32.AttachThreadInput(cur, tid, False)
    time.sleep(0.45)
    if win32gui.GetForegroundWindow() != hwnd:
        # Alt tap permits SetForegroundWindow for the calling process.
        win32api.keybd_event(win32con.VK_MENU, 0, 0, 0)
        win32api.keybd_event(win32con.VK_MENU, 0, win32con.KEYEVENTF_KEYUP, 0)
        win32gui.SetForegroundWindow(hwnd)
        time.sleep(0.3)
    if win32gui.GetForegroundWindow() != hwnd:
        raise RuntimeError(f"could not focus {title_part}: fg={win32gui.GetWindowText(win32gui.GetForegroundWindow())}")
    return hwnd


def click(x: int, y: int, title_part: str | None = None) -> None:
    if title_part:
        focus(title_part)
    win32api.SetCursorPos((x, y))
    time.sleep(0.08)
    win32api.mouse_event(win32con.MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    time.sleep(0.05)
    win32api.mouse_event(win32con.MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
    time.sleep(0.35)


def key(vk: int, mods: list[int] | None = None, title_part: str | None = None) -> None:
    if title_part:
        focus(title_part)
    mods = mods or []
    for m in mods:
        win32api.keybd_event(m, 0, 0, 0)
        time.sleep(0.03)
    win32api.keybd_event(vk, 0, 0, 0)
    time.sleep(0.05)
    win32api.keybd_event(vk, 0, win32con.KEYEVENTF_KEYUP, 0)
    for m in reversed(mods):
        win32api.keybd_event(m, 0, win32con.KEYEVENTF_KEYUP, 0)
        time.sleep(0.03)
    time.sleep(0.35)


def screenshot(path: Path, title_part: str | None = None) -> None:
    if title_part:
        focus(title_part)
    from PIL import ImageGrab

    ImageGrab.grab().save(path)
