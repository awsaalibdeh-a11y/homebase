// Homebase for Windows: screen time (only active playing/watching), parent locks and grounded apps.
// Built for a computer that more than one child uses: it asks who is using it, and counts, locks and grounds each person separately.
// No scripts, no PowerShell. Run it, type the 6-digit code from Homebase, and it links itself.
//   HomebaseTracker.exe            first run asks for the code; afterwards it just runs from the tray
//   HomebaseTracker.exe --code 123456 [--server https://...]    link without the window
//   HomebaseTracker.exe --remove   take it off this computer
// It also shows family texts, announcements and ringing calls here, like any chat app.
// It never reads your screen, files, passwords or what you type. It only sees which program is in front, the title of
// its window (to tell YouTube from a homework tab) and how long since the mouse or keyboard was last used.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Media;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

/// <summary>
/// A small dark pop-up that Homebase draws itself in the corner of the screen. Windows "balloon" notifications are silently hidden by
/// Focus Assist or notification settings, which made grounding warnings and messages invisible, so important things use this instead.
/// </summary>
class Toast : Form
{
    static readonly List<Toast> open = new List<Toast>();
    [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int a, int b, int c, int d, int e, int f);
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams cp = base.CreateParams; cp.ExStyle |= 0x08000000 | 0x80 | 0x8; return cp; } }   // no focus steal, not in alt-tab, always on top
    readonly System.Windows.Forms.Timer life = new System.Windows.Forms.Timer();

    public Toast(string title, string body, int seconds, string action, Action onAction) : this(title, body, seconds, action == null ? null : new[] { action }, action == null ? null : new Action<int>(delegate (int i) { onAction(); })) { }

    public Toast(string title, string body, int seconds, string[] buttons, Action<int> onPick)
    {
        AutoScaleDimensions = new SizeF(96f, 96f); AutoScaleMode = AutoScaleMode.Dpi;
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual;
        BackColor = Color.White; ForeColor = Color.FromArgb(23, 23, 26); Width = 340;
        int extra = buttons == null ? 0 : (buttons.Length > 2 ? 34 * ((buttons.Length + 1) / 2) + 8 : 42);
        Height = 78 + extra;
        Label t = new Label { Text = title, Left = 16, Top = 10, Width = 308, Height = 24, Font = new Font("Segoe UI Emoji", 10.5f, FontStyle.Bold), ForeColor = Color.FromArgb(23, 23, 26), UseCompatibleTextRendering = false };
        Label b = new Label { Text = body, Left = 16, Top = 34, Width = 308, Height = 38, Font = new Font("Segoe UI Emoji", 9f), ForeColor = Color.FromArgb(98, 98, 107) };
        Controls.Add(t); Controls.Add(b);
        if (buttons != null)
        {
            for (int i = 0; i < buttons.Length; i++)
            {
                int idx = i; bool two = buttons.Length > 1;
                int w = buttons.Length == 1 ? 200 : 148, col = buttons.Length == 1 ? 0 : i % 2, row = buttons.Length == 1 ? 0 : i / 2;
                if (buttons.Length > 2 && buttons.Length % 2 == 1 && i == buttons.Length - 1) { w = 304; col = 0; }
                Button go = new Button { Text = buttons[i], Left = 16 + col * 156, Top = 74 + row * 34, Width = w, Height = 28, AutoSize = false, FlatStyle = FlatStyle.Flat, BackColor = i == 0 ? Color.FromArgb(169, 106, 14) : Color.FromArgb(239, 239, 242), ForeColor = i == 0 ? Color.White : Color.FromArgb(23, 23, 26), Font = new Font("Segoe UI", 9f, FontStyle.Bold) };
                go.FlatAppearance.BorderSize = 0; go.Click += delegate { try { if (onPick != null) onPick(idx); } catch { } Close(); }; Controls.Add(go);
            }
        }
        Click += delegate { Close(); }; t.Click += delegate { Close(); }; b.Click += delegate { Close(); };
        Shown += delegate { Rounded(); Stack(); };
        SizeChanged += delegate { Rounded(); };
        life.Interval = Math.Max(3, seconds) * 1000; life.Tick += delegate { Close(); }; life.Start();
        FormClosed += delegate { open.Remove(this); Stack(); };
        open.Add(this); Stack();
    }

    void Rounded() { try { Region = System.Drawing.Region.FromHrgn(CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 18, 18)); } catch { } }

    // a thin grey outline, so a white pop-up still has an edge on a white window
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        using (var path = new System.Drawing.Drawing2D.GraphicsPath())
        {
            int r = 18; Rectangle rc = new Rectangle(0, 0, Width - 1, Height - 1);
            path.AddArc(rc.X, rc.Y, r, r, 180, 90); path.AddArc(rc.Right - r, rc.Y, r, r, 270, 90); path.AddArc(rc.Right - r, rc.Bottom - r, r, r, 0, 90); path.AddArc(rc.X, rc.Bottom - r, r, r, 90, 90); path.CloseFigure();
            using (Pen p = new Pen(Color.FromArgb(206, 206, 213))) e.Graphics.DrawPath(p, path);
        }
    }

    static void Stack()
    {
        Rectangle wa = Screen.PrimaryScreen.WorkingArea; int y = wa.Bottom - 12;
        for (int i = open.Count - 1; i >= 0; i--) { Toast x = open[i]; y -= x.Height; x.Location = new Point(wa.Right - x.Width - 14, y); y -= 10; }
    }
    public static void Snapshots(string dir)                                              // test helper: draw each pop-up to a picture
    {
        int i = 0; foreach (Toast t in open.ToArray()) { try { using (Bitmap bmp = new Bitmap(t.Width, t.Height)) { t.DrawToBitmap(bmp, new Rectangle(0, 0, t.Width, t.Height)); bmp.Save(Path.Combine(dir, "toast" + (i++) + ".png")); } } catch { } }
    }
    public static void Choose(string title, string body, int seconds, string[] buttons, Action<int> onPick)
    {
        while (open.Count >= 4) open[0].Close();
        new Toast(title, body, seconds, buttons, onPick).Show();
    }
    public static void Show(string title, string body, int seconds, string action, Action onAction)
    {
        while (open.Count >= 4) open[0].Close();
        new Toast(title, body, seconds, action, onAction).Show();
    }
}

/// <summary>
/// An incoming call, the way a phone does it: a big window in the middle of the screen, always on top, with a real ring sound that
/// loops until the call is answered, declined, or goes unanswered. (A notification is easy to miss; this is not.)
/// </summary>
/// <summary>Someone in the family pressed SOS: every screen of this computer turns red with who and where, for 10 seconds.</summary>
class SosWindow : Form
{
    static readonly List<SosWindow> open = new List<SosWindow>();
    readonly string who, where; readonly DateTime started = DateTime.Now; readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer { Interval = 100 };
    bool flash;
    public static void ShowAll(string who, string where, Action openMap)
    {
        foreach (SosWindow w in open.ToArray()) w.Close();
        foreach (Screen sc in Screen.AllScreens) { SosWindow w = new SosWindow(who, where, sc, openMap); open.Add(w); w.Show(); w.Activate(); }
    }
    SosWindow(string who, string where, Screen sc, Action openMap)
    {
        this.who = who; this.where = where;
        FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.Manual; Bounds = sc.Bounds; TopMost = true; ShowInTaskbar = false;
        BackColor = Color.FromArgb(150, 20, 38); DoubleBuffered = true; KeyPreview = true; Cursor = Cursors.Hand;
        Button go = new Button { Text = "Open the map in Opal", Width = 300, Height = 52, FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Color.FromArgb(176, 30, 51), Font = new Font("Segoe UI", 12f, FontStyle.Bold), Cursor = Cursors.Hand };
        go.FlatAppearance.BorderSize = 0; go.Left = (Width - go.Width) / 2; go.Top = Height / 2 + 150;
        go.Click += delegate { CloseAll(); try { openMap(); } catch { } };
        Controls.Add(go);
        Click += delegate { CloseAll(); }; KeyDown += delegate (object s, KeyEventArgs e) { if (e.KeyCode == Keys.Escape) CloseAll(); };
        tick.Tick += delegate { flash = !flash; if ((DateTime.Now - started).TotalSeconds >= 10) CloseAll(); else Invalidate(); };
        tick.Start();
        FormClosed += delegate { tick.Stop(); open.Remove(this); };
    }
    public static void Snapshot(string file)
    {
        using (SosWindow w = new SosWindow("Lina", "🏫 At School", Screen.PrimaryScreen, delegate { }))
        {
            w.Bounds = new Rectangle(0, 0, 1280, 720); w.tick.Stop(); w.flash = true;
            foreach (Control c in w.Controls) { c.Left = (w.Width - c.Width) / 2; c.Top = w.Height / 2 + 150; }
            using (Bitmap bmp = new Bitmap(w.Width, w.Height)) { w.DrawToBitmap(bmp, new Rectangle(0, 0, w.Width, w.Height)); bmp.Save(file); }
        }
    }
    static void CloseAll() { foreach (SosWindow w in open.ToArray()) { try { w.Close(); } catch { } } }
    protected override void OnPaint(PaintEventArgs e)
    {
        Graphics g = e.Graphics; g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
        using (var bg = new System.Drawing.Drawing2D.LinearGradientBrush(ClientRectangle, Color.FromArgb(200, 36, 59), Color.FromArgb(60, 8, 14), 90f)) g.FillRectangle(bg, ClientRectangle);
        if (flash) using (Pen p = new Pen(Color.FromArgb(230, 255, 255, 255), 14)) g.DrawRectangle(p, 7, 7, Width - 14, Height - 14);
        StringFormat c = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        int cy = Height / 2;
        using (Font tag = new Font("Segoe UI", 16f, FontStyle.Bold)) using (Brush wb = new SolidBrush(Color.White)) using (Brush pill = new SolidBrush(Color.White)) using (Brush red = new SolidBrush(Color.FromArgb(176, 30, 51)))
        {
            Rectangle pr = new Rectangle(Width / 2 - 80, cy - 170, 160, 44);
            g.FillRectangle(pill, pr); g.DrawString("SOS", tag, red, pr, c);
            using (Font big = new Font("Segoe UI", Math.Max(34f, Math.Min(72f, Width / 22f)), FontStyle.Bold)) g.DrawString(who + " needs help", big, wb, new Rectangle(0, cy - 110, Width, 120), c);
            using (Font mid = new Font("Segoe UI", 22f, FontStyle.Bold)) g.DrawString(Regex.Replace(where, @"[\uD800-\uDFFF\uFE0F\u200D\u2600-\u27BF]", "").Trim(), mid, wb, new Rectangle(0, cy + 20, Width, 50), c);
            using (Font small = new Font("Segoe UI", 12f)) using (Brush soft = new SolidBrush(Color.FromArgb(210, 255, 255, 255))) g.DrawString("Closes in " + Math.Max(1, (int)Math.Ceiling(10 - (DateTime.Now - started).TotalSeconds)) + " s  ·  click or press Esc to close", small, soft, new Rectangle(0, cy + 80, Width, 30), c);
        }
        double left = Math.Max(0, 1 - (DateTime.Now - started).TotalSeconds / 10);
        using (Brush track = new SolidBrush(Color.FromArgb(70, 255, 255, 255))) g.FillRectangle(track, Width / 2 - 200, cy + 230, 400, 6);
        using (Brush bar = new SolidBrush(Color.White)) g.FillRectangle(bar, Width / 2 - 200, cy + 230, (int)(400 * left), 6);
    }
    protected override bool ShowWithoutActivation { get { return false; } }
}

class RingWindow : Form
{
    [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int a, int b, int c, int d, int e, int f);
    readonly System.Windows.Forms.Timer life = new System.Windows.Forms.Timer(), pulse = new System.Windows.Forms.Timer();
    SoundPlayer ring; int tick;
    public bool Answered;

