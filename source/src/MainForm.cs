using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TextageViewer
{
    internal sealed class MainForm : Form
    {
        // 実在しないホスト名。リクエストはすべて WebResourceRequested で応答する
        private const string Origin = "https://textage-viewer.local";

        // 画面の CSP。通信はこのアプリ自身（/tx/ と画面のファイル）だけに限る。
        // 動的コード実行が必要なのは Worker のみで、メイン画面では禁止する。
        private const string PageCsp =
            "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; " +
            "style-src 'self'; font-src 'self'; img-src 'self' data:; object-src 'none'; frame-src 'none'; " +
            "child-src 'none'; media-src 'none'; manifest-src 'none'; base-uri 'none'; " +
            "form-action 'none'; frame-ancestors 'none'";

        // textage のスクリプトを実行する Worker の CSP。どこへも通信させない
        private const string SandboxWorkerPath = "/js/sandbox-worker.js";
        private const string SandboxCsp =
            "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'none'; " +
            "object-src 'none'; frame-src 'none'; child-src 'none'; media-src 'none'; " +
            "manifest-src 'none'; base-uri 'none'; form-action 'none'";

        private readonly WebView2 webView;
        private readonly TextageProxy proxy;
        private readonly StaticFiles staticFiles;
        private readonly string dataDir;
        private CoreWebView2Environment environment;

        public MainForm()
        {
            Text = "textage-viewer";
            // 表示倍率に関係なく、作業領域の大きさに合わせて開く
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            Size = new Size(area.Width * 9 / 10, area.Height * 9 / 10);
            MinimumSize = new Size(area.Width / 2, area.Height / 2);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(0x0c, 0x0d, 0x10);
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);

            dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "textage-viewer");
            proxy = new TextageProxy(Path.Combine(dataDir, "cache"));
            staticFiles = new StaticFiles(Path.Combine(Program.AppDir, "static"));

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = BackColor;
            Controls.Add(webView);

            Load += OnLoad;
        }

        private async void OnLoad(object sender, EventArgs e)
        {
            try
            {
                // ネイティブの WebView2Loader.dll も app\ から読み込む
                CoreWebView2Environment.SetLoaderDllFolderPath(Program.AppDir);
                environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataDir, "WebView2"));
                await webView.EnsureCoreWebView2Async(environment);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                Fail("WebView2 ランタイムが見つかりません。Microsoft の配布ページから「WebView2 ランタイム」をインストールしてください。");
                return;
            }
            catch (Exception ex)
            {
                Fail("画面の初期化に失敗しました: " + ex.Message);
                return;
            }

            CoreWebView2 core = webView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = true;
            core.DocumentTitleChanged += delegate { Text = string.IsNullOrEmpty(core.DocumentTitle) ? "textage-viewer" : core.DocumentTitle; };
            core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs args) { args.Handled = true; };
            // アプリ自身の画面以外へは移動させない
            core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs args)
            {
                if (!args.Uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase))
                {
                    args.Cancel = true;
                }
            };
            core.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnWebResourceRequested;
            core.Navigate(Origin + "/index.html");
        }

        private async void OnWebResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            CoreWebView2Deferral deferral = e.GetDeferral();
            Uri uri = null;
            try
            {
                uri = new Uri(e.Request.Uri);
                string normalizedPath = Uri.UnescapeDataString(uri.AbsolutePath);
                Reply reply;
                if (normalizedPath.StartsWith("/tx/", StringComparison.Ordinal))
                {
                    string path = normalizedPath.Substring("/tx/".Length);
                    bool refresh = HasQueryFlag(uri.Query, "refresh", "1");
                    // 取得は時間がかかるので UI スレッドの外で行う
                    reply = await Task.Run(() => proxy.Get(path, refresh));
                }
                else
                {
                    reply = staticFiles.Get(uri.AbsolutePath);
                }
                e.Response = CreateResponse(reply, normalizedPath);
            }
            catch (Exception)
            {
                // OS のパスや内部情報を画面へ返さない
                e.Response = CreateResponse(Reply.Text(500, "Internal Server Error", "アプリ内でエラーが起きました。"), "");
            }
            finally
            {
                deferral.Complete();
            }
        }

        private static bool HasQueryFlag(string query, string key, string value)
        {
            if (string.IsNullOrEmpty(query)) return false;
            string expected = key + "=" + value;
            string[] parts = query.TrimStart('?').Split('&');
            for (int i = 0; i < parts.Length; i++)
            {
                if (string.Equals(parts[i], expected, StringComparison.Ordinal))
                {
                    return true;
                }
            }
            return false;
        }

        private CoreWebView2WebResourceResponse CreateResponse(Reply reply, string path)
        {
            string csp = string.Equals(path, SandboxWorkerPath, StringComparison.OrdinalIgnoreCase) ? SandboxCsp : PageCsp;
            string headers = "Content-Type: " + reply.ContentType +
                "\nCache-Control: no-store" +
                "\nX-Content-Type-Options: nosniff" +
                "\nContent-Security-Policy: " + csp;
            return environment.CreateWebResourceResponse(new MemoryStream(reply.Body), reply.Status, reply.Reason, headers);
        }

        private void Fail(string message)
        {
            MessageBox.Show(this, message, "textage-viewer", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }
}
