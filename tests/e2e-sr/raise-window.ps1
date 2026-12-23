# Bring the test browser's window in front of other applications (#168).
#
# On Windows, Playwright's page.bringToFront() selects the tab but does not
# raise the browser over another application, so NVDA read the title of
# whatever window was in front. helpers.js runs this before each title check.
#
# It raises ONLY a window whose title holds the test site's name and ends
# with the browser's name, the same rule as testWindowCheck() in helpers.js
# (letters and digits only, lower case). With no such window it changes
# nothing. It never names another window in its output.
#
# Input, as environment variables so that no site name is ever parsed as
# PowerShell:
#   EDITRAIL_SR_SITE     the test site's name
#   EDITRAIL_SR_BROWSER  the name at the end of the browser's window titles
#
# Output: one line that says what happened. helpers.js puts it in the error
# when the title check fails.

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public static class EditRailTestWindow {
    private delegate bool EnumProc(IntPtr window, IntPtr data);

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr extraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input {
        public uint type; // 0 is a mouse input.
        public MouseInput mouse;
    }

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] inputs, int size);

    private static string Compact(string text) {
        return Regex.Replace((text ?? "").ToLowerInvariant(), "[^\\p{L}\\p{N}]+", "");
    }

    public static string Raise(string siteName, string browserName) {
        string site = Compact(siteName);
        string browser = Compact(browserName);
        if (site.Length == 0 || browser.Length == 0) {
            // An empty name would match every window.
            return "no site name or browser name was given";
        }
        IntPtr found = IntPtr.Zero;
        // Front to back, so the first match is the one used last.
        EnumWindows(delegate (IntPtr window, IntPtr data) {
            if (!IsWindowVisible(window)) {
                return true;
            }
            StringBuilder text = new StringBuilder(1024);
            GetWindowText(window, text, text.Capacity);
            string title = Compact(text.ToString());
            if (title.EndsWith(browser, StringComparison.Ordinal) && title.Contains(site)) {
                found = window;
                return false;
            }
            return true;
        }, IntPtr.Zero);

        if (found == IntPtr.Zero) {
            return "no window has the site name in a title that ends with the browser name";
        }
        if (GetForegroundWindow() == found) {
            return "the test browser was already in front";
        }
        if (IsIconic(found)) {
            ShowWindow(found, 9); // SW_RESTORE. Only when minimized: it also un-maximizes.
        }
        // Windows lets a process set the foreground window only when that
        // process made the last input. An empty mouse input (no move, no
        // button) counts as one, and no application receives a key.
        SendInput(1, new Input[1], Marshal.SizeOf(typeof(Input)));
        SetForegroundWindow(found);
        for (int i = 0; i < 20; i++) {
            if (GetForegroundWindow() == found) {
                return "raised the test browser";
            }
            Thread.Sleep(50);
        }
        // A Windows notification that has the focus cannot be passed. Seven
        // ways were tried on Windows 11 (2026-12-23), an Alt tap and
        // AttachThreadInput among them. The journey then stops, as it must.
        return "found the test browser, but Windows kept another window in front (if that is a notification, turn on Do not disturb)";
    }
}
'@

[EditRailTestWindow]::Raise($env:EDITRAIL_SR_SITE, $env:EDITRAIL_SR_BROWSER)