    // two short warble bursts, then a pause: the classic phone ring, made in memory so nothing needs installing
    static MemoryStream MakeRing()
    {
        int rate = 16000, secs = 4; short[] pcm = new short[rate * secs];
        double[] starts = { 0.0, 0.55 }; double len = 0.4;
        foreach (double st in starts)
            for (int i = 0; i < (int)(len * rate); i++)
            {
                double t = (double)i / rate, env = Math.Min(1.0, Math.Min(t / 0.02, (len - t) / 0.03));
                double v = 0.55 * Math.Sin(2 * Math.PI * 440 * t) + 0.45 * Math.Sin(2 * Math.PI * 480 * t);
                pcm[(int)(st * rate) + i] = (short)(v * env * 16000);
            }
        MemoryStream ms = new MemoryStream(); BinaryWriter w = new BinaryWriter(ms);
        int bytes = pcm.Length * 2;
        w.Write(Encoding.ASCII.GetBytes("RIFF")); w.Write(36 + bytes); w.Write(Encoding.ASCII.GetBytes("WAVEfmt ")); w.Write(16); w.Write((short)1); w.Write((short)1);
        w.Write(rate); w.Write(rate * 2); w.Write((short)2); w.Write((short)16); w.Write(Encoding.ASCII.GetBytes("data")); w.Write(bytes);
        foreach (short p in pcm) w.Write(p);
        w.Flush(); ms.Position = 0; return ms;
    }

    public RingWindow(string name, bool urgent, Action onAnswer, Action onDecline, Func<bool> stillRinging)
    {
        AutoScaleDimensions = new SizeF(96f, 96f); AutoScaleMode = AutoScaleMode.Dpi;
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = true; TopMost = true; StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White; ForeColor = Color.FromArgb(23, 23, 26); Width = 420; Height = 330; Text = "Opal call";
        Label top = new Label { Text = urgent ? "URGENT HOMEBASE CALL" : "HOMEBASE CALL", Left = 0, Top = 22, Width = 420, Height = 22, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Color.FromArgb(110, 110, 120), Font = new Font("Segoe UI", 9f, FontStyle.Bold) };
        Label who = new Label { Text = name, Left = 10, Top = 100, Width = 400, Height = 48, TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Segoe UI Emoji", 22f, FontStyle.Bold) };
        Label sub = new Label { Text = "is calling you…", Left = 0, Top = 150, Width = 420, Height = 26, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Color.FromArgb(98, 98, 107), Font = new Font("Segoe UI", 11f) };
        Controls.Add(top); Controls.Add(who); Controls.Add(sub);
        Button no = new Button { Text = "Decline", Left = 40, Top = 230, Width = 150, Height = 54, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(224, 65, 74), ForeColor = Color.White, Font = new Font("Segoe UI", 13f, FontStyle.Bold) };
        Button yes = new Button { Text = "Answer", Left = 230, Top = 230, Width = 150, Height = 54, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(24, 164, 106), ForeColor = Color.White, Font = new Font("Segoe UI", 13f, FontStyle.Bold) };
        no.FlatAppearance.BorderSize = 0; yes.FlatAppearance.BorderSize = 0;
        no.Click += delegate { try { onDecline(); } catch { } Close(); };
        yes.Click += delegate { Answered = true; try { onAnswer(); } catch { } Close(); };
        Controls.Add(no); Controls.Add(yes); AcceptButton = yes; CancelButton = no;
        Shown += delegate
        {
            try { Region = System.Drawing.Region.FromHrgn(CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 28, 28)); } catch { }
            try { ring = new SoundPlayer(MakeRing()); ring.PlayLooping(); } catch { }                 // loops until the window closes
            Activate(); BringToFront();
        };
        // a soft pulse around the caller so it is obviously alive; and check every 2 s that the call is still ringing
        pulse.Interval = 120; pulse.Tick += delegate { tick++; Invalidate(new Rectangle(110, 40, 200, 60)); }; pulse.Start();
        life.Interval = 2000; life.Tick += delegate { if (tick > 400 || !stillRinging()) Close(); }; life.Start();
        FormClosed += delegate { try { if (ring != null) ring.Stop(); } catch { } pulse.Stop(); life.Stop(); };
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        float r = 22 + (tick % 10) * 2.4f, a = Math.Max(0, 200 - (tick % 10) * 22);
        using (Pen p = new Pen(Color.FromArgb((int)a, 24, 164, 106), 3f)) e.Graphics.DrawEllipse(p, 210 - r, 72 - r, r * 2, r * 2);
        using (Brush b = new SolidBrush(Color.FromArgb(24, 164, 106))) e.Graphics.FillEllipse(b, 210 - 24, 72 - 24, 48, 48);
        using (Font f = new Font("Segoe UI Emoji", 18f)) using (Brush t = new SolidBrush(Color.White)) { SizeF sz = e.Graphics.MeasureString("\U0001F4DE", f); e.Graphics.DrawString("\U0001F4DE", f, t, 210 - sz.Width / 2, 72 - sz.Height / 2); }
    }
}

static class Native
{
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] public struct LII { public uint cb; public uint t; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LII p);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] public static extern bool LockWorkStation();
    // Reading a program's path with only "limited query" rights: it never opens the program's memory. (Process.MainModule does,
    // and anti-tamper in games like Far Cry 5 quits the game when another program reads its memory.)
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    public static string PathOf(int pid)
    {
        IntPtr h = OpenProcess(0x1000, false, (uint)pid); if (h == IntPtr.Zero) return null;      // PROCESS_QUERY_LIMITED_INFORMATION
        try { StringBuilder sb = new StringBuilder(1024); int n = sb.Capacity; return QueryFullProcessImageName(h, 0, sb, ref n) ? sb.ToString() : null; }
        finally { CloseHandle(h); }
    }
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    public static double Idle() { LII l = new LII(); l.cb = (uint)Marshal.SizeOf(l); GetLastInputInfo(ref l); return unchecked((uint)Environment.TickCount - l.t) / 1000.0; }
}

class App : ApplicationContext
{
    public const int Build = 36;                                             // bump with windows/BUILD on the server; computers update themselves when the server's is higher
    const string DefaultServer = "https://opal-production-a971c0d2.up.railway.app";      // Opal moved to Railway (the old Render address still works: same family database)
    const string OldServer = "https://homebase-family.onrender.com";
    const int ActiveSeconds = 150;
    static readonly string Dir = Environment.GetEnvironmentVariable("HB_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Homebase");
    static readonly string Installed = Path.Combine(Dir, "HomebaseTracker.exe");
    static readonly string ConfigFile = Path.Combine(Dir, "config.txt");
    static readonly string LogFile = Path.Combine(Dir, "tracker.log");
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static bool Test { get { return Environment.GetEnvironmentVariable("HB_NO_START") != null; } }

    class Profile { public string Name, Token; }
    readonly List<Profile> profiles = new List<Profile>();
    Profile cur;
    string server = DefaultServer;
    string token { get { return cur == null ? "" : cur.Token; } }
    Control sync;                                                            // lets the background loop open windows on the UI thread
    DateTime lastPrompt = DateTime.MinValue; bool wasAway; DateTime lastApps = DateTime.MinValue; DateTime lastBeat = DateTime.MinValue;
    DateTime quietUntil = DateTime.MinValue;
    volatile string nowDoing = "nothing yet"; volatile string lastFgName = "";
    string TodayFile { get { return Path.Combine(Dir, "today_" + Regex.Replace(cur == null ? "x" : cur.Name, "[^A-Za-z0-9]", "_") + ".txt"); } }
    NotifyIcon tray;
    Dictionary<string, string[]> apps = new Dictionary<string, string[]>();      // key -> label, category, seconds
    string day = DateTime.Now.ToString("yyyy-MM-dd");
    bool dirty; DateTime lastSend = DateTime.MinValue, lastTick = DateTime.Now; int cursor = -1;
    readonly Dictionary<string, DateTime> told = new Dictionary<string, DateTime>();
    volatile bool stopping;
    volatile int ringingCall;                                               // the id of a call that is ringing right now, 0 = none
    readonly HashSet<int> seenCalls = new HashSet<int>();

    static readonly string[] Browsers = { "chrome", "msedge", "firefox", "brave", "opera", "opera_gx", "vivaldi", "iexplore" };
    static readonly string[][] WatchSites = { new[] { "YouTube", "YouTube" }, new[] { "Netflix", "Netflix" }, new[] { "Twitch", "Twitch" }, new[] { "Disney\\+|Disney Plus", "Disney+" },
        new[] { "Prime Video", "Prime Video" }, new[] { "Crunchyroll", "Crunchyroll" }, new[] { "Hulu", "Hulu" }, new[] { "Vimeo", "Vimeo" } };
    static readonly string[][] SocialSites = { new[] { "TikTok", "TikTok" }, new[] { "Instagram", "Instagram" }, new[] { "Facebook", "Facebook" }, new[] { "Snapchat", "Snapchat" },
        new[] { "Reddit", "Reddit" }, new[] { "Twitter|(^|[ \\-])X($|[ \\-])", "X (Twitter)" } };
    static readonly string[] WatchApps = { "vlc", "mpv", "wmplayer", "video.ui", "netflix", "disneyplus", "primevideo", "plex", "kodi", "potplayermini64", "stremio" };
    static readonly Regex GameNames = new Regex("^(minecraft.*|roblox.*|zenlesszonezero|honkai.*|wutheringwaves.*|marvel.*|tarkov|rust|pubg.*|tslgame|warframe.*|destiny2|bf20.*|bf4|bf1|modernwarfare.*|cod.*|warzone.*|callofduty.*|battlefront.*|nba2k.*|madden.*|nfs.*|forza.*|halo.*|gta.*|rdr2|sims4|spore|undertale|deltarune|hollow ?knight|celeste|hades|among ?us|goose ?goose.*|fall ?guys.*|stumble.*|brawl.*|clash.*|supercell.*|subway.*|geometry ?dash|plants ?vs.*|pvz.*|bluestacks.*|hd-player|ldplayer.*|memu.*|nox.*|gameloop|epicgameslauncher_|fortnite.*|valorant.*|overwatch.*|cs2|csgo|dota2|r5apex|gta5|eldenring|terraria|stardew valley|amongus|rocketleague|fallguys.*|palworld.*|hogwarts.*|league of legends|genshinimpact|yuanshen|apex.*|rainbowsix.*|fifa.*|eafc.*|cyberpunk2077|witcher3|skyrim.*|portal2|hl2|left4dead2|tf2|brawlhalla|osu!|lethalcompany|helldivers2|content warning)$", RegexOptions.IgnoreCase);
    static readonly string[] Launchers = { "steam", "steamwebhelper", "epicgameslauncher", "riotclientservices", "riotclientux", "battle.net", "origin", "ubisoftconnect", "gog galaxy", "galaxyclient" };

    [STAThread]
    static void Main(string[] args)
    {
        AppDomain.CurrentDomain.AssemblyResolve += App.ResolveEmbedded;           // the Opal window's web engine libraries are packed inside this exe
        try { Native.SetProcessDPIAware(); } catch { }                              // real pixels on scaled screens, so pop-ups land where they should
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;           // TLS 1.2
        Application.EnableVisualStyles();
        if (args.Length > 0 && args[0] == "--selftest") { SelfTest(); return; }        // runs even while the real tracker is open
        if (args.Length > 0 && args[0] == "--choosetest")                               // shows the "who is using this computer?" pop-up so it can be seen
        {
            Toast.Choose("Who is using this computer?", "So the right person is counted and locked.", 8, new[] { "✓ Aws", "Laith", "Link someone else..." }, delegate (int i) { });
            System.Windows.Forms.Timer sn = new System.Windows.Forms.Timer { Interval = 1200 }; sn.Tick += delegate { sn.Stop(); Toast.Snapshots(Environment.GetEnvironmentVariable("HB_SNAP") ?? Path.GetTempPath()); Application.Exit(); }; sn.Start();
            Application.Run(); return;
        }
        if (args.Length > 0 && args[0] == "--sostest")                                 // shows the SOS screen and saves a picture of it
        {
            SosWindow.Snapshot(Path.Combine(Environment.GetEnvironmentVariable("HB_SNAP") ?? Path.GetTempPath(), "sos.png"));     // drawn off screen: nothing pops up
            return;
        }
        if (args.Length > 0 && args[0] == "--ringtest")                                // shows the ringing window for a few seconds
        {
            RingWindow rw = new RingWindow("Mum \U0001F469", false, delegate { }, delegate { }, delegate { return true; });
            rw.Show();
            System.Windows.Forms.Timer sn = new System.Windows.Forms.Timer { Interval = 1500 }; sn.Tick += delegate { sn.Stop(); try { using (Bitmap bmp = new Bitmap(rw.Width, rw.Height)) { rw.DrawToBitmap(bmp, new Rectangle(0, 0, rw.Width, rw.Height)); bmp.Save(Path.Combine(Environment.GetEnvironmentVariable("HB_SNAP") ?? Path.GetTempPath(), "ring.png")); } } catch { } };
            sn.Start();
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer { Interval = 6000 }; t.Tick += delegate { Application.Exit(); }; t.Start();
            Application.Run(); return;
        }
        if (args.Length > 0 && args[0] == "--popuptest")                                // shows the pop-ups for a few seconds so they can be seen
        {
            Toast.Show("🚫 Roblox is grounded", "Closed because it is grounded until 8:51 PM.", 9, null, null);
            Toast.Show("📞 Mum is calling", "Opal", 9, "Answer in Opal", delegate { });
            Toast.Show("Opal is on", "Counting only playing and watching.", 9, null, null);
            System.Windows.Forms.Timer snap = new System.Windows.Forms.Timer { Interval = 1500 }; snap.Tick += delegate { snap.Stop(); Toast.Snapshots(Environment.GetEnvironmentVariable("HB_SNAP") ?? Path.GetTempPath()); }; snap.Start();
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer { Interval = 11000 }; t.Tick += delegate { Application.Exit(); }; t.Start();
            Application.Run(); return;
        }
        bool created;
        string hbDir = Environment.GetEnvironmentVariable("HB_DIR");                   // tests use their own folder, so they can run beside the real tracker
        using (Mutex mx = new Mutex(true, "Local\\HomebaseTracker" + (hbDir == null ? "" : "_" + Math.Abs(hbDir.GetHashCode())), out created))   // tests use their own folder, so they can run beside the real tracker
        {
            if (!created && args.Contains("--ensure")) return;                         // startup / watchdog launch: one is already running, leave it be
            if (!created && args.Contains("--window") && App.SignalShow()) return;      // the Opal icon: the running copy opens its window
            if (!created)
            {
                // another copy is running, possibly an OLD version. Launching a new one means "update me": stop the old one and take over.
                if (hbDir == null)
                    foreach (Process other in Process.GetProcesses().Where(q => q.ProcessName == "HomebaseTracker" || Regex.IsMatch(q.ProcessName, @"^Opal-\d{6}")))   // also a copy still running from Downloads
                        if (other.Id != Process.GetCurrentProcess().Id) { try { other.Kill(); other.WaitForExit(4000); } catch { } }
                try { created = mx.WaitOne(8000); } catch (AbandonedMutexException) { created = true; }
                if (!created) { if (args.Length == 0) MessageBox.Show("Opal is already running. Look for its icon near the clock.", "Opal"); return; }
            }
            try { Application.Run(new App(args)); }
            catch (Exception e) { Log("fatal: " + e); MessageBox.Show("Something went wrong:\n\n" + e.Message + "\n\nDetails are in " + LogFile, "Opal"); }
        }
    }

    App(string[] args)
    {
        Directory.CreateDirectory(Dir);
        string code = null;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--selftest") { SelfTest(); Environment.Exit(0); }
            if (args[i] == "--remove") { Remove(true); Environment.Exit(0); }
            if (args[i] == "--code" && i + 1 < args.Length) code = args[i + 1];
            if (args[i] == "--server" && i + 1 < args.Length) server = args[i + 1].TrimEnd('/');
        }
        LoadConfig();
        Log("start build " + Build + (args.Length > 0 ? " " + string.Join(" ", args.Where(a => a != "--code")) : ""));
        if (code == null) code = CodeFromFileName();                           // Opal-<code>.exe from the website: link that person, even on a PC that already has others
        bool openWindow = args.Contains("--window") || code != null;
        if (profiles.Count == 0)
        {
            if (code == null) code = AskForCode();
            if (code == null) Environment.Exit(0);
            string err = Claim(code);
            if (err != null) { MessageBox.Show(err, "Opal"); Environment.Exit(1); }
            Install();
        }
        else if (code != null)
        {
            string err = Claim(code);                                          // running it again with a code adds another person
            if (err == null) Install();
            else if (args.Contains("--code")) MessageBox.Show(err, "Opal");
            else Log("old download opened again (" + err + "): just opening Opal");    // an old Opal-<code>.exe from Downloads: the app opens, no error
        }
        if (profiles.Count > 0 && !Test && LastShownBuild() < 34) Install();            // b34: the Opal icons open this app's own window instead of Chrome
        sync = new Control(); sync.CreateControl(); IntPtr force = sync.Handle;
        if (profiles.Count > 1) PickPerson(false);                              // two kids, one laptop: ask who is sitting down
        LoadToday(); LoadCustom();
        MakeTray();
        int was = LastShownBuild();
        if (was > 0 && was != Build) { SetShownBuild(Build); Say("✨ Opal updated", "It updated itself, nothing to reinstall. New: full-screen SOS alerts on every screen, and Opal opens in your own browser.", 12, "Open Opal", delegate { OpenApp(); }); }
        else if (was != Build) { SetShownBuild(Build); Say("Opal is on", (cur == null ? "" : cur.Name + ": ") + "counting only playing and watching. Right-click the icon near the clock to see what it counts.", 10, null, null); }
        new Thread(Loop) { IsBackground = true }.Start();
        ListenForShow();
        if (openWindow && profiles.Count > 0 && Environment.GetEnvironmentVariable("HB_NO_WINDOW") == null) sync.BeginInvoke(new Action(delegate { ShowWindow(null); }));
    }

    // ---------- the Opal window: the app itself, in its own window (Microsoft Edge WebView2), signed in as the linked person
    static string ShowEventName { get { string d = Environment.GetEnvironmentVariable("HB_DIR"); return "Local\\OpalShowWindow" + (d == null ? "" : "_" + Math.Abs(d.GetHashCode())); } }
    public static bool SignalShow() { try { using (EventWaitHandle e = EventWaitHandle.OpenExisting(ShowEventName)) { e.Set(); return true; } } catch { return false; } }
    void ListenForShow()
    {
        EventWaitHandle ev = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
        new Thread(() => { while (!stopping) { if (ev.WaitOne(2000)) { try { sync.BeginInvoke(new Action(delegate { ShowWindow(null); })); } catch { } } } }) { IsBackground = true }.Start();
    }
    void ShowWindow(string path)
    {
        try { OpalWindow.ShowIt(server, cur == null ? null : cur.Token, path, Dir); }
        catch (Exception e) { Log("window: " + e.Message); try { Process.Start(server + (path ?? "/app")); } catch { } }      // no web engine at all: the browser still works
    }
    public static System.Reflection.Assembly ResolveEmbedded(object sender, ResolveEventArgs e)
    {
        string n = new System.Reflection.AssemblyName(e.Name).Name + ".dll";
        using (Stream st = typeof(App).Assembly.GetManifestResourceStream(n))
        {
            if (st == null) return null;
            byte[] b = new byte[st.Length]; int off = 0; while (off < b.Length) { int r = st.Read(b, off, b.Length - off); if (r <= 0) break; off += r; }
            return System.Reflection.Assembly.Load(b);
        }
    }

    // ---------- who is using the computer? (honest and visible: the family can see which person was counted)
    void PickPerson(bool allowLink)
    {
        if (Test) return;
        if (profiles.Count < 2 && !allowLink) return;
        if ((DateTime.Now - lastPrompt).TotalSeconds < 3) return; lastPrompt = DateTime.Now;
        List<string> names = profiles.Select(p => (cur != null && cur.Name == p.Name ? "\u2713 " : "") + p.Name).ToList();
        if (allowLink) names.Add("Link someone else...");
        // a small pop-up in the corner with one button per person: it never takes over the screen, and it goes away by itself (keeping the current person)
        Toast.Choose("Who is using this computer?", "So the right person is counted and locked.", 30, names.ToArray(), delegate (int i)
        {
            if (i < profiles.Count) { if (profiles[i] != cur) Switch(profiles[i]); return; }
            string c = AskForCode(); if (c != null) { string err = Claim(c); if (err != null) MessageBox.Show(err, "Opal"); else PickPerson(false); }
        });
    }

    void Switch(Profile p)
    {
        lock (apps) { if (dirty) { Send(); } SaveToday(); cur = p; apps.Clear(); dirty = false; cursor = -1; told.Clear(); pointsText = ""; nextText = ""; lastFamily = DateTime.MinValue; LoadToday(); }
        SaveConfig();
        Say("Opal", p.Name + " is using this computer.", 4, null, null);
    }

    // ---------- the window that asks for the code
    // The app's "Opal for Windows" button downloads Opal-<6 digits>.exe: the digits are a fresh link code, so nobody types anything.
    static string CodeFromFileName()
    {
        try { Match m = Regex.Match(Path.GetFileNameWithoutExtension(Application.ExecutablePath), @"(\d{6})"); return m.Success ? m.Groups[1].Value : null; } catch { return null; }
    }

    // Opal itself on this computer: an "Opal" icon on the desktop and in Start that opens the app in its own window (Edge or Chrome app mode).
    void OpenApp() { ShowWindow(null); }
    static readonly string[] ChromePaths = { @"C:\Program Files\Google\Chrome\Application\chrome.exe", @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe", @"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" };
    static readonly string[] BravePaths = { @"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe", @"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe", @"%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe" };
    static readonly string[] EdgePaths = { @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", @"C:\Program Files\Microsoft\Edge\Application\msedge.exe" };
    static string FirstThere(string[] paths) { foreach (string b in paths) { string x = Environment.ExpandEnvironmentVariables(b); if (File.Exists(x)) return x; } return null; }
    // Opal opens in the browser the family already uses (and is signed in to): the Windows default if it is Chrome, Brave or Edge.
    static string Browser()
    {
        string prog = "";
        try { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice")) if (k != null) prog = Convert.ToString(k.GetValue("ProgId") ?? ""); } catch { }
        string found = prog.StartsWith("Brave") ? FirstThere(BravePaths) : prog.StartsWith("ChromeHTML") ? FirstThere(ChromePaths) : prog.StartsWith("MSEdge") ? FirstThere(EdgePaths) : null;
        return found ?? FirstThere(ChromePaths) ?? FirstThere(BravePaths) ?? FirstThere(EdgePaths);
    }
    void AppShortcuts()
    {
        try
        {
            Type t = Type.GetTypeFromProgID("WScript.Shell"); dynamic sh = Activator.CreateInstance(t);
            foreach (string dir in new[] { Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.Programs) })
            {
                dynamic l = sh.CreateShortcut(Path.Combine(dir, "Opal.lnk"));
                l.TargetPath = Installed; l.Arguments = "--window"; l.WorkingDirectory = Dir; l.IconLocation = Installed + ",0"; l.Description = "Opal: your family, calm and close"; l.Save();
            }
        }
        catch (Exception e) { Log("shortcuts: " + e.Message); }
    }

    string AskForCode()
    {
        Form f = new Form { Text = "Opal", Width = 420, Height = 290, FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false, MinimizeBox = false, BackColor = Color.FromArgb(18, 18, 20), ForeColor = Color.FromArgb(236, 236, 240), Font = new Font("Segoe UI", 10f) };
        Label title = new Label { Text = "Link this computer to Opal", Font = new Font("Segoe UI", 14f, FontStyle.Bold), Left = 24, Top = 18, Width = 360, Height = 30 };
        Label help = new Label { Text = "In Opal open Kids, tap Computers, then \"Get a link code\". Type the 6 digits you see there.", Left = 24, Top = 56, Width = 360, Height = 50, ForeColor = Color.FromArgb(160, 160, 170) };
        TextBox box = new TextBox { Left = 24, Top = 112, Width = 360, MaxLength = 6, Font = new Font("Consolas", 22f, FontStyle.Bold), TextAlign = HorizontalAlignment.Center, BackColor = Color.FromArgb(10, 10, 11), ForeColor = Color.White, BorderStyle = BorderStyle.FixedSingle };
        Label note = new Label { Text = "It counts only time spent playing or watching, and your family can see exactly the same numbers.", Left = 24, Top = 160, Width = 360, Height = 40, ForeColor = Color.FromArgb(130, 130, 140), Font = new Font("Segoe UI", 8.5f) };
        Button ok = new Button { Text = "Link this computer", Left = 24, Top = 208, Width = 360, Height = 36, BackColor = Color.FromArgb(230, 184, 102), ForeColor = Color.FromArgb(27, 19, 6), FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI", 10f, FontStyle.Bold), DialogResult = DialogResult.OK };
        ok.FlatAppearance.BorderSize = 0;
        f.Controls.AddRange(new Control[] { title, help, box, note, ok }); f.AcceptButton = ok;
        if (f.ShowDialog() != DialogResult.OK) return null;
        return Regex.Replace(box.Text, "\\D", "");
    }

    // ---------- talking to Homebase
    // Mellow rests so the free server can sleep: no background traffic from midnight until the hour the server gives (7 am), nor while
    // the server asks for a rest because the month's free hours are running ahead. Every reply carries X-Rest: "<hour>;<rest until, unix>".
    static int restTo = 0; static long restUntil = 0;
    static bool Night { get { return (DateTime.Now.Hour < restTo || DateTimeOffset.UtcNow.ToUnixTimeSeconds() < restUntil) && Environment.GetEnvironmentVariable("HB_NO_NIGHT") == null; } }
    static void ReadRest(HttpWebResponse x)
    {
        try
        {
            string h = x.Headers["X-Rest"]; if (string.IsNullOrEmpty(h)) return;
            string[] p = h.Split(';'); int to; long until;
            if (p.Length == 2 && int.TryParse(p[0], out to) && long.TryParse(p[1], out until) && to >= 0 && to <= 12 && until >= 0) { restTo = to; restUntil = until; }
        }
        catch { }
    }
    bool nightOk;                                                            // the one send at midnight that closes yesterday
    DateTime lockUntil = DateTime.MinValue;                                  // a parent's lock, remembered so it holds through the night

    string Http(string method, string path, object body, out int status)
    {
        if (Night && !nightOk && !path.StartsWith("/api/devices/claim")) { status = 0; return "{}"; }
        HttpWebRequest r = (HttpWebRequest)WebRequest.Create(server + path);
        r.Method = method; r.Timeout = 20000; r.UserAgent = "HomebaseTracker/1.0";
        if (token != "" && !path.StartsWith("/api/devices/claim")) r.Headers["Authorization"] = "Bearer " + token;
        if (body != null) { byte[] b = Encoding.UTF8.GetBytes(Json.Serialize(body)); r.ContentType = "application/json"; r.ContentLength = b.Length; using (Stream s = r.GetRequestStream()) s.Write(b, 0, b.Length); }
        try { using (HttpWebResponse x = (HttpWebResponse)r.GetResponse()) { status = (int)x.StatusCode; ReadRest(x); using (StreamReader sr = new StreamReader(x.GetResponseStream())) return sr.ReadToEnd(); } }
        catch (WebException e) { HttpWebResponse x = e.Response as HttpWebResponse; if (x == null) throw; status = (int)x.StatusCode; using (StreamReader sr = new StreamReader(x.GetResponseStream())) return sr.ReadToEnd(); }
    }

    string Claim(string code)
    {
        try
        {
            int st; string txt = Http("POST", "/api/devices/claim", new Dictionary<string, object> { { "code", code }, { "name", Environment.MachineName }, { "kind", "windows" } }, out st);
            Dictionary<string, object> d = Json.Deserialize<Dictionary<string, object>>(txt);
            if (st != 200) return d.ContainsKey("error") ? d["error"].ToString() : "That did not work. Make a new code in Opal.";
            var mem = d.ContainsKey("member") ? d["member"] as Dictionary<string, object> : null;
            string name = mem != null && mem.ContainsKey("name") ? mem["name"].ToString() : "Me";
            Profile existing = profiles.FirstOrDefault(p => p.Name == name);
            if (existing != null) existing.Token = d["token"].ToString(); else { existing = new Profile { Name = name, Token = d["token"].ToString() }; profiles.Add(existing); }
            cur = existing; SaveConfig(); return null;
        }
        catch (Exception e) { Log("claim: " + e.Message); return "Could not reach Opal. Check the internet and try again. (The first try can take a minute while it wakes up.)"; }
    }

    // ---------- saving things
    void LoadConfig()
    {
        if (!File.Exists(ConfigFile)) return;
        string active = "";
        foreach (string line in File.ReadAllLines(ConfigFile))
        {
            int i = line.IndexOf('='); if (i < 0) continue; string k = line.Substring(0, i), v = line.Substring(i + 1);
            if (k == "server" && v != "") server = v.TrimEnd('/') == OldServer ? DefaultServer : v;
            if (k == "active") active = v;
            if (k == "profile")
            {
                int bar = v.IndexOf('|'); if (bar < 0) continue;
                try { profiles.Add(new Profile { Name = v.Substring(0, bar), Token = Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(v.Substring(bar + 1)), null, DataProtectionScope.CurrentUser)) }); } catch { }
            }
            if (k == "token")                                                      // the first version kept one person
            {
                try { profiles.Add(new Profile { Name = "Me", Token = Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(v), null, DataProtectionScope.CurrentUser)) }); } catch { }
            }
        }
        cur = profiles.FirstOrDefault(p => p.Name == active) ?? (profiles.Count > 0 ? profiles[0] : null);
        string forced = Environment.GetEnvironmentVariable("HB_ACTIVE");           // tests only
        if (forced != null) cur = profiles.FirstOrDefault(p => p.Name == forced) ?? cur;
    }
    void SaveConfig()
    {
        Directory.CreateDirectory(Dir);
        List<string> lines = new List<string> { "server=" + server, "active=" + (cur == null ? "" : cur.Name) };
        foreach (Profile p in profiles) lines.Add("profile=" + p.Name + "|" + Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(p.Token), null, DataProtectionScope.CurrentUser)));
        File.WriteAllLines(ConfigFile, lines.ToArray());
    }
    void LoadToday()
    {
        try
        {
            if (!File.Exists(TodayFile)) return;
            string[] lines = File.ReadAllLines(TodayFile); if (lines.Length == 0 || lines[0] != day) return;
            foreach (string l in lines.Skip(1)) { string[] p = l.Split('|'); if (p.Length == 4) apps[p[0]] = new[] { p[1], p[2], p[3] }; }
        }
        catch { }
    }
    void SaveToday() { try { File.WriteAllLines(TodayFile, new[] { day }.Concat(apps.Select(kv => kv.Key + "|" + kv.Value[0] + "|" + kv.Value[1] + "|" + kv.Value[2]))); } catch { } }
    static void Log(string s) { try { Directory.CreateDirectory(Dir); File.AppendAllText(LogFile, DateTime.Now + " " + s + Environment.NewLine); } catch { } }

    // ---------- install and remove
    // Windows sometimes skips startup programs (after an update restart, for one), so a per-user scheduled task
    // starts the tracker every 15 minutes if it is not running. With --ensure a running copy is left alone.
    static void Watchdog(bool on)
    {
        // The task's program must be stored WITHOUT quotes: schtasks /TR "\"path\" --ensure" saved a quoted path that Windows
        // then could not find (0x80070002), so the watchdog never ran. PowerShell's task cmdlets keep the path and the
        // argument apart. The old "Opal" task is removed either way.
        try
        {
            string ps = "Unregister-ScheduledTask -TaskName 'Mellow screen time' -Confirm:$false -ErrorAction SilentlyContinue; "
                + (on ? "$a = New-ScheduledTaskAction -Execute '" + Installed.Replace("'", "''") + "' -Argument '--ensure' -WorkingDirectory '" + Dir.Replace("'", "''") + "'; "
                      + "$t = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 15); "
                      + "$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 0); "
                      + "Register-ScheduledTask -TaskName 'Opal screen time' -Action $a -Trigger $t -Settings $s -Force | Out-Null"
                   : "Unregister-ScheduledTask -TaskName 'Opal screen time' -Confirm:$false -ErrorAction SilentlyContinue");
            using (Process p = Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command \"" + ps + "\"") { CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true }))
            { p.WaitForExit(20000); string e2 = p.StandardError.ReadToEnd().Trim(); if (on && e2.Length > 0) Log("watchdog: " + e2); }
        }
        catch (Exception e) { Log("watchdog: " + e.Message); }
    }

    void Install()
    {
        try
        {
            Directory.CreateDirectory(Dir);
            string me = Process.GetCurrentProcess().MainModule.FileName;
            if (!string.Equals(me, Installed, StringComparison.OrdinalIgnoreCase)) File.Copy(me, Installed, true);
            if (!Test)
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run", true)) k.SetValue("HomebaseTracker", "\"" + Installed + "\" --ensure");
                Watchdog(true);
                AppShortcuts();
            }
        }
        catch (Exception e) { Log("install: " + e.Message); }
    }
    static void Remove(bool ask)
    {
        if (ask && MessageBox.Show("Take Opal off this computer?", "Opal", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
        try { using (RegistryKey k = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run", true)) if (k != null) k.DeleteValue("HomebaseTracker", false); } catch { }
        Watchdog(false);
        try { File.Delete(ConfigFile); foreach (string f in Directory.GetFiles(Dir, "today_*.txt")) File.Delete(f); } catch { }
        if (ask) MessageBox.Show("Done. Opal is removed from this computer.", "Opal");
    }

    // ---------- the icon near the clock (always visible: nothing is hidden)
    void MakeTray()
    {
        ContextMenuStrip m = new ContextMenuStrip();
        ToolStripMenuItem who = new ToolStripMenuItem("Opal is on"); who.Enabled = false; m.Items.Add(who);
        ToolStripMenuItem pts = new ToolStripMenuItem(""); pts.Enabled = false; pts.Visible = false; m.Items.Add(pts);
        ToolStripMenuItem nextp = new ToolStripMenuItem(""); nextp.Enabled = false; nextp.Visible = false; m.Items.Add(nextp);
        ToolStripMenuItem today = new ToolStripMenuItem("Today: counting...");
        ToolStripMenuItem grounded = new ToolStripMenuItem("Grounded apps: none");
        grounded.Enabled = false; m.Items.Add(grounded);
        m.Items.Add(today);
        ToolStripMenuItem quiet = new ToolStripMenuItem("Pause everyday pop-ups for 1 hour");
        quiet.Click += delegate { if (DateTime.Now < quietUntil) { quietUntil = DateTime.MinValue; Toast.Show("Pop-ups are back on", "", 4, null, null); } else { quietUntil = DateTime.Now.AddHours(1); Toast.Show("Quiet for an hour", "Calls, grounding and announcements still show.", 5, null, null); } };
        m.Items.Add(quiet);
        ToolStripMenuItem addGame = new ToolStripMenuItem("Count the app I was just in as playing");
        addGame.Click += delegate { AddCustom("play"); };
        ToolStripMenuItem addVid = new ToolStripMenuItem("Count the app I was just in as watching");
        addVid.Click += delegate { AddCustom("watch"); };
        m.Items.Add(addGame); m.Items.Add(addVid);
        ToolStripMenuItem doing = new ToolStripMenuItem("What am I counting now?");
        doing.Click += delegate { Say("Right now", nowDoing, 8, null, null); };
        m.Items.Add(doing);
        m.Items.Add("Who is using this computer...", null, delegate { sync.BeginInvoke(new Action(delegate { PickPerson(true); })); });
        m.Items.Add("Open Opal", null, delegate { OpenApp(); });
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Remove from this computer", null, delegate { Remove(true); Quit(); });
        m.Opening += delegate { quiet.Text = DateTime.Now < quietUntil ? "Turn pop-ups back on" : "Pause everyday pop-ups for 1 hour"; grounded.Text = groundedNow.Count == 0 ? "Grounded apps: none" : "Grounded: " + string.Join(", ", groundedNow.ToArray()); who.Text = cur == null ? "Opal is on" : "Counting for " + cur.Name; pts.Text = pointsText; pts.Visible = pointsText != ""; nextp.Text = nextText; nextp.Visible = nextText != ""; today.Text = "Today: " + Duration(Total()) + " playing or watching"; };
        tray = new NotifyIcon { Icon = MellowIcon(), Text = "Opal", Visible = true, ContextMenuStrip = m };
        tray.DoubleClick += delegate { ShowWindow(null); };
        tray.BalloonTipClicked += delegate { Open(pendingOpen ?? "/app"); pendingOpen = null; };
    }
    // what the tray menu shows besides screen time: my points to spend and the next family plan (refreshed every few minutes, never blocks the loop)
    string pointsText = "", nextText = "";
    DateTime lastFamily = DateTime.MinValue;
    static string Str(Dictionary<string, object> d, string k) { return d != null && d.ContainsKey(k) && d[k] != null ? Convert.ToString(d[k]) : ""; }
    static double Num(Dictionary<string, object> d, string k) { double v; return d != null && d.ContainsKey(k) && d[k] != null && double.TryParse(Convert.ToString(d[k], System.Globalization.CultureInfo.InvariantCulture), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v) ? v : 0; }
    public static string WhenText(double start)
    {
        DateTime t = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(start).ToLocalTime();
        if (t < DateTime.Now) return "happening now";
        int days = (int)Math.Round((t.Date - DateTime.Now.Date).TotalDays); string clock = t.ToString("t");
        if (days == 0) return "today " + clock;
        if (days == 1) return "tomorrow " + clock;
        return days < 7 ? t.ToString("dddd") + " " + clock : t.ToString("ddd d MMM") + " " + clock;
    }
    void RefreshFamily()
    {
        int st;
        string r = Http("GET", "/api/rewards", null, out st);
        if (st == 200)
        {
            var d = Json.Deserialize<Dictionary<string, object>>(r); pointsText = "";
            if (d.ContainsKey("mine") && d["mine"] != null)
            {
                pointsText = "\u2B50 " + Convert.ToInt32(d["mine"]) + " points to spend";
                int streak = d.ContainsKey("my_streak") && d["my_streak"] != null ? Convert.ToInt32(d["my_streak"]) : 0;
                int extra = d.ContainsKey("my_bonus") && d["my_bonus"] != null ? Convert.ToInt32(d["my_bonus"]) : 0;
                if (streak > 0) pointsText += "   \U0001F525 " + streak + (streak == 1 ? " day" : " days");
                if (extra > 0) pointsText += "   \u23F1 +" + extra + " min today";
            }
        }
        string p = Http("GET", "/api/plans", null, out st);
        if (st == 200)
        {
            var d = Json.Deserialize<Dictionary<string, object>>(p); nextText = "";
            var list = d.ContainsKey("plans") ? d["plans"] as System.Collections.ArrayList : null;
            if (list != null && list.Count > 0) { var first = list[0] as Dictionary<string, object>; if (first != null) nextText = "\U0001F4C5 Next: " + Str(first, "title") + ", " + WhenText(Num(first, "start")); }
        }
    }
    static bool hbDirIsNull() { return Environment.GetEnvironmentVariable("HB_DIR") == null; }       // tests never update themselves
    static string ShownFile { get { return Path.Combine(Dir, "shown.txt"); } }
    static int LastShownBuild() { try { return int.Parse(File.ReadAllText(ShownFile).Trim()); } catch { return 0; } }
    static void SetShownBuild(int b) { try { File.WriteAllText(ShownFile, b.ToString()); } catch { } }
    string pendingOpen;
    DateTime lastUpdateCheck = DateTime.MinValue;
    readonly HashSet<string> bgRunning = new HashSet<string>();
    // slow jobs (scanning installed apps, downloading an update) run on their own thread, one at a time each, so the main loop keeps answering calls and enforcing locks
    void Background(string name, Action work)
    {
        lock (bgRunning) { if (!bgRunning.Add(name)) return; }
        new Thread(delegate () { try { work(); } catch (Exception e) { Log(name + ": " + e.Message); } finally { lock (bgRunning) bgRunning.Remove(name); } }) { IsBackground = true }.Start();
    }

    // Ask the server for the newest build; if it is newer, download it, swap the files and restart. Nobody has to re-download again.
    void CheckUpdate()
    {
        int st; string txt = Http("GET", "/api/windows/version", null, out st); if (st != 200) return;
        var d = Json.Deserialize<Dictionary<string, object>>(txt);
        if (!d.ContainsKey("build") || Convert.ToInt32(d["build"]) <= Build) return;
        // never loop: if the server's file is the very file we are running, or we already took this build in the last 6 hours, stay put
        try { long mine = new FileInfo(System.Windows.Forms.Application.ExecutablePath).Length; if (d.ContainsKey("size") && Convert.ToInt64(d["size"]) == mine) return; } catch { }
        string mark = Path.Combine(Dir, "lastupdate.txt");
        try { if (File.Exists(mark)) { string[] m = File.ReadAllText(mark).Split('|'); if (m.Length == 2 && m[0] == Convert.ToString(d["build"]) && (DateTime.UtcNow - new DateTime(long.Parse(m[1]), DateTimeKind.Utc)).TotalHours < 6) return; } } catch { }
        try { File.WriteAllText(mark, Convert.ToString(d["build"]) + "|" + DateTime.UtcNow.Ticks); } catch { }
        string tmp = Path.Combine(Dir, "update.exe");
        HttpWebRequest r = (HttpWebRequest)WebRequest.Create(server + "/download/windows"); r.Timeout = 60000; r.UserAgent = "HomebaseTracker/" + Build;
        using (HttpWebResponse x = (HttpWebResponse)r.GetResponse()) using (Stream src = x.GetResponseStream()) using (FileStream dst = File.Create(tmp)) src.CopyTo(dst);
        FileInfo fi = new FileInfo(tmp);
        byte[] head = new byte[2]; using (FileStream f = File.OpenRead(tmp)) f.Read(head, 0, 2);
        if (fi.Length < 20000 || head[0] != (byte)'M' || head[1] != (byte)'Z') { try { File.Delete(tmp); } catch { } Log("update: download looked wrong"); return; }
        // a running program can be renamed on Windows even though it cannot be overwritten, so move the old one aside and put the new one in its place
        try { if (File.Exists(Installed + ".old")) File.Delete(Installed + ".old"); } catch { }
        try { if (File.Exists(Installed)) File.Move(Installed, Installed + ".old"); } catch (Exception e) { Log("update rename: " + e.Message); }
        File.Move(tmp, Installed);
        Log("updated from build " + Build + " to " + d["build"]);
        Say("Opal updated", "Now on the newest version.", 6, null, null);
        Process.Start(Installed);                                                          // the new copy takes over from this one
        stopping = true; Thread.Sleep(600); Quit();
    }
    readonly List<string> groundedNow = new List<string>();
    static string CustomFile { get { return Path.Combine(Dir, "custom.txt"); } }
    void LoadCustom() { try { if (File.Exists(CustomFile)) foreach (string l in File.ReadAllLines(CustomFile)) { string[] p = l.Split('|'); if (p.Length == 3) CustomPicks[p[0]] = new[] { p[1], p[2] }; } } catch { } }
    void AddCustom(string cat)
    {
        string n = (lastFgName ?? "").ToLower();
        if (n == "" || n == "homebasetracker" || n == "explorer") { Say("Opal", "Open the game or video first, then pick this from the tray menu.", 8, null, null); return; }
        CustomPicks[n] = new[] { lastFgName, cat };
        try { File.WriteAllLines(CustomFile, CustomPicks.Select(kv => kv.Key + "|" + kv.Value[0] + "|" + kv.Value[1]).ToArray()); } catch { }
        Say("Got it", lastFgName + " will now count as " + (cat == "play" ? "playing" : "watching") + " on this computer.", 8, null, null);
    }
    void Open(string path) { ShowWindow(path); }

    // A call ringing on this computer: open the ringing window (unless the Homebase web page is already open, which rings by itself).
    // Answer opens Homebase at #answer=<id>, which picks the call up and connects the audio; Decline hangs up.
    RingWindow ringWin;
    void Ring(int callId, string who, bool urgent)
    {
        if (ringingCall == callId) return;
        ringingCall = callId;
        new Thread(delegate ()
        {
            Thread.Sleep(1500);                                                       // give an open Homebase page a moment to say it is ringing, so it never rings twice
            try
            {
                int st; var d = Json.Deserialize<Dictionary<string, object>>(Http("GET", "/api/calls/" + callId, null, out st));
                if (!d.ContainsKey("status") || Convert.ToString(d["status"]) != "ringing") { ringingCall = 0; return; }
                if (d.ContainsKey("web_seen") && Convert.ToBoolean(d["web_seen"]) && BrowserHasHomebaseOpen()) { Log("call " + callId + ": the Homebase page on this computer is ringing"); return; }
            }
            catch (Exception e) { Log("ring check: " + e.Message); }                 // if in doubt, ring: a call that rings nowhere is the worst outcome
            if (Environment.GetEnvironmentVariable("HB_DEBUG") != null) Log("ring: opening window for call " + callId + " sync=" + (sync != null) + " handle=" + (sync != null && sync.IsHandleCreated));
            if (sync == null || !sync.IsHandleCreated) { Log("ring: no UI thread handle, cannot show the window"); return; }
            sync.BeginInvoke(new Action(delegate
            {
                try
                {
                    if (ringWin != null && !ringWin.IsDisposed) ringWin.Close();
                    ringWin = new RingWindow(who, urgent,
                        delegate { Open("/app#answer=" + callId); },
                        delegate { try { int st2; Http("POST", "/api/calls/" + callId + "/decline", new Dictionary<string, object>(), out st2); } catch { } },
                        delegate { try { int st3; string txt = Http("GET", "/api/calls/" + callId, null, out st3); var d2 = Json.Deserialize<Dictionary<string, object>>(txt); return d2.ContainsKey("status") && Convert.ToString(d2["status"]) == "ringing"; } catch { return true; } });
                    ringWin.FormClosed += delegate { if (ringingCall == callId) ringingCall = 0; };
                    ringWin.Show();
                }
                catch (Exception e) { Log("ring: " + e.Message); ringingCall = 0; }
            }));
        }) { IsBackground = true }.Start();
    }

    // is a browser window titled "Homebase" open? Then the page itself is ringing and a second ring would double up.
    // the tray icon: Mellow's white wave lines on a black rounded square, drawn here so there is no file to ship
    static Icon MellowIcon()
    {
        try
        {
            Bitmap b = new Bitmap(32, 32);
            using (Graphics g = Graphics.FromImage(b))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                using (System.Drawing.Drawing2D.GraphicsPath r = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    r.AddArc(0, 0, 12, 12, 180, 90); r.AddArc(19, 0, 12, 12, 270, 90); r.AddArc(19, 19, 12, 12, 0, 90); r.AddArc(0, 19, 12, 12, 90, 90); r.CloseFigure();
                    using (SolidBrush bg = new SolidBrush(Color.FromArgb(17, 17, 17))) g.FillPath(bg, r);
                }
                int[] alpha = { 255, 200, 150 };
                for (int k = 0; k < 3; k++)
                    using (Pen pen = new Pen(Color.FromArgb(alpha[k], 244, 244, 241), 2.4f))
                        g.DrawBezier(pen, 6, 11 + k * 6, 12, 6 + k * 6, 18, 16 + k * 6, 26, 10 + k * 6);
            }
            return Icon.FromHandle(b.GetHicon());
        }
        catch { return SystemIcons.Information; }
    }

    static bool BrowserHasHomebaseOpen()
    {
        try { foreach (Process p in Process.GetProcesses()) { try { if (Array.IndexOf(Browsers, p.ProcessName.ToLower()) >= 0) { string t = (p.MainWindowTitle ?? "").Trim(); if (t == "Opal" || t.StartsWith("Opal - ")) return true; } } catch { } } } catch { }
        return false;
    }

    void Quit() { stopping = true; if (tray != null) { tray.Visible = false; tray.Dispose(); } Application.Exit(); }
    // an always-visible pop-up (drawn by us), plus a Windows balloon as a bonus when the user has notifications on
    // Everyday information (nudges, tips, confirmations) can be paused. Important things (calls, SOS, grounding, announcements) always show.
    // where an SOS came from, in words: the family place it is inside, or the coordinates
    string SosWhere(Dictionary<string, object> pl)
    {
        if (pl == null || !pl.ContainsKey("lat") || pl["lat"] == null) return "Location not shared";
        double lat = Num(pl, "lat"), lng = Num(pl, "lng");
        try
        {
            int st; var fam = Json.Deserialize<Dictionary<string, object>>(Http("GET", "/api/family", null, out st));
            if (st == 200 && fam.ContainsKey("places") && fam["places"] != null)
                foreach (object o in (System.Collections.ArrayList)fam["places"])
                {
                    var p = (Dictionary<string, object>)o; double r = Num(p, "radius"), plat = Num(p, "lat"), plng = Num(p, "lng");
                    double dLat = (plat - lat) * Math.PI / 180, dLng = (plng - lng) * Math.PI / 180;
                    double a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) + Math.Cos(lat * Math.PI / 180) * Math.Cos(plat * Math.PI / 180) * Math.Sin(dLng / 2) * Math.Sin(dLng / 2);
                    if (2 * 6371000 * Math.Asin(Math.Sqrt(a)) <= (r > 0 ? r : 150)) return Str(p, "emoji") + " At " + Str(p, "name");
                }
        }
        catch { }
        return "\U0001F4CD " + lat.ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture) + ", " + lng.ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture);
    }
    void ShowSos(string who, Dictionary<string, object> pl)
    {
        string where = SosWhere(pl);
        try { if (sync != null && sync.IsHandleCreated) sync.BeginInvoke(new Action(delegate { try { SosWindow.ShowAll(who, where, delegate { OpenApp(); }); } catch (Exception e) { Log("sos window: " + e.Message); } })); } catch { }
    }
    void Say(string title, string text) { Say(title, text, 7, null, null); }
    void Important(string title, string text, int seconds) { try { if (sync != null && sync.IsHandleCreated) sync.BeginInvoke(new Action(delegate { try { Toast.Show(title, text, seconds, null, null); } catch { } })); } catch { } }
    void Say(string title, string text, int seconds, string action, Action onAction)
    {
        if (DateTime.Now < quietUntil && action == null) return;
        if (action == null && GameInFront()) { Log("held a pop-up while a full-screen game is in front: " + title); return; }     // a window on top can knock a game out of full screen
        try { if (sync != null && sync.IsHandleCreated) sync.BeginInvoke(new Action(delegate { try { Toast.Show(title, text, seconds, action, onAction); } catch (Exception e) { Log("toast: " + e.Message); } })); } catch { }
    }
    int Total() { int t = 0; foreach (var v in apps.Values) { if (v[1] == "work" || v[1] == "misc") continue; int s; int.TryParse(v[2], out s); t += s; } return t; }    // playing, watching and social only (limits)
    static string Duration(int sec) { int m = sec / 60; return m >= 60 ? (m / 60) + " h " + (m % 60).ToString("00") + " min" : m + " min"; }

    void DropCurrent()
    {
        if (cur == null) return;
        string gone = cur.Name; profiles.Remove(cur);
        if (profiles.Count == 0) { Say("Opal", "This computer was removed from Opal."); Remove(false); Quit(); return; }
        cur = profiles[0]; apps.Clear(); dirty = false; cursor = -1; pointsText = ""; nextText = ""; lastFamily = DateTime.MinValue; LoadToday(); SaveConfig();
        Say("Opal", gone + " was removed from this computer. Now counting for " + cur.Name + ".");
    }

    // ---------- the loop: lock, nudges, grounded apps, counting
    void Loop()
    {
        int tick = int.Parse(Environment.GetEnvironmentVariable("HB_TICK") ?? "10");
        while (!stopping)
        {
            Thread.Sleep(tick * 1000);
            try { Step(); } catch (Exception e) { Log("step: " + e); }
        }
    }

    // a parent's lock: Windows locks (and locks again every few seconds while it lasts). Tests set HB_FAKE_LOCK so they only write it down.
    static void LockNow() { if (Environment.GetEnvironmentVariable("HB_FAKE_LOCK") != null) { Log("LOCK would lock Windows now"); return; } Native.LockWorkStation(); }
    void Step()
    {
        if (Environment.GetEnvironmentVariable("HB_DEBUG") != null) Log("step cursor=" + cursor);
        DateTime now = DateTime.Now; double elapsed = Math.Min(45, (now - lastTick).TotalSeconds); lastTick = now;
        string today = now.ToString("yyyy-MM-dd");
        if (today != day) { if (dirty) { nightOk = true; Send(); nightOk = false; } day = today; apps.Clear(); dirty = false; }
        int st; bool locked = false;
        if (Night && DateTime.Now < lockUntil) { locked = true; LockNow(); }
        try
        {
            string txt = Http("GET", "/api/lock", null, out st);
            if (st == 401) { DropCurrent(); return; }
            var d = Json.Deserialize<Dictionary<string, object>>(txt);
            if (d.ContainsKey("lock") && d["lock"] != null)
            {
                var lk = (Dictionary<string, object>)d["lock"];
                if (Convert.ToDouble(lk["until"]) > Convert.ToDouble(d["now"])) { locked = true; lockUntil = DateTime.Now.AddSeconds(Convert.ToDouble(lk["until"]) - Convert.ToDouble(d["now"])); LockNow(); }       // a parent's lock: lock Windows until it ends
            }
        }
        catch (Exception e) { Log("lock: " + e.Message); }
        try
        {
            string txt = Http("GET", "/api/events?after=" + cursor + "&wait=0", null, out st);
            var d = Json.Deserialize<Dictionary<string, object>>(txt);
            if (d.ContainsKey("cursor")) cursor = Convert.ToInt32(d["cursor"]);
            if (d.ContainsKey("events") && cursor >= 0)
                foreach (object o in (System.Collections.ArrayList)d["events"])
                {
                    var ev = (Dictionary<string, object>)o;
                    {
                        string type = Convert.ToString(ev["type"]);
                        var pl = ev.ContainsKey("payload") ? ev["payload"] as Dictionary<string, object> : null;
                        if (type == "nudge" && pl != null) Say("Time for a break?", Convert.ToString(pl["text"]));
                        else if (type == "message" && pl != null)
                        {
                            string kind = pl.ContainsKey("kind") ? Convert.ToString(pl["kind"]) : "text";
                            string body = pl.ContainsKey("body") ? Convert.ToString(pl["body"]) : "";
                            string from = pl.ContainsKey("name") ? Convert.ToString(pl["name"]) : "Homebase";
                            bool quiet = pl.ContainsKey("quiet") && Convert.ToBoolean(pl["quiet"]);
                            if (!quiet)
                            {
                                if (kind == "sos") { ShowSos(from, pl); Important("\U0001F6A8 " + from + " needs help", body, 20); try { SystemSounds.Hand.Play(); } catch { } }
                                else if (kind == "pickup") { Important("\U0001F697 " + from + " needs a pickup", body, 20); try { SystemSounds.Exclamation.Play(); } catch { } }
                                else if (from == "Opal" || from == "Homebase") Important("\U0001F4E2 Announcement", body, 12);
                                else { Say(from, body); try { SystemSounds.Asterisk.Play(); } catch { } }
                            }
                        }
                        else if (type == "plan_soon" && pl != null) Say("\U0001F4C5 Starting soon", Str(pl, "title") + ", " + WhenText(Num(pl, "start")));
                        else if (type == "plan" && pl != null && pl.ContainsKey("new")) { Say("\U0001F4C5 " + Str(pl, "name") + " planned something", Str(pl, "title") + ", " + WhenText(Num(pl, "start"))); lastFamily = DateTime.MinValue; }
                        else if (type == "notice" && pl != null && Str(pl, "text") != "") Important("\U0001F4E2 " + Str(pl, "name"), Str(pl, "text"), 15);
                        else if (type == "birthday" && pl != null)
                        {
                            bool mine = pl.ContainsKey("self") && Convert.ToBoolean(pl["self"]);
                            Say("\U0001F382 " + (mine ? "Happy birthday, " + Str(pl, "name") + "!" : "It's " + Str(pl, "name") + "'s birthday"), mine ? "Your family is thinking of you." : "Send them some love today.");
                        }
                        else if (type == "poll" && pl != null && pl.ContainsKey("new")) Say("\U0001F5F3 " + Str(pl, "name") + " asks the family", Str(pl, "question"));
                        else if (type == "reward" && pl != null)
                        {
                            string rs = Str(pl, "status"), rn = Str(pl, "name"), rt = Str(pl, "title");
                            int extra = (int)Num(pl, "minutes");
                            if (rs == "approved") Important("\U0001F381 " + rn + " said yes", rt + (extra > 0 ? " (+" + extra + " min screen time today)" : ""), 12);
                            else if (rs == "declined") Say(rn + " said not now", rt);
                            else Say("\U0001F381 " + rn + " asked for a reward", rt + " (" + Str(pl, "cost") + " points)");
                            lastFamily = DateTime.MinValue;                                       // points changed: refresh the tray readout
                        }
                        else if (type == "call" && pl != null)
                        {
                            int cid = pl.ContainsKey("id") ? Convert.ToInt32(pl["id"]) : 0;
                            if (Environment.GetEnvironmentVariable("HB_DEBUG") != null) Log("event: call " + cid);
                            if (cid > 0 && seenCalls.Add(cid)) Ring(cid, pl.ContainsKey("name") ? Convert.ToString(pl["name"]) : "Someone", pl.ContainsKey("urgent") && Convert.ToBoolean(pl["urgent"]));
                        }
                    }
                }
        }
        catch (Exception e) { Log("events: " + e.Message); }
        try { EnforceBlocks(); } catch (Exception e) { Log("blocks: " + e.Message); }
        if ((hbDirIsNull() || Environment.GetEnvironmentVariable("HB_UPDATE") != null) && (now - lastUpdateCheck).TotalMinutes > 20) { lastUpdateCheck = now; Background("update", CheckUpdate); }
        if ((now - lastBeat).TotalSeconds > 30) { lastBeat = now; try { int hs; Http("POST", "/api/devices/status", new Dictionary<string, object> { { "status", nowDoing }, { "version", "b" + Build } }, out hs); } catch (Exception e) { Log("beat: " + e.Message); } }
        if ((now - lastApps).TotalMinutes > 60) { lastApps = now; Background("apps", ReportApps); }
        if ((now - lastFamily).TotalMinutes > 5) { lastFamily = now; Background("family", RefreshFamily); }
        double idleNow = Native.Idle();
        if (idleNow > 1800) wasAway = true;                                           // away for 30+ minutes: someone else may sit down next
        if (wasAway && idleNow < 20 && profiles.Count > 1) { wasAway = false; sync.BeginInvoke(new Action(delegate { PickPerson(false); })); }
        if (locked) return;
        try { Count(elapsed); } catch (Exception e) { Log("count: " + e.Message); }
        if (dirty && (now - lastSend).TotalSeconds >= (Environment.GetEnvironmentVariable("HB_TICK") != null ? 1 : 25)) { if (Send()) { dirty = false; lastSend = now; } SaveToday(); }
    }

    static void SelfTest()
    {
        var cases = new object[][] {
            // procName, procTitle, groundKey, groundLabel, shouldMatch
            new object[] { "RobloxPlayerBeta", "Roblox", "robloxplayerlauncher", "Roblox", true },   // launcher grounded, game process running
            new object[] { "RobloxPlayerBeta", "Roblox", "roblox", "Roblox", true },
            new object[] { "javaw", "Minecraft 1.21", "minecraft", "Minecraft", true },               // Minecraft runs as javaw, matched by title
            new object[] { "FortniteClient-Win64-Shipping", "Fortnite", "fortnite", "Fortnite", true },
            new object[] { "Discord", "general - Discord", "discord", "Discord", true },
            new object[] { "notepad", "Untitled - Notepad", "notepad", "Notepad", true },
            new object[] { "steamwebhelper", "Steam", "steam", "Steam", true },
            new object[] { "Code", "file.cs - Visual Studio Code", "roblox", "Roblox", false },        // homework app not grounded
            // the over-closing bug: unrelated programs whose WINDOW TITLE merely mentions the grounded app must stay open
            new object[] { "Discord", "Roblox server - Discord", "roblox", "Roblox", false },
            new object[] { "NotesApp", "my roblox notes", "roblox", "Roblox", false },
            new object[] { "Claude", "Roblox grounding fix - Claude", "roblox", "Roblox", false },
            new object[] { "explorer", "Roblox - File Explorer", "roblox", "Roblox", false },
            new object[] { "WINWORD", "Roblox essay - Word", "robloxplayerlauncher", "Roblox", false },
            new object[] { "svchost", "", "steam", "Steam", false },
            new object[] { "GoogleCrashHandler", "", "chrome", "Google Chrome", false },               // the word "google" in the label must not match unrelated Google helpers
            new object[] { "javaw", "Minecraft 1.21", "minecraft", "Minecraft", true },                // but real Minecraft (a java program, found by its title) still closes
            new object[] { "javaw", "IntelliJ IDEA", "minecraft", "Minecraft", false },                // and other java programs do not
            new object[] { "RobloxStudioBeta", "Roblox Studio", "roblox", "Roblox", true },
            new object[] { "WINWORD", "Essay - Word", "minecraft", "Minecraft", false },
            new object[] { "chrome", "Homework - Google Docs", "roblox", "Roblox", false },
        };
        int ok = 0;
        foreach (var c in cases)
        {
            bool got = MatchesBlock((string)c[0], (string)c[1], (string)c[2], (string)c[3], "");
            bool want = (bool)c[4];
            Console.WriteLine((got == want ? "PASS " : "FAIL ") + c[0] + " + ground[" + c[3] + "] -> " + got + " (want " + want + ")");
            if (got == want) ok++;
        }
        Console.WriteLine(ok + "/" + cases.Length + " passed");
    }

    // only letters and digits, lower case: so "Google Chrome", "google-chrome" and "GoogleChrome" all compare the same
    static string Norm(string s) { if (s == null) return ""; var sb = new StringBuilder(); foreach (char ch in s.ToLower()) if (char.IsLetterOrDigit(ch)) sb.Append(ch); return sb.ToString(); }

    // the name of a program without the noise that differs between a launcher and the game it starts:
    // "RobloxPlayerLauncher" and "RobloxPlayerBeta" both become "roblox"
    static readonly string[] NoiseWords = { "launcher", "bootstrapper", "updater", "update", "installer", "setup", "helper", "service", "client", "shipping", "win64", "win32", "x64", "x86", "beta", "player", "game", "app", "exe" };
    static string Core(string name)
    {
        string n = Norm(name); bool again = true;
        while (again) { again = false; foreach (string w in NoiseWords) if (n.Length > w.Length + 3 && n.EndsWith(w)) { n = n.Substring(0, n.Length - w.Length); again = true; } }
        return n;
    }

    // Programs that are never closed, whatever is grounded. Closing these would break Windows or the person's other work.
    static readonly string[] Protected = { "system", "idle", "registry", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "svchost", "dwm", "explorer", "taskmgr", "conhost", "cmd", "powershell", "pwsh",
        "windowsterminal", "wt", "claude", "code", "devenv", "homebasetracker", "searchhost", "startmenuexperiencehost", "shellexperiencehost", "textinputhost", "sihost", "ctfmon", "runtimebroker",
        "applicationframehost", "msedgewebview2", "securityhealthsystray", "fontdrvhost", "audiodg", "spoolsv", "dllhost", "winlogon", "lockapp", "logonui", "backgroundtaskhost", "googlecrashhandler", "googleupdate" };

    // Two names are "the same app" when one is the other plus more, and the shared part is long enough to be meaningful:
    // "roblox" ~ "robloxstudio", "steam" ~ "steamwebhelper", but never a short chance overlap.
    static bool SameApp(string a, string b)
    {
        if (a.Length < 4 || b.Length < 4) return false;
        string shorter = a.Length <= b.Length ? a : b, longer = a.Length <= b.Length ? b : a;
        return longer == shorter || (shorter.Length >= 5 && longer.StartsWith(shorter));
    }

    // Does a running program belong to a grounded app? It is decided by WHAT THE PROGRAM IS (its exe name and, when known, the product name
    // written into the file), never by text in a window title, because a chat, a notes file or a document can mention any app by name.
    // The one exception is Java programs (Minecraft's Java edition runs as "javaw"), which are recognised by a title that names the app.
    public static bool MatchesBlock(string procName, string procTitle, string key, string label, string product = "")
    {
        string pn = Norm(procName);
        if (pn.Length == 0 || Array.IndexOf(Protected, pn) >= 0) return false;
        string pc = Core(procName), kc = Core(key), lc = Core(label);
        if (SameApp(pc, kc) || SameApp(pc, lc)) return true;                                             // the program is the app (or its launcher / helper)
        string pr = Norm(product);
        if (pr.Length >= 4 && ((lc.Length >= 4 && pr.Contains(lc)) || (kc.Length >= 4 && pr.Contains(kc)))) return true;   // the file says it is the app
        if (pn == "javaw" || pn == "java")                                                                // Minecraft (Java edition) is just "javaw"; its window says what it is
        {
            string t = Norm(procTitle);
            if ((kc.Length >= 4 && t.Contains(kc)) || (lc.Length >= 4 && t.Contains(lc))) return true;
        }
        return false;
    }

    static string ProductOf(Process p) { try { string f = Native.PathOf(p.Id); if (f == null) return ""; var v = FileVersionInfo.GetVersionInfo(f); return (v.ProductName ?? "") + " " + (v.FileDescription ?? ""); } catch { return ""; } }     // from the file on disk, not the running program

    // grounded apps: close them (or minimise a grounded website) and say why
    void EnforceBlocks()
    {
        int st; string txt = Http("GET", "/api/blocks", null, out st); if (st != 200) return;
        var d = Json.Deserialize<Dictionary<string, object>>(txt);
        if (!d.ContainsKey("blocks")) return;
        groundedNow.Clear();
        Process[] procs = Process.GetProcesses();
        foreach (object o in (System.Collections.ArrayList)d["blocks"])
        {
            var b = (Dictionary<string, object>)o; string key = Convert.ToString(b["key"]), label = Convert.ToString(b["label"]);
            DateTime until = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(Convert.ToDouble(b["until"])).ToLocalTime();
            double activeAt = b.ContainsKey("active_at") ? Convert.ToDouble(b["active_at"]) : 0;
            double nowEpoch = (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
            if (activeAt > nowEpoch)                                                     // the warning minute: let them finish, warn once
            {
                DateTime lw;
                if (!told.TryGetValue("warn:" + label, out lw) || (DateTime.Now - lw).TotalSeconds > 50) { told["warn:" + label] = DateTime.Now; Important("\u23F3 Finish up: " + label, label + " will be grounded in about a minute.", 12); }
                continue;
            }
            bool hit = false;
            if (Environment.GetEnvironmentVariable("HB_DEBUG") != null) Log("enforce key=" + key + " label=" + label + " active_at_in=" + (int)(activeAt - nowEpoch) + "s processes=" + procs.Length);
            foreach (Process p in procs)
            {
                try
                {
                    string name = p.ProcessName, title = p.MainWindowTitle ?? "";
                    if (Environment.GetEnvironmentVariable("HB_DEBUG") != null && MatchesBlock(name, title, key, label, ProductOf(p))) Log("  will close " + name + " title=[" + title + "]");
                    if (name.Equals("explorer", StringComparison.OrdinalIgnoreCase) || p.Id == Process.GetCurrentProcess().Id) continue;
                    bool browser = Array.IndexOf(Browsers, name.ToLower()) >= 0;
                    if (browser)
                    {
                        // a grounded website: minimise the browser only when its current tab is the grounded one
                        string kt = Core(key), lt = Core(label); string tn = Norm(title);
                        if (p.MainWindowHandle != IntPtr.Zero && ((kt.Length >= 4 && tn.Contains(kt)) || (lt.Length >= 4 && tn.Contains(lt)))) { Native.ShowWindow(p.MainWindowHandle, 6); hit = true; }
                    }
                    else if (MatchesBlock(name, title, key, label, ProductOf(p))) { try { p.Kill(); hit = true; } catch (Exception ke) { Log("kill " + name + ": " + ke.Message); } }
                }
                catch { }
            }
            DateTime last;
            if (hit && (!told.TryGetValue(label, out last) || (DateTime.Now - last).TotalSeconds > 180)) { told[label] = DateTime.Now; Important("\U0001F6AB " + label + " is grounded", "Closed because it is grounded until " + until.ToString("t") + ".", 8); try { SystemSounds.Hand.Play(); } catch { } }
            groundedNow.Add(label + " until " + until.ToString("t"));
        }
    }

    void Count(double elapsed)
    {
        string fake = Environment.GetEnvironmentVariable("HB_FAKE"); string name, title, path = null; double idle; bool full;
        if (fake != null) { string[] f = fake.Split('|'); name = f[0]; title = f[1]; idle = double.Parse(f[2]); full = f[3] == "1"; }
        else
        {
            idle = Native.Idle(); IntPtr h = Native.GetForegroundWindow(); if (h == IntPtr.Zero) return;
            uint pid; Native.GetWindowThreadProcessId(h, out pid); if (pid == 0) return;
            StringBuilder sb = new StringBuilder(300); Native.GetWindowText(h, sb, 300); title = sb.ToString();
            Native.RECT r; full = Native.GetWindowRect(h, out r) && (r.R - r.L) >= Native.GetSystemMetrics(0) && (r.B - r.T) >= Native.GetSystemMetrics(1);
            Process p = Process.GetProcessById((int)pid); name = p.ProcessName;
            path = Native.PathOf((int)pid);                                      // never p.MainModule: that reads the game's memory
        }
        if (name == "LockApp" || name == "LogonUI" || name == "SearchHost" || name == "explorer") return;
        if (Array.IndexOf(SystemUi, name.ToLower()) >= 0) { nowDoing = "Windows itself - not counted"; return; }      // the Snipping Tool overlay, Start, the taskbar: not a game, not anyone's time
        string[] c = Classify(name, title, path);
        if (c == null && Array.IndexOf(NotGames, name.ToLower()) < 0 && Array.IndexOf(Browsers, name.ToLower()) < 0 && (D3DFullScreen() || (full && path != null && !Regex.IsMatch(path, "\\\\(Windows|Microsoft Office|Office1\\d)\\\\", RegexOptions.IgnoreCase))))
            c = new[] { "pc:" + name.ToLower(), name, "play" };                                 // Windows says it is a full-screen game
        if (c == null) c = WorkOrMisc(name, title, path);                                    // everything else counts too, as Work or Misc (never towards game limits)
        lastFgName = name;
        bool active = c != null && (c[2] == "watch" ? (idle <= ActiveSeconds || full) : idle <= ActiveSeconds);
        if (Environment.GetEnvironmentVariable("HB_DEBUG") != null) Log("fg=" + name + " title=\"" + title + "\" idle=" + (int)idle + " full=" + full + " class=" + (c == null ? "none" : c[2]) + " active=" + active);
        if (c == null) { nowDoing = name + " - not counted (not a game or video)"; return; }
        if (!active) { nowDoing = c[1] + " - open but idle, not counting"; return; }
        nowDoing = "counting " + c[1] + " (" + c[2] + ")";
        string[] cur; int sec = 0;
        if (apps.TryGetValue(c[0], out cur)) int.TryParse(cur[2], out sec);
        apps[c[0]] = new[] { c[1], c[2], (sec + (int)elapsed).ToString() }; dirty = true;
    }

    // returns { key, label, category } for playing/watching, or null (homework, work, everyday apps)
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
    bool GameInFront()
    {
        if (D3DFullScreen()) return true;
        try { IntPtr h = Native.GetForegroundWindow(); Native.RECT r; return h != IntPtr.Zero && Native.GetWindowRect(h, out r) && (r.R - r.L) >= Native.GetSystemMetrics(0) && (r.B - r.T) >= Native.GetSystemMetrics(1) && lastFgName != "explorer"; } catch { return false; }
    }
    static bool D3DFullScreen() { try { int st; return SHQueryUserNotificationState(out st) == 0 && st == 3; } catch { return false; } }    // 3 = a full-screen game is running

    static readonly Regex GameSites = new Regex("Poki|CrazyGames|Miniclip|itch\\.io|Friv|Y8 Games|Kongregate|Coolmath ?Games|Krunker|Slither\\.io|Agar\\.io|Roblox|Minecraft|Shell Shockers|1v1\\.LOL|Geoguessr|Chess\\.com|Lichess|Wordle|Kahoot|Gimkit|Blooket|PlayStation|Xbox Cloud|GeForce NOW|Steam|Epic Games|Game", RegexOptions.IgnoreCase);
    static readonly string[] SystemUi = { "snippingtool", "screenclippinghost", "shellexperiencehost", "startmenuexperiencehost", "textinputhost", "searchapp", "searchui", "applicationframehost", "systemsettings", "lockapp", "logonui", "pickerhost", "rundll32", "consent", "dwm" };
    static readonly string[] WorkApps = { "winword", "excel", "powerpnt", "onenote", "onenotem", "outlook", "olk", "acrobat", "acrord32", "code", "cursor", "devenv", "teams", "ms-teams", "zoom", "notepad", "notepad++", "claude", "chatgpt", "windowsterminal", "powershell", "pwsh", "cmd", "wsl", "idea64", "pycharm64", "rider64", "webstorm64", "studio64", "sublime_text", "obsidian", "notion", "figma", "photoshop", "illustrator", "afterfx", "premiere pro", "blender", "unity", "unityhub", "gimp", "krita", "soffice", "swriter", "scalc", "simpress", "wps", "et", "wpp", "calc", "mspaint", "slack", "mstsc", "anydesk", "teamviewer", "python", "pythonw", "git-bash", "mintty", "capcut", "obs64", "audacity", "davinci resolve", "resolve" };
    static readonly Regex WorkSites = new Regex("Google (Docs|Sheets|Slides|Classroom|Drive|Forms)|Classroom|Canvas|Moodle|Schoology|Blackboard|Khan Academy|Quizlet|Wikipedia|GitHub|Stack Overflow|ChatGPT|Claude|Gemini|Copilot|Notion|Office|Microsoft (Word|Excel|PowerPoint|Teams|365)|Outlook|Gmail|Coursera|Udemy|edX|Duolingo|Brilliant|W3Schools|MDN|Replit|Codecademy|Desmos|GeoGebra|Wolfram|Grammarly|Canva|Figma|Railway|Render|localhost|Opal", RegexOptions.IgnoreCase);
    static string[] WorkOrMisc(string proc, string title, string path)
    {
        string n = proc.ToLower();
        if (Array.IndexOf(Browsers, n) >= 0)
            return WorkSites.IsMatch(title ?? "") ? new[] { "pc:web:work", "Work & school sites", "work" } : new[] { "pc:web:other", "Other websites", "misc" };
        if (n == "homebasetracker") return new[] { "pc:opal", "Opal", "misc" };
        if (Array.IndexOf(WorkApps, n) >= 0) return new[] { "pc:" + n, Nice(proc, path), "work" };
        return new[] { "pc:" + n, Nice(proc, path), "misc" };
    }
    static string Nice(string proc, string path)
    {
        try { if (path != null) { string d = FileVersionInfo.GetVersionInfo(path).FileDescription; if (!string.IsNullOrWhiteSpace(d) && d.Length <= 40) return d.Trim(); } } catch { }
        return proc.Length > 0 ? char.ToUpper(proc[0]) + proc.Substring(1) : proc;
    }
    static readonly string[] NotGames = { "winword", "excel", "powerpnt", "onenote", "outlook", "acrobat", "acrord32", "code", "devenv", "teams", "zoom", "mstsc", "anydesk", "teamviewer", "notepad", "mspaint", "obs64", "claude", "explorer", "taskmgr", "cmd", "powershell", "windowsterminal", "slack", "discord" };
    public static readonly Dictionary<string, string[]> CustomPicks = new Dictionary<string, string[]>();     // apps the family told us count (process name -> { label, category })

    static string[] Classify(string proc, string title, string path)
    {
        string n = proc.ToLower();
        string[] mine; if (CustomPicks.TryGetValue(n, out mine)) return new[] { "pc:" + n, mine[0], mine[1] };
        if (Array.IndexOf(Browsers, n) >= 0)
        {
            if (GameSites.IsMatch(title) && !Regex.IsMatch(title, "Docs|Sheets|Slides|Classroom|Drive", RegexOptions.IgnoreCase)) return new[] { "pc:web:games", "Browser games", "play" };
            foreach (var s in WatchSites) if (Regex.IsMatch(title, s[0], RegexOptions.IgnoreCase)) return new[] { "pc:web:" + s[1], s[1] + " (in browser)", "watch" };
            foreach (var s in SocialSites) if (Regex.IsMatch(title, s[0])) return new[] { "pc:web:" + s[1], s[1] + " (in browser)", "social" };
            return null;                                              // an ordinary web page is homework or reading
        }
        if (Array.IndexOf(Launchers, n) >= 0) return null;
        if (Array.IndexOf(WatchApps, n) >= 0) return new[] { "pc:" + n, proc, "watch" };
        if (n == "java" || n == "javaw") return title.IndexOf("Minecraft", StringComparison.OrdinalIgnoreCase) >= 0 ? new[] { "pc:minecraft", "Minecraft", "play" } : null;
        if (GameNames.IsMatch(n)) return new[] { "pc:" + n, proc, "play" };
        if (path != null && Regex.IsMatch(path, "\\\\(steamapps\\\\common|Epic Games|Riot Games|XboxGames)\\\\", RegexOptions.IgnoreCase)) return new[] { "pc:" + n, proc, "play" };
        return null;
    }

    // the apps on this computer, so a parent can pick them to ground instead of typing. Names only, nothing about what is inside them.
    void ReportApps()
    {
        Dictionary<string, string> found = new Dictionary<string, string>();                     // key (exe name) -> label
        // 1. Start Menu shortcuts: the apps someone actually has, with friendly names
        foreach (Environment.SpecialFolder sf in new[] { Environment.SpecialFolder.StartMenu, Environment.SpecialFolder.CommonStartMenu, Environment.SpecialFolder.Programs, Environment.SpecialFolder.CommonPrograms, Environment.SpecialFolder.Desktop })
        {
            string root; try { root = Environment.GetFolderPath(sf); } catch { continue; }
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
            string[] links; try { links = Directory.GetFiles(root, "*.lnk", SearchOption.AllDirectories); } catch { continue; }
            foreach (string lnk in links)
            {
                try
                {
                    string label = Path.GetFileNameWithoutExtension(lnk);
                    dynamic sh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                    dynamic sc = sh.CreateShortcut(lnk);
                    string target = (string)sc.TargetPath;
                    if (string.IsNullOrEmpty(target) || !target.ToLower().EndsWith(".exe")) continue;
                    string key = Path.GetFileNameWithoutExtension(target).ToLower();
                    if (key == "" || key == "unins000" || key.StartsWith("setup") || key.StartsWith("install") || key == "explorer") continue;
                    if (!found.ContainsKey(key)) found[key] = label;
                }
                catch { }
            }
        }
        // 2. anything with a window open right now (catches games launched from elsewhere)
        foreach (Process p in Process.GetProcesses())
        {
            try { if (p.MainWindowHandle != IntPtr.Zero && !string.IsNullOrEmpty(p.MainWindowTitle)) { string key = p.ProcessName.ToLower(); if (!found.ContainsKey(key)) found[key] = p.ProcessName; } } catch { }
        }
        List<object> list = new List<object>();
        foreach (var kv in found) list.Add(new Dictionary<string, object> { { "key", kv.Key }, { "label", kv.Value } });
        int st; Http("POST", "/api/devices/apps", new Dictionary<string, object> { { "apps", list } }, out st);
    }

    bool Send()
    {
        try
        {
            List<object> list = new List<object>();
            foreach (var kv in apps) list.Add(new Dictionary<string, object> { { "pkg", kv.Key }, { "label", kv.Value[0] }, { "cat", kv.Value[1] }, { "sec", int.Parse(kv.Value[2]) } });
            int st; Http("POST", "/api/screentime", new Dictionary<string, object> { { "day", day }, { "apps", list } }, out st);
            if (st == 401) { DropCurrent(); }
            return st == 200;
        }
        catch (Exception e) { Log("send: " + e.Message); return false; }
    }
}

// The Opal app window. The page is the same Opal as on phones; this window adds nothing a page couldn't do, it just isn't a browser.
class OpalWindow : Form
{
    static OpalWindow inst;
    readonly Microsoft.Web.WebView2.WinForms.WebView2 web;
    readonly string server, token, dir;
    bool ready, quitting;
    string pending;

    public static void ShowIt(string server, string token, string path, string dir)
    {
        if (inst == null || inst.IsDisposed) inst = new OpalWindow(server, token, dir);
        if (path != null) inst.Go(path);
        if (!inst.Visible) inst.Show();
        if (inst.WindowState == FormWindowState.Minimized) inst.WindowState = FormWindowState.Normal;
        inst.Activate();
    }

    OpalWindow(string server, string token, string dir)
    {
        this.server = server; this.dir = dir;
        this.token = token != null && Regex.IsMatch(token, "^[A-Za-z0-9_-]{20,100}$") ? token : null;
        Text = "Opal"; BackColor = Color.FromArgb(236, 239, 244); MinimumSize = new Size(420, 560);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        StartPosition = FormStartPosition.CenterScreen; Size = new Size(1240, 820);
        try
        {
            string[] b = File.ReadAllText(Path.Combine(dir, "window.txt")).Split(',');
            Rectangle r = new Rectangle(int.Parse(b[0]), int.Parse(b[1]), int.Parse(b[2]), int.Parse(b[3]));
            if (Screen.AllScreens.Any(sc => sc.WorkingArea.IntersectsWith(r)) && r.Width >= 420 && r.Height >= 560) { StartPosition = FormStartPosition.Manual; Bounds = r; }
            if (b.Length > 4 && b[4] == "max") WindowState = FormWindowState.Maximized;
        }
        catch { }
        web = new Microsoft.Web.WebView2.WinForms.WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(236, 239, 244) };
        Controls.Add(web);
        Load += delegate { Init(); };
        FormClosing += (s, e) =>
        {
            SaveBounds();
            if (!quitting && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }       // closing the window keeps Opal by the clock
        };
        Application.ApplicationExit += delegate { quitting = true; };
    }

    void SaveBounds()
    {
        try { Rectangle r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds; File.WriteAllText(Path.Combine(dir, "window.txt"), r.X + "," + r.Y + "," + r.Width + "," + r.Height + (WindowState == FormWindowState.Maximized ? ",max" : "")); } catch { }
    }

    public void Go(string path) { if (ready) web.CoreWebView2.Navigate(server + path); else pending = path; }

    async void Init()
    {
        try
        {
            string ld = Path.Combine(dir, "wv2");
            Directory.CreateDirectory(ld);
            string loader = Path.Combine(ld, "WebView2Loader.dll");
            using (Stream st = typeof(OpalWindow).Assembly.GetManifestResourceStream("WebView2Loader.dll"))
                if (st != null && (!File.Exists(loader) || new FileInfo(loader).Length != st.Length)) using (FileStream f = File.Create(loader)) st.CopyTo(f);
            Microsoft.Web.WebView2.Core.CoreWebView2Environment.SetLoaderDllFolderPath(ld);
            var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(null, Path.Combine(dir, "web"), null);
            await web.EnsureCoreWebView2Async(env);
            var c = web.CoreWebView2;
            c.Settings.IsStatusBarEnabled = false;
            c.Settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("HB_DEBUG") != null;
            c.Settings.IsZoomControlEnabled = true;
            c.Settings.UserAgent = c.Settings.UserAgent + " OpalPC/" + App.Build;           // the page knows it's inside the Windows app (no "get the app" card)
            string origin = new Uri(server).GetLeftPart(UriPartial.Authority);
            // signed in as the person this PC is linked to, once: if they sign out on purpose, it stays signed out
            if (token != null)
                await c.AddScriptToExecuteOnDocumentCreatedAsync("try{if(location.origin==='" + origin + "'&&!localStorage.getItem('hb_token')&&!localStorage.getItem('opal_pc_signed')){localStorage.setItem('hb_token','" + token + "');localStorage.setItem('opal_pc_signed','1')}}catch(e){}");
            // links to other sites open in the normal browser; Opal stays in this window
            c.NewWindowRequested += (s, e) => { e.Handled = true; Outside(e.Uri, origin); };
            c.NavigationStarting += (s, e) => { if (!e.Uri.StartsWith(origin) && !e.Uri.StartsWith("about:") && !e.Uri.StartsWith("data:")) { e.Cancel = true; Outside(e.Uri, origin); } };
            c.DocumentTitleChanged += delegate { Text = string.IsNullOrEmpty(c.DocumentTitle) ? "Opal" : c.DocumentTitle; };
            ready = true;
            c.Navigate(server + (pending ?? "/app")); pending = null;
        }
        catch (Exception e)
        {
            try { File.AppendAllText(Path.Combine(dir, "tracker.log"), DateTime.Now + " window: " + e.Message + "\r\n"); } catch { }
            quitting = true; Close();
            try { Process.Start(server + "/app"); } catch { }        // no WebView2 on this PC: Opal still opens, in the browser
        }
    }

    static void Outside(string uri, string origin)
    {
        if (string.IsNullOrEmpty(uri)) return;
        if (uri.StartsWith("http://") || uri.StartsWith("https://") || uri.StartsWith("mailto:") || uri.StartsWith("tel:")) { try { Process.Start(uri); } catch { } }
    }
}
